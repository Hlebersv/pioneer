'use strict';

const createWidgetsComponent = function piWidgets({node,button,send,openChat,openFleet,useSkill}) {
  const body = document.querySelector('#widget-body');
  const refresh = document.querySelector<HTMLButtonElement>('#widget-refresh');
  const blocks = new Map();
  let last:string[],previous:string,query = '';
  function close() { document.body.classList.remove('show-widgets'); }
  function show(key?:string) {
    document.body.classList.add('show-widgets');
    const block = blocks.get(key);
    if (block) {
      block.open = true;
      block.scrollIntoView?.({block:'nearest'});
    }
  }
  document.querySelector<HTMLButtonElement>('#widget-close').onclick = close;
  refresh.onclick = ()=>send('runtime');
  document.addEventListener('keydown',e=>{ if (e.key==='Escape') close(); });

  function section(key,title,count) {
    let details = blocks.get(key);
    if (!details) {
      details = node('details','widget');
      details.id = `widget-${key}`;
      details.open = true;
      blocks.set(key,details);
      body.append(details);
    }
    const summary = node('summary');
    summary.append(node('strong','',title),node('span','widget-total',count));
    const list = node('div','widget-list');
    details.replaceChildren(summary,list);
    return list;
  }

  function tokens(n) {
    if (n<1000) return String(n);
    if (n<10000) return `${(n/1000).toFixed(1)}k`;
    if (n<1000000) return `${Math.round(n/1000)}k`;
    return `${(n/1000000).toFixed(n<10000000 ? 1 : 0)}M`;
  }

  function usage(data) {
    const list = section('usage','Usage','');
    const line = node('div','usage-line');
    const add = (value,title)=>{
      if (line.childElementCount) line.append(document.createTextNode(' '));
      const part = node('span','usage-part',value);
      part.title = title;
      line.append(part);
    };
    const fields = [['input','↑','Input'],['output','↓','Output'],['cacheRead','R','Cache read'],['cacheWrite','W','Cache write']];
    for (const [key,mark,label] of fields) {
      if (data[key]>0) add(`${mark}${tokens(data[key])}`,`${label}: ${data[key].toLocaleString('en-US')} tokens`);
    }
    if (Number.isFinite(data.hit) && (data.cacheRead || data.cacheWrite)) {
      add(`CH${data.hit.toFixed(1)}%`,'Cache hit rate for the latest assistant prompt');
    }
    if (data.codex) {
      const available = Number.isFinite(data.remaining) && Date.now()<data.expires;
      const value = available ? `${data.remaining}%` : '—';
      add(`7d left: ${value}`,available ? `Weekly limit resets ${new Date(data.expires).toLocaleString('en-US')}` : 'Weekly quota unavailable');
    }
    if (data.contextWindow) {
      const used = Number.isFinite(data.contextPercent) ? data.contextPercent.toFixed(1) : '?';
      add(`${used}%/${tokens(data.contextWindow)}`,`Context used / ${data.contextWindow.toLocaleString('en-US')} tokens`);
    }
    list.append(line.childElementCount ? line : node('p','muted','No usage reported yet.'));
  }

  function mcpSummary(mcp:Record<string,{name:string;status:string;toolCount?:number}[]>) {
    const rows = Object.entries(mcp || {}).flatMap(([source,servers])=>
      (servers || []).map(server=>({...server,source})));
    const online = rows.filter(s=>s.status==='connected').length;
    const partial = rows.some(s=>['configured','unknown'].includes(s.status));
    const label = partial ? `${rows.length} listed` : `${online}/${rows.length} connected`;
    return {rows,online,partial,label};
  }

  function servers(mcp,connected,container?:HTMLElement) {
    const {rows,partial,label} = mcpSummary(mcp);
    const list = container || section('mcp','MCP',connected ? label : 'Offline');
    if (container && rows.length) list.append(node('div','current-status',label));
    if (!rows.length) {
      let empty = 'Resume a session to see MCP connections.';
      if (connected) empty = Object.keys(mcp).length ? 'No servers configured.' : 'No status reported yet.';
      list.append(node('p','muted',empty));
    }
    if (partial) list.append(node('p','muted','Configured servers are listed before Pi reports a live connection.'));
    rows.sort((a,b)=>Number(b.status==='connected')-Number(a.status==='connected') || a.name.localeCompare(b.name));
    for (const server of rows) {
      const row = node('div','mcp-server');
      const name = node('strong','ell',server.name);
      name.title=server.name;
      const status = node('span','server-state',server.status);
      if (server.status==='connected') status.classList.add('live');
      if (['failed','needs-auth','blocked'].includes(server.status)) status.classList.add('error');
      const count = Number.isSafeInteger(server.toolCount) ? ` · ${server.toolCount} tools` : '';
      row.append(name,status,node('div','meta',`${server.source}${count}`));
      list.append(row);
    }
  }

  function workers(current,runs) {
    const agents = current?.agents || [];
    const box = section('agents','Subagents',`${agents.length} active`);
    if (!agents.length) box.append(node('p','muted','No active subagents.'));
    for (const agent of agents) {
      const task = current.tasks.find(t=>t.id===agent.task);
      const run = runs.find(r=>r.key===agent.id);
      const chat = current.managed && (run?.single || run?.inspectId);
      const row = button('',chat ? 'Open subagent chat' : 'View in Fleet',()=>{
        close();
        if (chat) openChat(run);
        else openFleet();
      },'widget-row');
      row.append(node('strong','',agent.title),node('span','meta',task?.title || 'Unassigned'),
        node('span','meta',[agent.model || run?.model,agent.tool || run?.tool || 'Running'].filter(Boolean).join(' · ')));
      if (run?.progress) row.append(node('span','meta',run.progress));
      box.append(row);
    }
    if (current) box.append(button('Open Fleet','Manage subagents',()=>{close();openFleet();},'link'));
  }

  function skillList(items,connected,error) {
    const list = section('skills','Skills',String(items.length));
    if (!items.length) {
      list.append(node('p','muted',error || (connected ? 'No skill commands reported.' : 'Resume a session to see skills.')));
      return;
    }
    const search = node('input');
    search.type = 'search';
    search.placeholder = 'Filter skills';
    search.setAttribute('aria-label','Filter skills');
    search.value = query;
    const rows = node('div','skill-list');
    function filter() {
      query = search.value;
      const q = query.toLowerCase().trim();
      rows.replaceChildren();
      for (const skill of items) {
        if (!`${skill.name} ${skill.description}`.toLowerCase().includes(q)) continue;
        const row = button('',`Insert /${skill.name} · ${skill.description}`,()=>{
          close();
          useSkill(skill.name);
        },'widget-row');
        row.append(node('strong','',skill.name.replace(/^skill:/,'')),node('span','meta',skill.description));
        rows.append(row);
      }
      if (!rows.childElementCount) rows.append(node('p','muted','No matches.'));
    }
    search.oninput=filter;
    list.append(search,rows);
    filter();
  }

  function update(current,state) {
    const items = (state.commands || []).filter(c=>c.source==='skill');
    const runs = state.fleet || [];
    const mcp = current?.managed ? state.mcp || {} : {};
    const keys = [JSON.stringify([current?.managed,mcp]),JSON.stringify([current?.agents,current?.tasks,current?.managed,runs]),
      JSON.stringify([items,state.catalogError,current?.managed]),JSON.stringify(state.usage || {})];
    if (previous!==current?.id) {
      query='';
      last=undefined;
      close();
      previous=current?.id;
    }
    refresh.disabled = !current?.managed;
    if (keys[3]!==last?.[3]) usage(state.usage || {});
    if (keys[0]!==last?.[0]) servers(mcp,current?.managed);
    if (keys[1]!==last?.[1]) workers(current,runs);
    if (keys[2]!==last?.[2]) skillList(items,current?.managed,state.catalogError);
    last=keys;
  }
  return {show,close,update,mcpSummary,servers};
};
Object.assign(window,{piWidgets:createWidgetsComponent});
