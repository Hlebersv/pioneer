'use strict';

const {short,compact,project} = require('./model');
const {mcpRows} = require('../shared/mcp-status');

const local = {
  links:'Browse links by hostname',artifacts:'Open the Fleet artifact explorer',
  bg:'View background tasks','pi-lens':'Review Pi Lens diagnostics',
  fleet:'Show subagents and plan a swarm',skills:'Browse skills',mcp:'Show MCP connections',
  hotkeys:'Show dashboard keyboard shortcuts'
};
const builtins = {
  research:'Plan and confirm a research swarm · /research <question>',
  new:'Start a new session',resume:'Choose a session',model:'Choose a model · /model provider/id',
  thinking:'Set thinking level · /thinking high',name:'View or change the session name',
  session:'Show session usage and context',tree:'Navigate the session tree',
  fork:'Fork at a user message',clone:'Copy the current session',
  compact:'Compact context with optional instructions',copy:'Copy the last assistant reply',
  export:'Save session as HTML',settings:'Edit RPC session settings',quit:'Close this Pi client'
};
const terminal = {
  pioneer:'Start or close a workspace from the Pi terminal','pioneer-graph':'Open a private graph from the Pi terminal',
  login:'Sign in to a provider',logout:'Remove provider authentication',
  'scoped-models':'Configure model cycling',llama:'Manage local models',import:'Import a session',
  share:'Share a session',bug:'Prepare a bug report',trust:'Manage project trust',
  reload:'Reload Pi runtime resources',changelog:'Show the changelog'
};
const hidden = new Set(['dashboard-navigate','subagents-inspect-rpc','pioneer','pioneer-graph','artifacts']);
const own = (obj,key)=>Object.hasOwn(obj,key);

const terminalWhenAttached = new Set(['tree','settings','quit','export']);

function catalog(commands=[],bridge=false) {
  const result = new Map();
  for (const [source,items] of [['dashboard',local],['pi',builtins]]) {
    for (const [name,description] of Object.entries(items)) {
      result.set(name,{name,source:bridge && terminalWhenAttached.has(name) ? 'terminal' : source,description});
    }
  }
  for (const cmd of commands) {
    if (!cmd || !['skill','extension','prompt'].includes(cmd.source) || typeof cmd.name!=='string' ||
        !cmd.name || /\s/.test(cmd.name) || hidden.has(cmd.name) || result.has(cmd.name)) continue;
    result.set(cmd.name,{name:cmd.name,source:cmd.source,description:short(cmd.description)});
  }
  for (const [name,description] of Object.entries(terminal)) {
    if (!result.has(name)) result.set(name,{name,description,source:'terminal'});
  }
  return [...result.values()];
}

function parseInput(message) {
  if (message.startsWith('!')) {
    const excluded = message.startsWith('!!');
    const command = message.slice(excluded ? 2 : 1).trim();
    if (!command) throw new Error('Type a shell command after ! or !!.');
    return {type:'bash',command,excluded};
  }
  if (!message.startsWith('/')) return {type:'message'};
  const match = /^\/(\S+)(?:\s+([\s\S]*))?$/.exec(message.trim());
  if (!match) throw new Error('Choose a command from the / menu.');
  return {type:'slash',name:match[1],arg:match[2]?.trim() || ''};
}

function route(cmd,commands) {
  if (cmd.type!=='slash') return cmd.type;
  if (own(builtins,cmd.name)) return cmd.name;
  if (cmd.name==='mcp' && cmd.arg && commands.some(c=>c.name==='mcp' && c.source==='extension')) return 'registered';
  const item = catalog(commands).find(c=>c.name===cmd.name);
  if (!item || item.source==='dashboard') throw new Error('Unknown command or invalid arguments. Type / to see available commands.');
  if (item.source==='terminal') throw new Error('This command requires the Pi terminal. It was not sent to the model.');
  return 'registered';
}

// Pi's built-in /mcp emits a human-readable notification in RPC mode.
// Parse only status and counts, never configuration paths, URLs or errors.
function nativeMcp(message) {
  if (typeof message!=='string') return;
  if (message.startsWith('No MCP servers configured.')) return [];
  const servers = [];
  for (const line of message.split('\n')) {
    const match = /^([\w.-]+): (connected|disconnected|starting|needs sign-in|disabled|failed|connecting)\b(?:, (\d+) tools?)?/.exec(line);
    if (match) servers.push({name:match[1],status:match[2]==='needs sign-in' ? 'needs-auth' : match[2],
      toolCount:match[3] ? Number(match[3]) : undefined});
  }
  if (servers.length) return servers;
}

function treeItems(data) {
  const rows = [];
  const stack = (data.tree || []).map(n=>[n,0]).reverse();
  while (stack.length) {
    const [branch,depth] = stack.pop();
    const entry = branch.entry;
    const chat = compact(entry)?.chat;
    const visible = chat && ['user','assistant'].includes(chat.role);
    if (visible) rows.push({label:short(chat.text) || entry.id,text:chat.text,
      description:[chat.role,entry.id,branch.label,entry.id===data.leafId?'current':''].filter(Boolean).join(' · '),
      entryId:entry.id,role:chat.role,depth});
    const children = branch.children || [];
    for (let i=children.length-1;i>=0;i--) stack.push([children[i],depth+Number(children.length>1)]);
  }
  return rows;
}

async function navigate(pi,entryId) {
  const commands = await pi.loadCommands();
  if (!pi.fleet || !commands.some(c=>c.name==='dashboard-navigate' && c.source==='extension')) {
    throw new Error('The Pi tree navigation bridge is unavailable.');
  }
  const reply = await pi.fleet.navigate(entryId,message=>pi.request('prompt',{message}));
  if (reply.cancelled) return false;
  const data = await pi.request('get_entries');
  const nodes = new Map();
  for (const entry of data.entries) {
    const node = compact(entry);
    if (node) nodes.set(node.id,node);
  }
  const branch = project(nodes,data.leafId);
  pi.chat = branch.chat;
  pi.branchTasks = branch.tasks;
  pi.onChange();
  return true;
}

function formatStats(stats) {
  const context = stats.contextUsage;
  return [
    `Session: ${stats.sessionId}`,
    `Messages: ${stats.totalMessages} · Tool calls: ${stats.toolCalls}`,
    `Tokens: ${stats.tokens?.total ?? 'unknown'}`,
    context ? `Context: ${context.tokens ?? '?'} / ${context.contextWindow}` : ''
  ].filter(Boolean).join('\n');
}

async function applyModel(pi,kind,arg,pickModel) {
  if (!arg) return pickModel(pi,kind);
  if (kind==='model') {
    const {models} = await pi.request('get_available_models');
    const matches = models.filter(m=>m.id===arg || [m.provider,m.id].join('/')===arg);
    if (matches.length!==1) throw new Error('Unknown or ambiguous model. Use /model to select one.');
    await pi.request('set_model',{provider:matches[0].provider,modelId:matches[0].id});
  } else {
    const {levels} = await pi.request('get_available_thinking_levels');
    if (!levels.includes(arg)) throw new Error(`Available thinking levels: ${levels.join(', ')}`);
    await pi.request('set_thinking_level',{level:arg});
  }
  const state = await pi.request('get_state');
  pi.model = short(state.model?.id);
  pi.thinking = short(state.thinkingLevel);
  pi.onChange();
  return true;
}

async function execute(pi,message,host) {
  const cmd = parseInput(message);
  const commands = cmd.type==='slash' && !own(builtins,cmd.name) ? await pi.loadCommands() : [];
  const type = route(cmd,commands);
  const {arg} = cmd;
  if (!host.valid()) return false;
  if (pi.bridge && (terminalWhenAttached.has(type) || type==='bash')) {
    throw new Error('Use this command directly in the attached Pi terminal. Nothing was sent.');
  }
  if (type==='message' || type==='registered') {
    await pi.send(message);
    if (cmd.name==='mcp' || cmd.name==='mcp-adapter') void pi.loadRuntime();
    return true;
  }
  if (type==='bash') {
    if (pi.shell) throw new Error('A shell command is already running.');
    if (!await host.confirmShell(cmd) || !host.valid()) return false;
    await pi.runShell(cmd.command,cmd.excluded);
    return true;
  }
  if (['model','thinking','tree','fork','clone','compact','quit','settings'].includes(type) &&
      (pi.busy || pi.shell || pi.compacting)) throw new Error('Wait until Pi is idle.');
  switch (type) {
    case 'research': return host.research(arg);
    case 'model': case 'thinking': return (await applyModel(pi,type,arg,host.pickModel)) !== false;
    case 'session': host.info(formatStats(await pi.request('get_session_stats'))); return true;
    case 'name':
      if (arg) {
        await pi.request('set_session_name',{name:arg});
        pi.title = short(arg);
        pi.onChange();
      } else {
        const {sessionName} = await pi.request('get_state');
        host.info(sessionName || 'Unnamed session');
      }
      return true;
    case 'copy': {
      const {text} = await pi.request('get_last_assistant_text');
      if (!text) throw new Error('No assistant text to copy.');
      await host.copy(text);
      return true;
    }
    case 'compact': {
      pi.compacting = true;
      pi.onChange();
      try {
        const data = await pi.request('compact',arg ? {customInstructions:arg} : {});
        host.info(data.tokensBefore==null ? 'Context compacted.' : `Context compacted: ${data.tokensBefore} tokens before${data.estimatedTokensAfter==null?'':`, ~${data.estimatedTokensAfter} after`}.`);
      } finally { pi.compacting=false; pi.onChange(); }
      return true;
    }
    case 'tree': case 'fork': case 'clone': return host.branch(type,arg);
    case 'settings': return host.settings();
    case 'export': return host.exportHtml(arg);
    case 'quit': return host.quit();
    default: throw new Error('Command unavailable here.');
  }
}

module.exports = {catalog,parseInput,route,execute,navigate,treeItems,mcpRows,nativeMcp};
