'use strict';

const { randomUUID } = require('node:crypto');
const { clean } = require('../shared/tool-display');
const { publicSummary } = require('../shared/live');

// The graph has no general-purpose RPC or prompt-command endpoint. Targets
// come from the parent session, never from a run ID supplied by the page.
import { BoardTracker, discover } from './discovery';
import { PreviewCopies, resolveFile, target } from './editor';
function graphControl({
  snapshot,
  valid,
  request,
  send,
  abort,
  artifact,
  review,
  workspace = () => undefined,
}) {
  const tracker = new BoardTracker();
  const copies = new PreviewCopies();
  let ticket: { code: string; scope: string; owner: unknown; until: number },
    writing = false;
  const check = () => {
    if (!valid()) throw new Error('Session changed. Reopen the graph.');
  };
  async function handle(message) {
    check();
    const current = await snapshot();
    check();
    const editor=message?.action==='editor';
    const { state, previews, targets, root } =
      message?.action === 'state' || message?.action === 'artifact' || editor
        ? await discover(current, current.connected ? workspace() : undefined, tracker)
        : { state: current, previews: new Map(), targets:undefined, root:undefined };
    check();
    const { nodes, main, connected } = state;
    const runs = [...new Set(nodes.filter(n => n.active && n.source === 'async').map(n => n.id))].sort();
    const canStop = connected && (main.active || runs.length > 0);
    if (message?.action === 'state') return { ...state, canStop, editor: Boolean(root) };
    if (editor) {
      if(!root || !connected || message.sessionId!==state.id)throw new Error('Connect to this workspace first.');
      if(message.kind==='workspace')return target(root,'workspace');
      if(!['file','copy'].includes(message.kind))throw new Error('Unknown editor action.');
    }
    if ((editor || message?.action === 'artifact') && artifact) {
      const file = [main, ...nodes, ...(state.contributions || [])]
        .find(n => n.key === message.key)
        ?.artifacts?.find(a => a.key === message.file);
      if (!file) throw new Error('Artifact no longer available.');
      if(editor && file.revision!==message.revision)throw new Error('Artifact changed. Refresh and try again.');
      if(editor && message.kind==='file'){
        const source=targets.get(file.key);
        if(!source)throw new Error('No current workspace file. Open a copy instead.');
        const path=await resolveFile(root,source);
        check();
        return target(path,'file');
      }
      const preview = await (previews.has(file.key) ? previews.get(file.key)() : artifact(file.key));
      check();
      if(!editor)return preview;
      const copy=await copies.create(preview);
      check();
      return copy;
    }
    if (!connected) throw new Error('Connect to this session first.');
    if (message?.action === 'review' && review) {
      const { nonce, requestId, verdict } = message;
      return review({ nonce, requestId, verdict });
    }
    if (message?.action === 'inspect') {
      const target = nodes.find(
        n => n.source === 'async' && n.key === message.key && n.started === message.started
      );
      if (!target || (!target.single && !target.inspectId))
        throw new Error('No individual transcript available.');
      const params: { id: string; view: string; lines: number; index?: number } = {
        id: target.id,
        view: 'transcript',
        lines: 80,
      };
      if (!target.single) params.index = target.index;
      const reply = await request('status', params);
      check();
      return { text: clean(reply?.text).slice(-24000) || 'No transcript available yet.' };
    }
    if (writing) throw new Error('Another action is pending.');
    if (message?.action === 'message') {
      const text = typeof message.text === 'string' && message.text.trim();
      if (!text || text.length > 4000 || /^[!/]/.test(text))
        throw new Error('Use plain text, up to 4,000 characters.');
      if (main.waiting) throw new Error('Answer the pending Pi dialog first.');
      writing = true;
      try {
        await send(text);
        return { notice: 'Message sent to Main.' };
      } finally {
        writing = false;
      }
    }
    if (!canStop) throw new Error('No active targets.');
    // One whole-run request per session-owned async run, never one per step.
    const scope = JSON.stringify([
      state.id,
      main.active,
      main.turn,
      runs,
      nodes
        .filter(n => n.active)
        .map(n => [n.key, n.started])
        .sort(),
    ]);
    if (message?.action === 'prepare') {
      ticket = { code: randomUUID(), scope, owner: state.owner, until: Date.now() + 30000 };
      const targets = [
        main.active && 'the main turn (including foreground work)',
        runs.length && `${runs.length} async run(s)`,
      ].filter(Boolean);
      return {
        code: ticket.code,
        description: `Request cancellation of ${targets.join(' and ')} in this session? Background jobs outside pi-subagents and queued messages are not stopped. Check final states before leaving.`,
      };
    }
    if (message?.action !== 'stop') throw new Error('Unsupported action.');
    const pending = ticket;
    ticket = undefined;
    if (
      !pending ||
      pending.code !== message.code ||
      pending.scope !== scope ||
      pending.owner !== state.owner ||
      pending.until < Date.now()
    ) {
      throw new Error('Targets changed or confirmation expired. Review the graph and confirm again.');
    }
    writing = true;
    try {
      const calls = runs.map(id => () => request('stop', { id }));
      if (main.active) calls.push(abort);
      const results = await Promise.allSettled(
        calls.map(async fn => {
          check();
          return fn();
        })
      );
      const failed = results.filter(r => r.status === 'rejected').length;
      return {
        notice: `Stop requested: ${results.length - failed}/${results.length} acknowledged. ${failed ? `${failed} unconfirmed. ` : ''}Check final states in the graph.`,
      };
    } finally {
      writing = false;
    }
  }
  return Object.assign(
    async message => {
      const result = await handle(message);
      // The local owner object is only for comparing connections across confirmation.
      if (message.action === 'state') delete result.owner;
      return result;
    },
    { close: () => {tracker.close();return copies.close().catch(()=>{});} }
  );
}

function graphState({
  id,
  title,
  model,
  thinking,
  busy,
  waiting,
  connected,
  tools,
  usage = {} as Metrics,
  agents = [],
  tasks = [],
  runs = [],
  owner,
  turn,
  progress,
}) {
  const byKey = new Map(agents.map(w => [w.id, w]));
  const ids = new Set(
    runs
      .filter(n => n.active)
      .flatMap(n => [n.callId, n.id, n.workflowCallId, n.workflowId])
      .filter(Boolean)
  );
  const nodes = runs.map(n => {
    const worker = byKey.get(n.key);
    return {
      ...n,
      source: n.source || 'async',
      assignment: tasks.find(t => t.id === worker?.task)?.title || n.assignment,
    };
  });
  for (const w of agents) {
    if (w.source === 'async' || ids.has(w.runId) || ids.has(w.callId)) continue;
    nodes.push({
      key: w.id,
      source: w.source,
      title: w.title,
      model: w.model,
      tool: w.tool,
      active: true,
      status: 'running',
      assignment: tasks.find(t => t.id === w.task)?.title,
      turns: w.turns,
      toolCount: w.toolCount,
      tokens: w.tokens,
      limit: w.limit,
      used: w.used,
      started: w.started,
    });
  }
  const limit = usage.contextWindow;
  const used =
    Number.isFinite(usage.contextPercent) && limit
      ? Math.round((limit * usage.contextPercent) / 100)
      : undefined;
  let status = busy ? 'running' : 'idle';
  if (waiting) status = 'waiting';
  if (!connected) status = 'offline';
  return {
    id,
    title,
    connected,
    owner,
    main: {
      key: 'main',
      title: 'Main',
      model,
      thinking,
      active: busy,
      waiting,
      turn,
      progress,
      status,
      tool: tools?.join(', '),
      limit,
      used,
      remaining: usage.remaining,
      source: 'main',
    },
    nodes,
  };
}
function conversation(messages, feed, partial = '') {
  const parent = [];
  for (const entry of (messages || []).slice(-150)) {
    const m = entry.message || entry;
    if (m.customType || m.display === false || m.redacted) continue;
    if (m.role === 'thinking' && m.summary)
      parent.push({
        key: 'main',
        title: 'Main',
        kind: 'Summary',
        body: clean(m.summary).slice(-8000),
        at: Number(m.timestamp) || 0,
      });
    if (!['assistant', 'user'].includes(m.role)) continue;
    const blocks = Array.isArray(m.content) ? m.content : [];
    if (m.role === 'assistant')
      for (const b of blocks) {
        const summary = publicSummary(b);
        if (summary)
          parent.push({
            key: 'main',
            title: 'Main',
            kind: 'Summary',
            body: summary.slice(-8000),
            at: Number(m.timestamp) || 0,
          });
      }
    const raw =
      typeof m.content === 'string'
        ? m.content
        : m.text ||
          blocks
            .filter(b => b?.type === 'text' && !b.redacted)
            .map(b => b.text)
            .join('\n');
    const body = clean(raw).trim().slice(-8000);
    if (body)
      parent.push({
        key: 'main',
        title: m.role === 'user' ? 'You' : 'Main',
        kind: 'Message',
        body,
        at: Number(m.timestamp) || 0,
      });
  }
  const combined = [...parent.slice(-30), ...feed].sort((a, b) => a.at - b.at).slice(-100);
  if (partial)
    combined.push({ key: 'main', title: 'Main', kind: 'Writing…', body: clean(partial).slice(-8000), at: 0 });
  return combined;
}
module.exports = { graphControl, graphState, conversation };
