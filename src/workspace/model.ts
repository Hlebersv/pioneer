'use strict';

const {notice,toolReport} = require('./activity');
const {BODY,callBody,resultBody} = require('../shared/tool-display');
const {compaction,publicSummary}=require('../shared/live');
const {completion,attachResults}=require('./subagent-results');
const list = x => Array.isArray(x) ? x : [];
const str = x => typeof x === 'string' ? x : '';
const short = x => str(x).replace(/\s+/g, ' ').trim().slice(0, 120);
function chatMessage(m) {
  if(m?.customType==='pioneer-research' && m.display && typeof m.content==='string')
    return {role:'assistant',text:m.content.slice(0,24000),timestamp:m.timestamp};
  if(m?.customType==='subagent-notify') return completion(m);
  if (m?.role === 'custom' || m?.role === 'user' || m?.customType) {
    const card = notice(m);
    if (card) return card;
  }
  if (m?.role === 'bashExecution') {
    return {...toolSummary('bash',{content:m.output,isError:!!m.exitCode || m.cancelled,
      details:{fullOutputPath:m.fullOutputPath}},m),userShell:true,excluded:!!m.excludeFromContext,
      exitCode:m.exitCode,cancelled:!!m.cancelled,timestamp:m.timestamp,started:m.started,durationMs:m.durationMs};
  }
  if (!['user', 'assistant'].includes(m?.role)) return;
  const body = typeof m.content === 'string' ? m.content :
    list(m.content).filter(b => b?.type === 'text').map(b => str(b.text)).join('\n');
  const text = body.trim() || str(m.errorMessage);
  if (text) {
    const visible:ChatRow={role:m.role,text:text.slice(0,24000)};
    if(Number.isFinite(m.timestamp)) visible.timestamp=m.timestamp;
    return visible;
  }
}

// Treat provider replay data as opaque. Only use Pi's displayable summary
// blocks, never signatures, redacted content or serialized tool arguments.
function thinkingItem(m) {
  if (m?.role !== 'assistant') return;
  const blocks = list(m.content).filter(b => b?.type === 'thinking');
  if (!blocks.length && !(m.usage?.reasoning > 0)) return;
  const text = blocks.filter(b => !b.redacted).map(b => str(b.summary) || str(b.thinking))
    .filter(Boolean).join('\n').slice(0,12000);
  const summary=blocks.map(publicSummary).filter(Boolean).join('\n\n').slice(0,12000);
  return {role:'thinking',text,summary,timestamp:m.timestamp,level:short(m.thinkingLevel),tokens:Number(m.usage?.reasoning) || 0};
}

function toolTarget(name,args) {
  if (['read','edit','write','read_symbol','module_report'].includes(name)) return short(args?.path);
  if (name === 'mcp' || name === 'mcp__mcp_hub') return short(args?.tool);
  if (name === 'subagent') return short(args?.agent);
  if (name === 'bg_run' || name === 'bg_delegate') return short(args?.name);
  return '';
}

function toolSummary(name:string,result,args?) {
  const title = short(name);
  if (!title) return;
  const failed = !!(result?.isError || result?.details?.cancelled || result?.details?.success === false);
  const files = [];
  if (!failed && ['write','edit'].includes(title) && str(args?.path)) files.push(args.path);
  if (!failed && ['bg_run','bg_delegate','bg_run_pi_attested'].includes(title)) {
    const d = result?.details || {}, t = d.task || {};
    files.push(t.outputPath || d.taskOutputPath || d.outputPath,t.reportPath || d.reportPath,
      t.attestationPath || d.attestationPath);
    for (const b of list(result?.content)) {
      if (b?.type === 'text') for (const match of str(b.text).matchAll(/^Output(?: path)?:[ \\t]+(.+)$/gm)) files.push(match[1]);
    }
  }
  const display = {...callBody(title,args),...resultBody(title,result,failed)};
  if (display.fullOutputPath) files.push(display.fullOutputPath);
  return attachResults({role:'tool',text:title,failed,lens:toolReport(title,result),files:files.filter(str),target:toolTarget(title,args),[BODY]:display,
    durationMs:Number.isFinite(result?.durationMs) ? result.durationMs : undefined},result);
}

// Keep only the display fields needed to replay the current branch.
// Renderable tool fields are kept separate from chat metadata and provider signatures.
function compact(entry) {
  if (!entry || !str(entry.id)) return;
  if (entry.type === 'session') return {header: true, id: entry.id, cwd: str(entry.cwd)};
  const node:BranchEntry = {id: entry.id, parent: entry.parentId};
  if (entry.type === 'compaction') node.chat=compaction(entry);
  if (entry.type === 'session_info') node.name = short(entry.name);
  const m = entry.message;
  if(entry.type==='custom_message' && entry.customType==='subagent-notify') {
    node.chat=completion(entry);
    return node;
  }
  if (entry.type === 'custom_message' && entry.display) {
    node.chat = notice(entry) || chatMessage({role:'assistant',content:entry.content});
    return node;
  }
  if (!m) return node;
  node.chat = chatMessage(m);
  if (node.chat?.role === 'tool') node.chat.callId = entry.id;
  if (m.role === 'assistant') {
    node.thinking = thinkingItem(m);
    node.invocations = list(m.content).filter(b => b?.type === 'toolCall' && str(b.id) && str(b.name))
      .map(b => ({id:b.id,started:m.timestamp,name:short(b.name),target:toolTarget(b.name,b.arguments),[BODY]:callBody(b.name,b.arguments),
        file:['write','edit'].includes(b.name) ? str(b.arguments?.path) : ''}));
    node.calls = list(m.content).filter(b => b?.type === 'toolCall' &&
      ['set_goal_tasks','update_goal_task'].includes(b.name)).map(b => {
      const args = b.arguments || {};
      if (b.name === 'set_goal_tasks') {
        return {id:b.id, tasks:list(args.tasks).slice(0,50).filter(t => str(t?.id) && str(t.title))
          .map(t => ({id:`pi:${t.id}`, parent:t.parent_id ? `pi:${t.parent_id}` : '', title:short(t.title), status:'pending'}))};
      }
      return {id:b.id, updates:list(args.updates || [args]).slice(0,50)
        .filter(t => str(t?.task_id)).map(t => ({id:`pi:${t.task_id}`, status:str(t.status)}))};
    });
  }
  if (m.role === 'toolResult') {
    node.tool = toolSummary(m.toolName,m);
    if(Number.isFinite(m.timestamp))node.tool.timestamp=m.timestamp;
    node.toolId = m.toolCallId;
  }
  if (m.role === 'toolResult' && !m.isError && m.details?.cancelled !== true &&
      m.details?.success !== false) node.success = str(m.toolCallId);
  return node;
}

function project(nodes, initialLeaf) {
  let leaf = initialLeaf;
  const branch = [], seen = new Set();
  while (nodes.has(leaf) && !seen.has(leaf)) {
    seen.add(leaf);
    const n = nodes.get(leaf);
    branch.push(n);
    leaf = n.parent;
  }
  let title = '', first = '', tasks = [];
  const chat = [], pending = new Map(), invocations = new Map();
  for (const n of branch.reverse()) {
    if (n.name) title = n.name;
    if (n.thinking) chat.push(n.thinking);
    if (n.toolId) {
      const call = invocations.get(n.toolId);
      const result = n.tool || (call && toolSummary(call.name,{isError:!n.success}));
      if (result) {
        const tool = {...result,started:call?.started,callId:n.toolId,target:call?.target || result.target,
          [BODY]:{...call?.[BODY],...result[BODY]}};
        if (n.success && call?.file) tool.files = [call.file,...tool.files];
        if (call) chat[call.index] = tool;
        else chat.push(tool);
      }
      invocations.delete(n.toolId);
    }
    if (n.chat) {
      chat.push(n.chat);
      if (!first && n.chat.role === 'user') first = short(n.chat.text);
    }
    for (const call of n.invocations || []) {
      invocations.set(call.id,{...call,index:chat.length});
      chat.push({role:'tool',text:call.name,target:call.target,callId:call.id,unconfirmed:true,[BODY]:call[BODY]});
    }
    for (const call of n.calls || []) pending.set(call.id, call);
    const action = n.success && pending.get(n.success);
    if (!action) continue;
    pending.delete(n.success);
    if (action.tasks) {
      tasks = action.tasks.map(t => ({...t, status:tasks.find(old => old.id === t.id)?.status || t.status}));
    }
    for (const update of action.updates || []) {
      const target = tasks.find(t => t.id === update.id);
      if (target) target.status = update.status;
    }
  }
  return {title:title || first, tasks, chat};
}

const {workersFromRun}=require('../shared/model');

function combineWorkers(disk, live) {
  const ids = new Set(disk.flatMap(w => [w.callId,w.runId,w.workflowId,w.workflowCallId]).filter(Boolean));
  const result = [...disk, ...live.filter(w => !ids.has(w.callId) && !ids.has(w.runId))];
  return [...new Map(result.map(w => [w.id,w])).values()];
}

// Count each worker once on its node and once per ancestor, never by summing
// already aggregated counts. A missing binding belongs to the session only.
function tree(imported, local, workers, bindings) {
  const byId = new Map();
  for (const t of [...imported, ...local]) byId.set(t.id, {...t, count:0});
  for (const t of byId.values()) {
    const seen = new Set([t.id]);
    let parent = t.parent;
    while (parent) {
      if (seen.has(parent) || !byId.has(parent)) { t.parent = ''; break; }
      seen.add(parent);
      parent = byId.get(parent).parent;
    }
  }
  const agents = workers.map(w => {
    const launchTask = w.source === 'async' ? bindings[`run:${w.runId}`] : undefined;
    const linked = bindings[w.id] ?? launchTask ?? (w.taskId ? `pi:${w.taskId}` : '');
    const task = byId.has(linked) ? linked : '';
    for (let id=task; id; id=byId.get(id).parent) byId.get(id).count++;
    return {...w, task};
  });
  return {tasks:[...byId.values()], agents};
}

module.exports = {short, thinkingItem, toolTarget, toolSummary, chatMessage, compact, project, workersFromRun, combineWorkers, tree};
