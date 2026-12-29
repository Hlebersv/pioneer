'use strict';
const fs = require('node:fs/promises');
const { constants } = require('node:fs');
const path = require('node:path');
const { projectRun } = require('./swarm');
const { publicSummary, summaryDelta } = require('../shared/live');
const { clean, cleanCommand, commandPreview, callBody, resultBody, BODY } = require('../shared/tool-display');
import { digest, EVIDENCE } from './run-tracker';
import { published, register, measurements, metricWindow } from './experiments';
const list = v => (Array.isArray(v) ? v : []);
const text = v => clean(v).slice(0, 1600);

// Nested summaries appear both under steps and in the run's child list.
// A workflow step is not a parent simply because it ran earlier.
function hierarchy(run, alive) {
  const nodes = [],
    seen = new Set();
  function visit(current, parent, depth) {
    const id = current?.runId || current?.id;
    if (!id || seen.has(id) || depth > 32 || nodes.length >= 500) return;
    seen.add(id);
    const steps = list(current.steps);
    const own = projectRun(current, alive).map(n => {
      const step = steps.find((s, i) => (s?.index ?? i) === n.index);
      const childSession = step?.sessionId;
      const agentId =
        typeof childSession === 'string' && /^[a-zA-Z0-9_-]{1,160}$/.test(childSession)
          ? childSession
          : undefined;
      const data = step || current;
      const snapshot = clean(data.finalOutput);
      const recent = clean(
        list(data.recentOutput)
          .slice(-50)
          .filter(line => typeof line === 'string')
          .join('\n')
      );
      return { ...n, parent, source: depth ? 'nested' : 'async', agentId, snapshot, recent };
    });
    nodes.push(...own);
    const descend = (child, index?: number) => {
      if (!child || (child.parentRunId && child.parentRunId !== id)) return;
      const i = child.parentStepIndex ?? index;
      const target = i == null && own.length === 1 ? own[0] : own.find(n => n.index === i);
      visit(child, target?.key || null, depth + 1);
    };
    for (const [i, step] of steps.entries()) {
      for (const child of list(step?.children)) descend(child, step.index ?? i);
    }
    for (const child of list(current.children)) descend(child);
  }
  visit(run, 'main', 0);
  return nodes;
}

// No input path ever comes from a page, a tool call, or a status field.
// Only fixed filenames under the scanned run directory may be opened.
async function readFile(dir, name, max, tail = false, offset = 0, png = false) {
  const folder = await fs.lstat(dir);
  if (!folder.isDirectory() || folder.uid !== process.getuid()) return;
  const file = await fs.open(
    path.join(dir, name),
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
  );
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.uid !== folder.uid || stat.nlink !== 1 || (!tail && stat.size > max)) return;
    const start = Math.max(offset, stat.size - max),
      buffer = Buffer.alloc(Math.max(0, stat.size - start));
    const { bytesRead } = await file.read(buffer, 0, buffer.length, start);
    const body = buffer.toString(png ? 'base64' : 'utf8', 0, bytesRead);
    return { body, start, size: stat.size };
  } finally {
    await file.close();
  }
}

function recordTool(files, index, call, result, key, at = call.at) {
  if (
    result.isError !== false ||
    result.result?.isError === true ||
    result.result?.details?.success === false
  )
    return;
  const { args, toolName } = call;
  if (!args || typeof args.path !== 'string') return;
  let raw = args.content;
  if (toolName === 'edit') {
    raw = result.result?.details?.diff;
    if (typeof raw !== 'string') {
      const changes = Array.isArray(args.edits) ? args.edits : [args];
      raw = changes
        .filter(c => typeof c?.oldText === 'string' && typeof c?.newText === 'string')
        .map(c => `- ${c.oldText.replaceAll('\n', '\n- ')}\n+ ${c.newText.replaceAll('\n', '\n+ ')}`)
        .join('\n@@\n');
      if (!raw) return;
    }
  }
  if (typeof raw !== 'string') return;
  const type = toolName === 'edit' ? 'Diff' : 'Write snapshot';
  files.push({
    index,
    key,
    at,
    name: clean(args.path).slice(0, 320),
    type,
    body: clean(raw).slice(0, 32768),
    clipped: raw.length > 32768,
  });
  if (files.length > 80) files.shift();
}

interface Command {
  index: number;
  at: number;
  ended?: number;
  tool: string;
  command: string;
  outputPath?: string;
  name: string;
  status: string;
  body: string;
  liveOutput?: string;
  clipped: boolean;
  revision: number;
  background: boolean;
  metrics?: ReturnType<typeof metricWindow>;
  taskId?: string;
  exitCode?: number;
}
function startCommand(
  commands: Map<string, Command>,
  key: string,
  index: number,
  at: number,
  tool: string,
  args,
  display = callBody(tool, args)
) {
  if (!tool || commands.has(key)) return;
  const path = typeof args?.path === 'string' ? args.path : '';
  const source = cleanCommand([path, display.source].filter(Boolean).join('\n'));
  const shell = tool === 'bash' || tool === 'bg_run';
  const name = shell ? source.split('\n')[0].slice(0, 160) || tool : clean(tool).slice(0, 100);
  commands.set(key, {
    index,
    at,
    tool: clean(tool).slice(0, 100),
    command: source.slice(0, 32768),
    outputPath: ['write','edit'].includes(tool) ? path : undefined,
    name,
    body: '',
    clipped: source.length > 32768,
    status: 'running',
    revision: 0,
    background: ['bg_run', 'bg_delegate', 'bg_run_pi_attested'].includes(tool),
  });
  // Bound retained event history, independently of the visible window.
  if (commands.size > 512) commands.delete(commands.keys().next().value);
}
function nestedCalls(calls) {
  return list(calls)
    .map(c => [c.name, c.args, c.error].filter(Boolean).join(' · '))
    .join('\n');
}
function commandResult(
  commands: Map<string, Command>,
  key: string,
  result,
  partial: boolean,
  error?: boolean,
  ended?: number
) {
  const cmd = commands.get(key);
  if (!cmd || cmd.status !== 'running') return;
  const visible = !result?.redacted && result?.display !== false;
  const raw = !visible ? '' :
    typeof result?.content === 'string'
      ? result.content
      : list(result?.content)
          .filter(b => b?.type === 'text' && !b.redacted && typeof b.text === 'string')
          .map(b => b.text)
          .join('\n');
  // Pi sends cumulative partialResult snapshots, not terminal input or deltas.
  const nested = visible && cmd.tool === 'codemode' ? nestedCalls(resultBody(cmd.tool, result).calls) : '';
  const preview = commandPreview([nested, raw].filter(Boolean).join('\n\n'));
  const metrics =
    (cmd.tool === 'bash' || cmd.tool === 'bg_run') && raw.includes('DESK_METRIC:')
      ? metricWindow([raw])
      : undefined;
  const failed = error === true || result?.isError === true || result?.details?.success === false;
  let status = 'running';
  if (!partial) {
    if (failed) status = 'failed';
    else if (error === false) status = cmd.background ? 'submitted' : 'completed';
    else status = 'finished';
  }
  const taskId = cmd.background
    ? result?.details?.task?.id || result?.details?.taskId || result?.details?.id
    : undefined;
  const code = result?.exitCode ?? result?.details?.exitCode;
  commands.set(key, {
    ...cmd,
    status,
    ended,
    exitCode: Number.isSafeInteger(code) ? code : undefined,
    taskId: typeof taskId === 'string' ? taskId : cmd.taskId,
    body: preview.text || cmd.body,
    // Nested call details can contain arguments. Only stream the public result text.
    liveOutput: partial && raw && ['bash', 'codemode'].includes(cmd.tool)
      ? (nested ? commandPreview(raw).text : preview.text).slice(-2000) : undefined,
    metrics: preview.text ? metrics : cmd.metrics,
    revision: cmd.revision + 1,
    clipped: cmd.clipped || preview.clipped || !!result?.details?.truncation?.truncated,
  });
}
function terminal(cmd: Command, active: boolean) {
  const status = !active && cmd.status === 'running' ? 'no final event' : cmd.status;
  const shell = cmd.tool === 'bash' || cmd.tool === 'bg_run';
  const prefix = shell ? '$ ' : `${cmd.tool}\n`;
  const output = cmd.body || (status === 'running' ? 'Waiting for output…' : 'No output recorded.');
  const body = `${prefix}${cmd.command}\n\n${output}`;
  return {
    body,
    clipped: cmd.clipped,
    meta: {
      [EVIDENCE]: cmd,
      status,
      tool: cmd.tool,
      at: cmd.at,
      ended: cmd.ended,
      exitCode: cmd.exitCode,
      revision: cmd.revision,
    },
  };
}

function parseEvents(run, chunk, previous) {
  const commands = new Map<string, Command>(previous?.commands);
  const writing = new Map<number,string>(previous?.writing);
  // A child's public reasoning summary, kept per step like its draft text.
  const reasoning = new Map<number,string>(previous?.reasoning);
  const feed = previous?.feed.slice() || [],
    files = previous?.files.slice() || [];
  const pending = new Map<string, { toolName: string; args: ChildEvent['args'] }>(previous?.pending),
    answers = new Map(previous?.answers);
  const id = run.runId || run.id;
  const rows = chunk.body.split('\n');
  if (chunk.start && !previous) rows.shift();
  for (const row of rows) {
    let e: ChildEvent;
    try {
      e = JSON.parse(row);
    } catch {
      continue;
    }
    if (e?.subagentRunId !== id || e.subagentSource !== 'child' || !Number.isSafeInteger(e.subagentStepIndex))
      continue;
    const index = e.subagentStepIndex;
    // Not all runner versions retain message_update. Consume only explicit
    // public text; a thinking delta or a tool argument is never a message.
    if (e.type === 'message_update') {
      const part=e.assistantMessageEvent;
      const visible=!part?.redacted && !e.message?.redacted && e.message?.display!==false &&
        (!e.message?.role || e.message.role==='assistant');
      if (visible && part?.type==='text_delta' && typeof part.delta==='string') {
        if(writing.has(index) || writing.size<64)
          writing.set(index,((writing.get(index) || '')+part.delta).slice(-8000));
      }
      // Only the provider's summary channel is displayable. Raw thinking
      // deltas and signatures never reach a viewer.
      const thought=summaryDelta({data:part});
      if (visible && thought) {
        if(reasoning.has(index) || reasoning.size<64)
          reasoning.set(index,((reasoning.get(index) || '')+thought).slice(-8000));
      }
      continue;
    }
    if (e.type==='agent_settled' || e.type==='turn_start' ||
        (e.message?.role==='assistant' && (e.type==='message_end' || e.type==='message_start'))){
        writing.delete(index);
        reasoning.delete(index);
      }
    const at =
      Number(
        e.message?.timestamp || e.observedAt || e.timestamp || e.ts || run.lastUpdate || run.startedAt
      ) || 0;
    const key = `${index}:${e.toolCallId || e.message?.toolCallId}`;
    function remember(toolCallId, toolName, args) {
      if (!toolCallId || typeof toolName !== 'string') return;
      pending.set(`${index}:${toolCallId}`, { toolName, args });
      if (pending.size > 512) pending.delete(pending.keys().next().value);
    }
    if (e.type === 'message_end' && e.message?.role === 'assistant' && !e.message.redacted && e.message.display !== false) {
      const content = e.message.content;
      for (const block of list(content))
        if (block?.type === 'toolCall') remember(block.id, block.name, block.arguments);
      for (const block of list(content)) {
        const summary = publicSummary(block);
        if (summary) feed.push({ index, at, kind: 'Summary', body: text(summary) });
      }
      const body = clean(
        typeof content === 'string'
          ? content
          : list(content)
              .filter(b => b?.type === 'text' && !b.redacted)
              .map(b => b.text)
              .join('\n')
      );
      if (body.trim()) {
        feed.push({ index, at, kind: 'Message', body: text(body) });
        answers.set(index, { body, at, final: e.message.stopReason === 'stop' });
      }
    }
    if (e.type === 'tool_execution_start' && e.toolCallId) {
      if (e.toolName === 'contact_supervisor' && typeof e.args?.message === 'string') {
        feed.push({ index, at, kind: 'To supervisor · request', body: text(e.args.message) });
      }
      startCommand(commands, key, index, at, e.toolName, e.args);
      remember(e.toolCallId, e.toolName, e.args);
    }
    if (feed.length > 50) feed.splice(0,feed.length-50);
    const saved = e.type === 'message_end' && e.message?.role === 'toolResult';
    if (e.type === 'tool_execution_update') commandResult(commands, key, e.partialResult, true);
    if (!saved && e.type !== 'tool_execution_end') continue;
    if (saved && pending.has(key)) {
      const call = pending.get(key);
      startCommand(commands, key, index, at, call.toolName, call.args);
    }
    commandResult(
      commands,
      key,
      saved ? e.message : e.result,
      false,
      saved ? e.message.isError : e.isError,
      at
    );
    if (!pending.has(key)) continue;
    const call = pending.get(key);
    pending.delete(key);
    if (['write', 'edit'].includes(call.toolName))
      recordTool(files, index, call, saved ? { result: e.message, isError: e.message.isError } : e, key, at);
  }
  return {
    feed,
    files,
    answers,
    writing,
    reasoning,
    pending,
    commands,
    partial: !!previous?.partial || (!previous && chunk.start > 0) || commands.size >= 512,
  };
}

async function journal(dir, run, entry) {
  const name = path.join(dir, 'events.jsonl');
  const stat = await fs.lstat(name).catch(() => null);
  if (!stat?.isFile()) return { feed: [], files: [] };
  const revision = `${stat.ino}:${stat.size}:${stat.mtimeMs}`;
  if (entry.history?.revision === revision) return entry.history;
  const old = entry.history;
  const limit = 8 * 1024 * 1024;
  const append =
    old && old.ino === stat.ino && stat.size > old.size && stat.size - old.size <= limit && old.complete;
  const data = await readFile(dir, 'events.jsonl', limit, true, append ? old.size : 0).catch(() => null);
  if (!data) return { feed: [], files: [] };
  const result = parseEvents(run, data, append && data.start === old.size ? old : undefined);
  entry.history = { revision, ino: stat.ino, size: data.size, complete: data.body.endsWith('\n'), ...result };
  return result;
}

async function collect(records, live = false) {
  const children = new Set(records.flatMap(r => r.nodes.filter(n => n.source === 'nested').map(n => n.id)));
  const roots = records.filter(r => !children.has(r.id)).sort((a, b) => b.started - a.started);
  const selected = [
    ...roots.filter(r => r.nodes.some(n => n.active)),
    ...roots.filter(r => !r.nodes.some(n => n.active)).slice(0, 20),
  ];
  const nodes = [],
    feed = [],
    catalog = new Map();
  const byRun = new Map<string, RunEntry>(records.map(r => [r.id, r]));
  const histories = new Map(),
    assets = new Map();
  for (const root of selected)
    for (const node of root.nodes) {
      const { snapshot, recent, ...metadata } = node;
      const n = { ...metadata, artifacts: [] };
      nodes.push(n);
      const record = byRun.get(n.id);
      if (record && !histories.has(n.id))
        histories.set(n.id, await journal(record.dir, record.entry.run, record.entry));
      const history = histories.get(n.id) || { files: [], feed: [] };
      for (const item of history.feed)
        if (item.index === n.index) feed.push({ ...item, key: n.key, title: n.title });
      function add(name: string, type: string, read, callId?: string, meta = {}) {
        const key = JSON.stringify([n.key, n.started, type, name, callId]);
        catalog.set(key, read);
        n.artifacts.push({ key, name, type, ...meta });
      }
      for (const f of history.files)
        if (f.index === n.index) add(f.name, f.type, () => ({ text: f.body, clipped: f.clipped }), f.key, {at:f.at});
      if(n.active && history.writing?.has(n.index))n.writing=clean(history.writing.get(n.index));
      if(n.active && history.reasoning?.has(n.index))n.reasoning=clean(history.reasoning.get(n.index));
      const answer = history.answers?.get(n.index);
      const output = snapshot || answer?.body || recent;
      if (output) {
        let kind = answer ? 'Last assistant message' : 'Recent output';
        if (snapshot || (answer?.final && ['complete', 'completed'].includes(n.status)))
          kind = 'Final output';
        add(kind, kind, () => ({ text: output, clipped: output.length > 65536 }), undefined, {
          at: n.ended || answer?.at || record?.updated || n.started,
          revision: digest(output),
        });
        // recentOutput mixes CLI diagnostics, commands and tool results.
        // Keep it available on demand, never as the agent's own update.
        if (snapshot || answer?.body) n.outputPreview = { kind, text: output.slice(0, 800) };
      }
      const samples = [];
      let partial = !!history.partial || output.length > 65536;
      for (const [id, cmd] of history.commands || [])
        if (cmd.index === n.index) {
          const { body, clipped, meta } = terminal(cmd, n.active);
          if (live && n.active && cmd.status === 'running') {
            n.liveTools ??= [];
            n.liveTools.push({ name: cmd.tool, output: cmd.liveOutput });
            if (n.liveTools.length > 5) n.liveTools.shift();
          }
          if (cmd.tool === 'bash' || cmd.tool === 'bg_run') {
            if (cmd.metrics) samples.push(cmd.metrics);
            partial ||= cmd.clipped;
          }
          add(cmd.name, 'Command', () => ({ text: body, clipped }), id, meta);
        }
      if (!record) continue;
      const { dir } = record;
      const data = measurements([...samples, output], partial);
      if (data)
        add(data.name, data.type, () => ({ text: data.body, clipped: data.clipped }), undefined, data.meta);
      if (!assets.has(dir)) assets.set(dir, await published(dir));
      await register(dir, n.index, assets.get(dir), add, readFile, clean);
      const name = `output-${n.index}.log`;
      const info = await fs.lstat(path.join(dir, name)).catch(() => null);
      if (info?.isFile() && info.uid === process.getuid() && info.nlink === 1)
        add(
          name,
          'Run output',
          async () => {
            const data = await readFile(dir, name, 32768, true);
            if (!data || data.body.includes('\0')) throw new Error('No text preview available.');
            return { text: clean(data.body), clipped: data.start > 0 };
          },
          undefined,
          { at:info.mtimeMs, revision: `${info.ino}:${info.size}:${info.mtimeMs}` }
        );
    }
  return { nodes, feed: feed.sort((a, b) => a.at - b.at).slice(-80), catalog };
}
// Foreground children may have no async run directory. Keep only the
// displayable output and successful write/edit snapshots from their receipts.
const CONTRIBUTIONS = Symbol.for('pi-desk.foreground-artifacts');
function foreground(result) {
  const groups = [];
  let budget = 256 * 1024;
  for (const [index, child] of list(result?.details?.results).slice(0, 64).entries()) {
    if (!child || budget <= 0) break;
    const pending = new Map(),
      files = [],
      commands = new Map<string, Command>();
    for (const msg of list(child.messages)) {
      if (msg?.role === 'assistant') {
        for (const b of list(msg.content))
          if (b?.type === 'toolCall' && b.id && typeof b.name === 'string') {
            pending.set(b.id, { toolName: b.name, args: b.arguments, at: Number(msg.timestamp) || 0 });
          }
      } else if (msg?.role === 'toolResult' && pending.has(msg.toolCallId)) {
        const call = pending.get(msg.toolCallId);
        startCommand(commands, msg.toolCallId, index, call.at, call.toolName, call.args);
        commandResult(commands, msg.toolCallId, msg, false, msg.isError, Number(msg.timestamp));
        if (['write', 'edit'].includes(call.toolName))
          recordTool(files, index, call, { result: msg, isError: msg.isError }, msg.toolCallId);
        pending.delete(msg.toolCallId);
      }
    }
    const output = clean(child.finalOutput || child.output);
    if (output)
      files.push({
        name: 'Final output',
        type: 'Final output',
        body: output,
        clipped: output.length > 65536,
      });
    const data = measurements(
      [
        ...Array.from(commands.values())
          .filter(cmd => cmd.tool === 'bash' || cmd.tool === 'bg_run')
          .map(cmd => cmd.metrics)
          .filter(Boolean),
        output,
      ],
      [...commands.values()].some(cmd => cmd.clipped) || output.length > 65536
    );
    if (data) files.push(data);
    for (const cmd of [...commands.values()].reverse())
      files.push({ name: cmd.name, type: 'Command', ...terminal(cmd, false) });
    const kept = [];
    for (const file of files) {
      if (budget <= 0) break;
      if (file.body.length > budget) {
        file.body = file.body.slice(0, budget);
        file.clipped = true;
      }
      kept.push(file);
      budget -= file.body.length + 256;
    }
    if (kept.length)
      groups.push({
        index: child.index ?? index,
        title: clean(child.sessionName || child.agent).slice(0, 120) || 'Subagent',
        files: kept,
      });
  }
  return groups;
}
function boardLibrary() {
  let catalog = new Map();
  const cached = new WeakMap();
  function project(
    messages,
    live: (ChatRow & { excluded?: boolean; args?: { path?: string }; partial?: Wire })[] = []
  ) {
    const next = new Map(),
      groups = [];
    const parent = new Map<string, Command>();
    for (const entry of (messages || []).slice(-500)) {
      const msg = entry.message || entry;
      const at = Number(msg.timestamp || msg.started) || 0;
      if (msg.role === 'assistant') {
        for (const b of list(msg.content))
          if (b?.type === 'toolCall' && b.id && typeof b.name === 'string') {
            startCommand(parent, b.id, -1, at, b.name, b.arguments);
          }
      } else if (msg.role === 'bashExecution' && typeof msg.command === 'string' && !msg.excludeFromContext) {
        const id = entry.id || msg.id;
        if (!id) continue;
        const started = Number(msg.started) || (at && at - Number(msg.durationMs)) || at;
        startCommand(parent, id, -1, started, 'bash', { command: msg.command });
        commandResult(
          parent,
          id,
          { content: msg.output, exitCode: msg.exitCode },
          false,
          !!msg.exitCode || !!msg.cancelled,
          at
        );
      } else if (msg.role === 'toolResult' && msg.toolCallId) {
        commandResult(parent, msg.toolCallId, msg, false, msg.isError, at);
      } else if (msg.role === 'tool' && msg.callId && msg[BODY] && !msg.excluded) {
        const display = msg[BODY];
        startCommand(
          parent,
          msg.callId,
          -1,
          Number(msg.started) || at,
          msg.text,
          { path: msg.files?.[0] || msg.target },
          display
        );
        const content = [nestedCalls(display.calls), display.output].filter(Boolean).join('\n\n');
        commandResult(
          parent,
          msg.callId,
          { content, exitCode: msg.exitCode },
          msg.running || msg.preparing,
          !!msg.failed,
          Number(msg.timestamp) || at + Number(msg.durationMs)
        );
        if (msg.unconfirmed && parent.has(msg.callId)) parent.get(msg.callId).status = 'unconfirmed';
      }
    }
    // An assistant may propose a call that was cancelled before execution.
    // Only a live event can establish a still-running parent process.
    for (const cmd of parent.values()) if (cmd.status === 'running') cmd.status = 'unconfirmed';
    for (const row of live) {
      if (row.role !== 'tool' || !row.callId || !row.running || row.preparing || row.excluded) continue;
      const display = row[BODY] || { ...callBody(row.text, row.args), ...resultBody(row.text, row.partial) };
      parent.delete(row.callId);
      startCommand(
        parent,
        row.callId,
        -1,
        Number(row.started) || 0,
        row.text,
        { path: row.target || row.args?.path },
        display
      );
      const content = [nestedCalls(display.calls), display.output].filter(Boolean).join('\n\n');
      commandResult(parent, row.callId, { content }, true);
    }
    for (const entry of (messages || []).slice(-500).reverse()) {
      if (groups.length >= 100) break;
      const msg = entry.message || entry;
      let rows = msg[CONTRIBUTIONS];
      if (!rows && msg.role === 'toolResult' && msg.toolName === 'subagent') {
        rows = cached.get(msg);
        if (!rows) {
          rows = foreground(msg);
          cached.set(msg, rows);
        }
      }
      if (!rows?.length) continue;
      const call = msg.toolCallId || msg.callId || entry.id;
      if (!call) continue;
      for (const row of rows) {
        const key = JSON.stringify(['foreground', call, row.index]);
        const artifacts = row.files.map((file, i) => {
          const ref = JSON.stringify([key, i, file.name]);
          next.set(ref, file);
          return { key: ref, name: file.name, type: file.type, at:file.at || msg.timestamp, ...file.meta };
        });
        groups.push({
          key,
          title: row.title,
          artifacts,
          index: row.index,
          invocation: digest(call).slice(0, 6),
        });
      }
    }
    const titles = new Map<string, number>();
    for (const group of groups) titles.set(group.title, (titles.get(group.title) || 0) + 1);
    for (const group of groups) {
      if (titles.get(group.title) > 1)
        group.title = `${group.title} · ${group.invocation} #${group.index + 1}`;
    }
    if (parent.size) {
      const artifacts = [];
      for (const [id, cmd] of parent) {
        const ref = JSON.stringify(['main-call', id]);
        const file = terminal(cmd, true);
        next.set(ref, file);
        artifacts.push({
          key: ref,
          name: cmd.name,
          type: 'Command',
          ...file.meta,
          revision: cmd.status === 'running' ? digest(file.body) : `${cmd.revision}:${file.body.length}`,
        });
      }
      groups.push({ key: 'main-tools', title: 'Main', artifacts });
    }
    catalog = next;
    return groups;
  }
  function read(key, fallback) {
    const file = catalog.get(key);
    if (!file) return fallback(key);
    return { text: file.body, clipped: file.clipped };
  }
  return { project, read };
}
module.exports = { hierarchy, collect, readFile, parseEvents, foreground, CONTRIBUTIONS, boardLibrary };
