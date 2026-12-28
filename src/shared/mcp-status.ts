'use strict';

// pi-mcp-adapter may defer initialization until the first MCP operation.
// During that time the public gateway description lists the server names,
// but no runtime status event has been emitted. Never infer a connection
// from registration, or read server definitions, credentials or config files.
const states = new Set(['connected','cached','not-connected','disabled','failed','blocked',
  'disconnected','needs-auth','starting','connecting','configured']);

function mcpRows(records) {
  if (!Array.isArray(records)) return;
  return records.filter(s=>typeof s?.name==='string' && s.name.trim()).map(s=>{
    const status = s.status==='not connected' ? 'not-connected' : s.status;
    return {
      name:s.name.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu,'').trim().slice(0,120),
      status:states.has(status) ? status : 'unknown',
      toolCount:Number.isSafeInteger(s.toolCount) && s.toolCount>=0 ? s.toolCount : undefined
    };
  });
}

function registered(pi) {
  const names = new Map();
  function add(name,status) {
    if (!/^[\w.-]{1,120}$/.test(name)) return;
    if (!names.has(name) || status==='disabled') names.set(name,{name,status});
  }
  let tools;
  try { tools = pi.getAllTools?.(); } catch { return; }
  for (const tool of tools || []) {
    if (typeof tool?.description!=='string') continue;
    if (tool.name==='mcp' && tool.description.startsWith('MCP gateway')) {
      for (const line of tool.description.split('\n')) {
        const match = /^(Servers|Disabled servers(?: \([^)]*\))?): (.+)$/.exec(line);
        if (!match) continue;
        const status = match[1]==='Servers' ? 'configured' : 'disabled';
        for (const value of match[2].split(',')) add(value.trim(),status);
      }
    } else if (tool.name?.startsWith('mcp__')) {
      const match = /^Namespace-proxy for MCP server "([\w.-]+)"\./.exec(tool.description);
      if (match) add(match[1],'configured');
    }
  }
  if (names.size) return [...names.values()];
}

function observeMcp(pi,publish) {
  let snapshot,reportedServers=false;
  // The adapter publishes [] when clearing the previous runtime, including
  // on a cold start. In lazy mode that may be its only startup event.
  function read() {
    if (reportedServers) return snapshot;
    return registered(pi) ?? snapshot;
  }
  function update(servers) {
    const rows = mcpRows(servers);
    if (!rows) return;
    snapshot = rows;
    if (rows.length) reportedServers = true;
    publish(read());
  }
  pi.events?.on('pi-mcp-adapter/status/v1',event=>{
    if (event?.version===1) update(event.servers);
  });
  pi.on('tool_execution_end',event=>{
    const details = event.result?.details;
    if (event.toolName==='mcp' && !event.isError && details?.mode==='status') update(details.servers);
  });
  // After live data, a later [] clears it instead of restoring old names.
  return read;
}

export = {observeMcp,mcpRows,registered};
