'use strict';

const workspace = window.piDesk;
const showPending=window.piPending();
const $ = ((id:string) => document.getElementById(id)) as DeskLookup;
const input = $('input');
const sidebar = document.body.classList.contains('sidebar');
function showChat(visible) {
  childChat.close();
  if (!visible) { setResource(''); fleet.toggle(false); }
  if (!sidebar) return;
  document.body.classList.toggle('chat-mode',visible);
  if (visible) $('chat').scrollTop = $('chat').scrollHeight;
}
const drafts = new Map(), pending = new Set(), expanded = new Set();
const taskStates = {pending:'Pending',start:'Running',running:'Running',complete:'Done',completed:'Done',skipped:'Skipped',failed:'Failed'};
let state: WorkspaceState, current: WorkspaceSession, focusTask = '';
let lastNav:string, lastHead:string, lastChat:string, lastWork:string;
const send = (type,extra = {}) => workspace.send({type,id:state?.selected,...extra});

function node<K extends keyof HTMLElementTagNameMap>(tag:K, className?:string, value?:string|number) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (value !== undefined) el.textContent = String(value);
  return el;
}

function button(label, title, action, style = 'quiet') {
  const el = node('button',style,label);
  el.title = title;
  el.setAttribute('aria-label',title);
  el.onclick = action;
  return el;
}

const composer = window.piComposer({node,button,input,menu:$('completion')});
const childChat = window.piChildChat({node,button,send});
const questions = window.piQuestions({node,button,send});
const newSession = window.piNewSession({node,send});
function openChat(item) {
  fleet.toggle(false);
  setResource('');
  childChat.open(current,item);
}
const fleet = window.piFleet({node,button,send,openChat});
function openFleet() {
  childChat.close();
  setResource('');
  fleet.toggle(true);
}
const widgets = window.piWidgets({node,button,send,openChat,openFleet,useSkill:name=>{
  if (!current?.managed || pending.has(current.id)) return;
  childChat.close();
  fleet.toggle(false);
  setResource('');
  const draft = input.value.replace(/^\/skill:[^\s]*\s*/,'');
  composer.insert(`/${name} ${draft}`);
  composer.hide();
}});

function count(n) {
  const unit = n===1 ? 'agent' : 'agents';
  const badge = node('span','agent-count',n ? `${n} ${unit}` : '');
  badge.hidden = !n;
  badge.title = `Active subagents: ${n}`;
  return badge;
}

function ordered(tasks, parent = '', depth = 0) {
  return tasks.filter(t => t.parent === parent).flatMap(t =>
    [{...t,depth},...ordered(tasks,t.id,depth+1)]);
}

function showTask(s,task) {
  const row = node('div',s===current && task.id===focusTask ? 'task selected' : 'task');
  const label = button('',task.title,() => {
    showChat(true);
    focusTask = task.id;
    if (s === current) draw();
    else send('select',{id:s.id,task:task.id});
  },'row');
  if (task.depth) label.append(node('span','indent','　'.repeat(Math.min(task.depth,8))));
  label.append(node('span','ell',task.title),node('span','task-state',taskStates[task.status] || task.status),count(task.count));
  row.append(label);
  if (s === current) row.append(button('+','Add subtask',() => send('add',{parent:task.id})));
  return row;
}

function sessionCard(s, search) {
  const card = node('article',s===current?'current':'');
  const header = node('div','session');
  const open = expanded.has(s.id) || search;
  if (s.tasks.length) {
    const toggle=button(open?'▾':'▸',`Tasks: ${s.tasks.length}`,()=>{
      if(expanded.has(s.id)) expanded.delete(s.id);
      else expanded.add(s.id);
      drawNav();
    },'quiet session-toggle');
    toggle.setAttribute('aria-expanded',String(open));
    header.append(toggle);
  }
  const source=s.terminal?'Terminal':'History';
  const client=s.bridge?'Bridge':'RPC';
  const mode=s.managed?client:source;
  const date=s.mtime?new Date(s.mtime).toLocaleString('en-US'):'';
  const title=[s.title,s.cwd,[mode,s.busy?'Running':'',date].filter(Boolean).join(' · ')].filter(Boolean).join('\n');
  const select=button('',title,()=>{
    showChat(true);
    focusTask='';
    if(s===current) draw();
    else send('select',{id:s.id});
  },'row');
  select.append(node('span','ell',s.title));
  if(s.questionCount || s.waiting) {
    const badge=node('span','inbox-jump',s.questionCount?`Ask ${s.questionCount}`:'Waiting');
    badge.title='Needs your attention';
    select.append(badge);
  } else if(s.busy && !s.agents.length) select.append(node('span','live','Running'));
  if(s.agents.length) select.append(count(s.agents.length));
  header.append(select);
  if(s.bgRunning) header.append(button(`BG ${s.bgRunning}`,'Running background tasks',()=>{
    if(s===current){showChat(true);setResource('jobs');}
    else {pendingJobs=s.id;select.click();}
  },'bg-badge'));
  card.append(header);
  if(open) for(const task of ordered(s.tasks)) card.append(showTask(s,task));
  return card;
}

let scope = 'All';
function drawNav() {
  const q = $('filter').value.toLowerCase().trim();
  const needsReply = s=>s.questionCount || s.waiting;
  const scopes = {
    All:state.sessions,
    Active:state.sessions.filter(s=>s.busy || s.agents.length || s.bgRunning || needsReply(s)),
    Waiting:state.sessions.filter(needsReply)
  };
  const filters = $('session-scopes');
  filters.replaceChildren();
  for (const [label,items] of Object.entries(scopes)) {
    const b = button(`${label} ${items.length}`,`Show ${label.toLowerCase()} sessions`,()=>{scope=label;drawNav();});
    b.setAttribute('aria-pressed',String(scope===label));
    if (label==='Waiting' && items.length) b.classList.add('awaiting');
    filters.append(b);
  }
  const matches = scopes[scope].filter(s => [s.title,s.cwd,...s.tasks.map(t => t.title),...s.agents.map(w=>w.title)]
    .some(name => name?.toLowerCase().includes(q)));
  const total = state.sessions.reduce((n,s) => n+s.agents.length,0);
  $('stats').textContent = state.issue || `Sessions: ${state.sessions.length}   ·   Active subagents: ${total}`;
  $('sessions').replaceChildren(...matches.map(s => sessionCard(s,!!q)));
  if (!matches.length) $('sessions').append(node('p','muted',q ? 'No matches' : 'No sessions'));
}

function drawHead() {
  const head = $('head');
  head.replaceChildren();
  if (sidebar) head.append(button('←','All sessions',()=>showChat(false)));
  if (!current) { head.append(node('strong','','Start with + New session')); return; }
  const main = node('div','title');
  main.append(node('strong','ell',current.title),node('span','meta ell',[current.cwd,current.model].filter(Boolean).join(' · ')));
  main.title = current.cwd;
  head.append(main);
  // Only the editor needs these shortcuts; Web has its own layout tabs.
  if (!$('tab-fleet')) {
    head.append(button(`Fleet · ${current.agents.length}`,'Open agent graph and launch a swarm',()=>{
      childChat.close();
      setResource('');
      fleet.toggle();
    },'secondary fleet-button'));
    head.append(button('Graph','Open Swarm Graph',()=>send('graph'),'secondary graph-button'));
  }
  head.append(button('Details','MCP, active agents and skills',()=>widgets.show(),'secondary details-button'));
  if (current.canFork) {
    const resume = button(current.terminal ? 'Connect' : 'Resume',
      current.terminal ? 'Connect to running Pi without closing the terminal' : 'Resume this session',()=>send('resume'),'primary');
    const fork = button('Fork','Continue in a new session',()=>send('fork'),'secondary');
    resume.disabled = fork.disabled = !!state.starting;
    head.append(resume,fork);
  }
  if (current.bridge) head.append(button('Disconnect','Leave Pi running in the terminal',()=>send('disconnect'),'secondary'));
  else if (current.managed && !current.busy && !current.shell && !current.compacting) head.append(button('Close Pi','End the Pi process',()=>send('close'),'secondary'));
  head.append(button('+ Task','Add local task',()=>send('add'),'secondary'));
}

function agentRow(w, tasks) {
  const row = node('div','agent');
  const item = (state.fleet || []).find(n=>n.key===w.id);
  const title = [w.title,w.tool].filter(Boolean).join(' · ');
  const name = current.managed && (item?.single || item?.inspectId) ?
    button(title,`Open chat · ${w.title}`,()=>openChat(item),'link ell agent-chat') :
    node('span','ell',title);
  name.title = [name.title,w.source,w.runId].filter(Boolean).join(' · ');
  const select = node('select');
  select.setAttribute('aria-label',`Task for ${w.title}`);
  for (const task of [{id:'',title:'Unassigned',depth:0},...tasks]) {
    const option = node('option','','　'.repeat(task.depth)+task.title);
    option.value = task.id;
    option.selected = task.id === w.task;
    select.append(option);
  }
  select.onchange = () => send('assign',{agent:w.id,task:select.value});
  row.append(name,select);
  return row;
}

let resource = '', pendingJobs:string, lastActivity:string;
const activityTab = () => resource === 'jobs' || resource === 'lens' || resource === 'mcp';

function reportCard(report) {
  const box = node('details','lens-report');
  box.append(node('summary','',report.title || 'Pi Lens'),node('pre','',report.text));
  return box;
}

function jobCard(job) {
  const box = node('details','job-card');
  const summary = node('summary');
  const status = node('span','job-state',job.status);
  if (job.status === 'running') status.classList.add('live');
  if (['failed','killed'].includes(job.status)) status.classList.add('error');
  summary.append(status,node('strong','',job.title));
  const parts = [job.id,job.agent?'agent':'shell'];
  if (job.pid) parts.push(`PID ${job.pid}`);
  if (Number.isInteger(job.exitCode)) parts.push(`exit ${job.exitCode}`);
  if (job.startTime) parts.push(new Date(job.startTime).toLocaleString('en-US'));
  if (job.endTime && job.startTime) parts.push(`${((job.endTime-job.startTime)/1000).toFixed(1)} s`);
  box.append(summary,node('div','meta',parts.join(' · ')));
  if (job.error) box.append(node('div','error',job.error));
  if (job.hasLog) box.append(button('Open log','Open task output in the editor',
    ()=>send('jobLog',{jobId:job.id}),'link'));
  return box;
}

function drawActivity() {
  const box = $('resource-list');
  const top = box.scrollTop;
  if (resource === 'mcp') {
    box.replaceChildren();
    widgets.servers(current?.managed ? state.mcp || {} : {},current?.managed,box);
    box.scrollTop = top;
    return;
  }
  const opened = new Set([...box.querySelectorAll('details')].filter(el=>el.open).map(el=>el.dataset.key));
  const jobs = resource === 'jobs';
  const items = (jobs ? state.jobs : state.reports) || [];
  const status = jobs ? state.bgStatus : state.lensStatus;
  const fragment = document.createDocumentFragment();
  if (status) fragment.append(node('div','current-status',status));
  if (!items.length) fragment.append(node('p','muted',jobs ?
    'No background tasks recorded in this session.' : 'No Pi Lens reports recorded in this session.'));
  for (const [index,item] of items.entries()) {
    const row = jobs ? jobCard(item) : reportCard(item);
    row.dataset.key = jobs ? item.id : `${items.length-index}:${item.title}`;
    row.open = opened.has(row.dataset.key);
    fragment.append(row);
  }
  box.replaceChildren(fragment);
  box.scrollTop = top;
}

function setResource(type) {
  resource = type;
  const list = $('resource-list');
  list.hidden = !type;
  list.replaceChildren();
  if (activityTab()) {
    drawActivity();
    if (type==='mcp' && current?.managed) send('runtime');
  } else if (type) {
    list.append(node('p','muted','Loading…'));
    send(type);
  }
  drawResources();
}

function drawResources() {
  const box = $('resources');
  box.replaceChildren();
  if (!current) return;
  const jobs = state.jobs || [];
  const running = jobs.filter(j=>j.status==='running').length;
  const lens = state.lensStatus || state.reports?.length || 0;
  const {rows,online,partial} = widgets.mcpSummary(state.mcp);
  const count = partial ? `${rows.length} listed` : `${online}/${rows.length}`;
  const mcp = current.managed && rows.length ? `MCP · ${count}` : 'MCP';
  const tabs = [['files','Artifacts'],['links',`Links · ${state.links}`],
    ['jobs',`BG tasks · ${running}/${jobs.length}`],['lens',`Pi Lens · ${lens}`],['mcp',mcp]];
  for (const [type,label] of tabs) {
    const active = type === resource;
    const toggle = button(label+(active?' ▴':' ▾'),label,()=>setResource(active?'':type),'link');
    toggle.dataset.kind = type;
    if (type === 'jobs') toggle.title = 'Background tasks: running / total';
    if (type === 'lens') toggle.title = 'Pi Lens: live status or recent report count';
    if (type === 'mcp') toggle.title = 'MCP servers and connection status';
    toggle.setAttribute('aria-controls','resource-list');
    toggle.setAttribute('aria-expanded',String(active));
    box.append(toggle);
  }
}

function showItems(data) {
  if (data.id !== current?.id || data.resourceList !== resource || data.version !== state.resourceVersion) return;
  const box = $('resource-list');
  if (resource==='links') {
    window.piLinks(box,data.items,{node,button,open:target=>send('open',{target})});
    return;
  }
  const top = box.scrollTop;
  const fragment = document.createDocumentFragment();
  if (!data.items.length) fragment.append(node('p','muted','No local files available.'));
  for (const item of data.items) {
    const row = button('',item.target,()=>{
      send('open',{target:item.target});
      setResource('');
    },'resource-item');
    row.append(node('strong','ell',item.label));
    if (item.label !== item.target) row.append(node('span','meta ell',item.target));
    fragment.append(row);
  }
  box.replaceChildren(fragment);
  box.scrollTop = top;
}

document.addEventListener('keydown',e => {
  if (e.key === 'Escape' && resource) setResource('');
});
document.addEventListener('pointerdown',e => {
  if (resource && !(e.target as Element).closest('#resources, #resource-list')) setResource('');
});

function drawWork() {
  const work = $('work');
  work.replaceChildren();
  if (state.issue) work.append(node('p','error',state.issue));
  if (!current) return;
  const tasks = ordered(current.tasks);
  const task = tasks.find(t => t.id === focusTask);
  const group = new Set(task ? [task.id,...ordered(tasks,task.id).map(t => t.id)] : []);
  if (task) {
    const row = node('div','toolbar');
    row.append(button('← All','Show all subagents',() => { focusTask=''; draw(); },'link'),
      node('strong','ell',task.title),count(task.count));
    if (task.id.startsWith('local:')) {
      const next = {pending:'Start',start:'Complete',complete:'Reopen'};
      row.append(button(next[task.status],'Change status',()=>send('cycle',{task:task.id}),'secondary'));
    } else row.append(node('span','meta',`Pi · ${task.status}`));
    row.append(button('+','Add subtask',()=>send('add',{parent:task.id})));
    work.append(row);
  }
  const shown = current.agents.filter(w => !task || group.has(w.task));
  if (shown.length) {
    work.append(node('div','caption',`Active subagents · ${shown.length}`));
    for (const w of shown) work.append(agentRow(w,tasks));
  } else if (task) work.append(node('p','muted','No active subagents here. Select All to assign one.'));

}

const openSummaries = new Set();

function showThinking(msg,index) {
  const box = node('div','thought');
  const caption = ['Thinking',msg.level,msg.tokens ? `${msg.tokens} tokens` : '',
    msg.durationMs ? `${(msg.durationMs/1000).toFixed(1)} s` : ''].filter(Boolean).join(' · ');
  box.append(node('div',msg.running?'caption live':'caption',caption+(msg.running?'…':'')));
  if (!msg.text) return box;
  const summary = node('div','summary-text',msg.text);
  box.append(summary);
  if (!msg.running && (msg.text.length > 240 || msg.text.split('\n').length > 4)) {
    const toggle = button('','Expand or collapse Thinking',()=>{
      if (openSummaries.has(index)) openSummaries.delete(index);
      else openSummaries.add(index);
      update();
    },'link');
    function update() {
      const open = openSummaries.has(index);
      summary.classList.toggle('clamped',!open);
      toggle.setAttribute('aria-expanded',String(open));
      toggle.textContent = open ? 'Collapse' : 'Expand';
    }
    update();
    box.append(toggle);
    box.classList.add('clickable');
    box.onclick = event => {
      if ((event.target as Element).closest('button') || window.getSelection?.()?.toString()) return;
      toggle.click();
    };
  }
  return box;
}

function showCompaction(msg,index) {
  let label='Context compacted';
  if (msg.running) label='Compacting context…';
  if (msg.aborted) label='Compaction cancelled';
  if (msg.failed) label='Compaction failed';
  const tokens=msg.tokens ? msg.tokens.toLocaleString('en-US') : '';
  const count=tokens && (msg.after==null ? `${tokens} tokens before` : `${tokens} → ~${msg.after.toLocaleString('en-US')} tokens`);
  const caption=[label,msg.reason,count].filter(Boolean).join(' · ');
  const box=node('div','thought compaction');
  if (msg.text) {
    const key=`compact:${current.id}:${msg.entryId || index}`;
    const details=node('details');
    details.open=openSummaries.has(key);
    details.ontoggle=()=>{
      if (details.open) openSummaries.add(key);
      else openSummaries.delete(key);
    };
    details.append(node('summary','caption',caption),node('div','summary-text',msg.text));
    box.append(details);
  } else box.append(node('div',msg.running?'caption live':'caption',caption));
  return box;
}

const toolCards = new Map();

function showTool(msg,index) {
  const key = msg.callId || index;
  const before = toolCards.get(key);
  const data = JSON.stringify(msg);
  if (before?.data === data) return before.card;
  const card = window.piToolCard(msg,{node,button,send});
  toolCards.set(key,{data,card});
  return card;
}

document.addEventListener('keydown',e => {
  if (current && e.ctrlKey && !e.altKey && !e.metaKey && e.code === 'KeyO') {
    e.preventDefault();
    send('expandTools');
  }
});

function measureToolPreviews() {
  for (const card of $('chat').querySelectorAll<DeskElement>('.tool-preview')) card.measurePreview?.();
}
if (typeof ResizeObserver !== 'undefined') {
  new ResizeObserver(measureToolPreviews).observe($('chat'));
}

function drawChat(switched) {
  const chat = $('chat');
  const bottom = chat.scrollHeight-chat.scrollTop-chat.clientHeight < 60;
  const previous = chat.scrollHeight;
  const top = chat.scrollTop;
  const before = Number(chat.dataset.size || 0);
  const fragment = document.createDocumentFragment();
  if (state.more) fragment.append(button('Show earlier messages','Load more',()=>send('more'),'link'));
  const messages = [...state.chat,...(state.activity || [])];
  if (switched || toolCards.size > 2*messages.length+8) toolCards.clear();
  if (state.partial) messages.push({role:'assistant',text:state.partial,streaming:true});
  for (const [index,msg] of messages.entries()) {
    if (msg.role === 'background') {
      const job = state.jobs?.find(j=>j.id===msg.job.id) || msg.job;
      fragment.append(jobCard(job));
      continue;
    }
    if (msg.role === 'lens') {
      fragment.append(reportCard(msg));
      continue;
    }
    if(msg.role==='subagent') {
      const result=node('div','message subagent-output');
      result.append(node('div','caption',`${msg.title} · ${msg.status}`),node('pre','tool-output',msg.text));
      for(const output of msg.outputs || []) result.append(button('Open output',output.title,
        ()=>send('openOutput',{key:output.key}),'link'));
      fragment.append(result);
      continue;
    }
    if (msg.role==='compaction') {
      fragment.append(showCompaction(msg,(state.offset || 0)+index));
      continue;
    }
    if (msg.role === 'thinking') {
      fragment.append(showThinking(msg,(state.offset || 0)+index));
      continue;
    }
    if (msg.role === 'tool') {
      fragment.append(showTool(msg,index));
      continue;
    }
    const block = node('div',`message ${msg.role}`);
    if (msg.streaming) block.classList.add('streaming');
    const body = node('div','body');
    if (!msg.streaming && window.piMarkdown) window.piMarkdown(body,msg.text,target=>send('open',{target}));
    else body.textContent = msg.text;
    block.append(node('div','caption',msg.role==='user'?'You':'Pi'),body);
    fragment.append(block);
  }
  if (!messages.length && !state.research?.length && current) {
    const empty = node('div','message muted');
    empty.append(node('strong','',current.managed ? 'Ready for your first message' : 'No messages yet.'));
    if (current.cwd) empty.append(node('p','',`Working folder: ${current.cwd}`));
    fragment.append(empty);
  }
  chat.replaceChildren(fragment);
  drawResearch();
  measureToolPreviews();
  chat.dataset.size = String(state.chat.length);
  if (switched || bottom) chat.scrollTop = chat.scrollHeight;
  else if (state.chat.length > before+1) chat.scrollTop = top+chat.scrollHeight-previous;
  else chat.scrollTop = top;
}

function drawResearch() {
  const chat=$('chat');
  const rows=chat.querySelectorAll('.research-live');
  for(const [index,item] of (state.research || []).entries()){
    const row=rows[index] || node('div','message assistant research-live');
    if(!rows[index]){
      row.append(node('div','caption'),node('div','body'));
      chat.append(row);
    }
    row.firstElementChild.textContent=item.label;
    row.lastElementChild.textContent=item.text;
  }
  for(let i=state.research?.length || 0;i<rows.length;i++)rows[i].remove();
}

// Project only content already intended for display. Do not send history,
// provider payloads, arbitrary arguments or drafts to the graph frame.
function publishPreview() {
  if(!workspace.preview || !state?.selected)return;
  const activity=state.activity || [];
  const thinking=activity.find(item=>item.role==='thinking' && (item.running || item.text));
  const tools=activity.filter(item=>item.role==='tool' && !item.excluded && (item.preparing || item.running))
    .slice(-5).map(item=>({
      name:item.text || 'tool',preparing:!!item.preparing,
      input:['bash','codemode','write','edit'].includes(item.text)?item.source?.slice(-2000) || '':'',
      output:item.output?.slice(-2000) || ''
    }));
  workspace.preview({id:state.selected,research:state.research,text:state.partial?.slice(-8000) || '',
    summary:thinking?.text?.slice(-4000) || '',thinking:!!thinking?.running,tools});
}

function streamText(frame) {
  if (!state || frame.id!==state.selected) return;
  if (frame.offset!==(state.partial || '').length) { send('sync'); return; }
  const chat = $('chat');
  const bottom = chat.scrollHeight-chat.scrollTop-chat.clientHeight<60;
  state.partial=(state.partial || '')+frame.delta;
  publishPreview();
  let body = chat.querySelector('.streaming .body');
  if (!body) {
    if (!state.chat.length && !state.activity?.length) chat.replaceChildren();
    const block = node('div','message assistant streaming');
    body = node('div','body');
    block.append(node('div','caption','Pi'),body);
    chat.append(block);
  }
  // Diff frames do not rebuild earlier messages or the fleet. Full snapshots
  // restore rich Markdown, including when a turn ends.
  if(body.lastChild?.nodeType===3) (body.lastChild as Text).appendData(frame.delta);
  else body.textContent=state.partial;
  lastChat = undefined;
  if (bottom) chat.scrollTop = chat.scrollHeight;
}

function drawReviewer() {
  const control = $('reviewer');
  const review = state.reviewer || {};
  const available = typeof review.enabled === 'boolean';
  const labels = {off:'Off',ready:'On',running:'Running',error:'Error',remote:'Remote'};
  const label = review.pending ? 'Updating…' : (labels[review.state] || 'N/A');
  control.hidden = !current?.managed;
  control.disabled = !available || review.pending===true || !!current?.waiting;
  control.textContent = `Reviewer: ${label}`;
  control.dataset.state = review.state || 'unavailable';
  if (available) control.setAttribute('aria-pressed',String(review.enabled));
  else control.removeAttribute('aria-pressed');
  control.title = review.enabled ? 'Turn off AI permission review for this session. Keep normal permission prompts.' :
    'Turn on AI permission review for this session.';
  if (!available) control.title = 'Session reviewer is unavailable. Check /review status in Pi.';
  if (current?.waiting) control.title = 'Answer the pending dialog in Pi first.';
}

function draw(switched = false) {
  const navKey = JSON.stringify([state.sessions,state.selected,focusTask]);
  if (lastNav !== navKey) { lastNav = navKey; drawNav(); }
  composer.update(current?.id,state.commands || [],switched);
  widgets.update(current,state);
  questions.update(current,state.questions || [],state.permission);
  showPending(current?.id,state.queue ?? (current?.queued ? {pending:true,count:0,rows:[]} : undefined),state.permission,item=>send('reviewShown',item));
  fleet.update(current,state.fleet || [],focusTask);
  childChat.update(current,state.fleet || []);
  const headKey = JSON.stringify([current?.id,current?.agents.length,current?.title,current?.busy,current?.shell,current?.compacting,current?.managed,current?.canFork,current?.terminal,current?.bridge,current?.model,state.starting,state.links,state.hasFiles]);
  if (lastHead !== headKey) { lastHead = headKey; drawHead(); drawResources(); }
  const activityKey = JSON.stringify([current?.id,current?.managed,state.jobs,state.reports,state.bgStatus,state.lensStatus,state.mcp]);
  if (lastActivity !== activityKey) {
    lastActivity = activityKey;
    drawResources();
    if (activityTab()) drawActivity();
  }
  const workKey = JSON.stringify([current?.id,current?.managed,current?.tasks,current?.agents,
    state.fleet?.map(n=>n.key),focusTask,state.issue]);
  if (lastWork !== workKey) { lastWork = workKey; drawWork(); }
  const chatKey = JSON.stringify([state.chat,state.partial,state.activity,state.more,state.research]);
  if (switched || lastChat !== chatKey) { lastChat = chatKey; drawChat(switched); }
  $('new').disabled = !!state.starting;
  $('new').textContent = state.starting ? 'Starting…' : '+ New session';
  const live = (state.activity || []).some(item => item.role === 'thinking');
  let status = current?.terminal ? 'Connect to terminal Pi or send a message to attach.' : 'Send to resume this session.';
  if(state.watching)status='Live terminal output · Connect to send messages';
  if (current && state.attaching===current.id) status = 'Approve the connection in terminal Pi…';
  else if (current?.transferring) status = 'Transferring to terminal…';
  else if (current?.readOnly) status = 'Read-only · Session transferred to terminal.';
  else if (state.starting) status = 'Connecting to Pi…';
  else if (current?.managed) {
    status = 'Pi ready';
    if (current.busy) status = current.tools.join(', ') || (live ? 'Thinking…' : 'Pi is responding…');
    const draft=state.activity?.find(item=>item.preparing);
    if (draft) status=`Preparing ${draft.text}…`;
    if (current.shell) status = 'Shell running…';
    if (current.compacting) status = 'Compacting context…';
    if (current.bridge) {
      if (current.queued && !state.queue?.rows?.length) status = 'Queued in Pi · text unavailable';
      if (current.waiting) status = 'Waiting for input in the terminal';
      if (current.questionCount) status = state.permission ? 'Review permission above' : 'Answer above or in the terminal';
      status = `Bridge · ${status}`;
    }
  } else if (current?.closed && !current.canFork) status = current.closed;
  $('status').textContent = status;
  $('status').title = status;
  $('model').textContent = current?.model || 'Model';
  $('model').title = 'Change model';
  $('thinking').textContent = current?.thinking ? `Thinking · ${current.thinking}` : 'Thinking';
  $('thinking').title = 'Thinking level';
  drawReviewer();
  $('model').disabled = $('thinking').disabled = !!(current?.busy || current?.shell || current?.compacting);
  document.querySelector('footer').hidden = !current;
  input.form.hidden = Boolean(current?.readOnly || current?.transferring || (!current?.managed && !current?.canFork));
  $('model').hidden = $('thinking').hidden = !current?.managed;
  $('stop').hidden = !current?.busy && !current?.shell;
  $('stop').textContent = current?.shell ? 'Stop shell' : 'Stop';
  updateSend();
}

const commandHint = node('small','command-hint');
commandHint.id='command-hint';
commandHint.hidden=true;
commandHint.setAttribute('role','status');
input.before(commandHint);
input.setAttribute('aria-describedby',commandHint.id);

function terminalHint() {
  const text=input.value.trimStart();
  if (text.startsWith('!') && (current?.bridge || (!current?.managed && current?.terminal)))
    return 'Use the connected Pi terminal for shell commands. Bridge does not run them.';
  const name=/^\/([^\s]+)/.exec(text)?.[1];
  if (name && state.commands?.some(cmd=>cmd.name===name && cmd.source==='terminal'))
    return `/${name} requires the Pi terminal. Nothing will be sent.`;
  return '';
}

function updateSend() {
  const shell = input.value.startsWith('!');
  const excluded = input.value.startsWith('!!');
  const hint=terminalHint();
  commandHint.textContent=hint;
  commandHint.hidden=!hint;
  $('send').disabled = !!hint || pending.has(state.selected) || !input.value.trim();
  $('send').textContent = current?.busy ? 'Steer' : 'Send';
  if (shell) $('send').textContent = excluded ? 'Run · no context' : 'Run shell';
  if (hint) $('send').textContent = 'Terminal only';
  input.classList.toggle('shell-input',shell);
}

workspace.listen(data => {
  if(data.streamReset) {
    fleet.reconnect();
    if(pending.size) {
      pending.clear();
      $('status').textContent='Connection restored. Check history before resending.';
    }
    return;
  }
  if(data.researchStream){
    if(!state || state.selected!==data.id)return;
    state.research=data.research as LiveResearch;
    const chat=$('chat');
    const follow=chat.scrollHeight-chat.scrollTop-chat.clientHeight<60;
    publishPreview();
    drawResearch();
    if(follow)chat.scrollTop=chat.scrollHeight;
    return;
  }
  if (data.stream) { streamText(data); return; }
  if (data.answerResult) { questions.result(data as Parameters<typeof questions.result>[0]); return; }
  if (data.newSession) {
    newSession.receive(data as NewSessionEvent);
    if (data.newSession==='created' && current?.id===data.id) {
      $('filter').value = '';
      scope = 'All';
      focusTask = '';
      drawNav();
      $('sessions').scrollTop = 0;
      widgets.close();
      fleet.toggle(false);
      showChat(true);
      input.focus();
    }
    return;
  }
  if (data.prefill) {
    if (data.prefill===current?.id && (!input.value || (pending.has(current.id) && input.value.startsWith('/tree')))) {
      composer.insert(data.text);
      composer.hide();
    }
    return;
  }
  if(data.teamReply && typeof data.id==='string' && typeof data.request==='number') {
    fleet.teamReply({id:data.id,request:data.request,error:typeof data.error==='string'?data.error:undefined,result:data.result as TeamReply['result']});
    return;
  }
  if (data.fleetReply) {
    if (typeof data.request === 'string') childChat.reply(data);
    else fleet.reply(data);
    return;
  }
  if (data.resourceList) { showItems(data); return; }
  if (data.locked) {
    $('stats').textContent = 'History access was not granted';
    $('sessions').replaceChildren(button('Open history','Request access',()=>send('ready'),'secondary'));
    return;
  }
  if (data.started) { scope='All'; lastNav=undefined; showChat(true); return; }
  if (data.sent || data.failed) {
    if (data.sent) composer.remember(data.sent,data.message);
    pending.delete(data.sent || data.failed);
    if (data.sent && drafts.get(data.sent) === data.message) {
      drafts.delete(data.sent);
      send('draft',{id:data.sent,present:false});
      if (state.selected===data.sent) {
        input.value = '';
        composer.hide();
      }
    }
    draw();
    return;
  }
  const host=document.getElementById('desk-host');
  if(host && data.host) {host.hidden=false;host.title=host.textContent=String(data.host);}
  const switched = state?.selected !== data.selected;
  const hadAgents = !!state?.sessions?.find(s=>s.id===state.selected)?.agents.length;
  const firstView = !state?.selected;
  const refreshList = resource && state?.resourceVersion !== data.resourceVersion;
  state = data as WorkspaceState;
  current = state.sessions.find(s => s.id === state.selected);
  publishPreview();
  if (switched) {
    openSummaries.clear();
    if (resource) setResource('');
    input.value = drafts.get(state.selected) || '';
    if (!current?.tasks.some(t => t.id === focusTask)) focusTask = '';
  }
  if (pendingJobs && pendingJobs === current?.id) {
    pendingJobs = undefined;
    setResource('jobs');
  }
  if (!switched && refreshList && ['links','files'].includes(resource)) send(resource);
  if (!current) showChat(false);
  draw(switched);
  // A new swarm may be launched by Pi itself. Don't keep taking focus on
  // every progress frame once the user has gone back to Chat.
  const active = current?.agents?.length || 0;
  const started = !switched && !hadAgents && active>0;
  if (current && $('tab-fleet') && (data.revealFleet ||
      firstView ||
      (started && !input.value.trim() && !current.waiting && !current.questionCount))) {
    send('graph');
  }
});

$('new').onclick = () => send('new');
$('model').onclick = () => send('model');
$('thinking').onclick = () => send('thinking');
$('reviewer').onclick = () => {
  if ($('reviewer').disabled || !current?.managed) return;
  $('reviewer').disabled = true;
  send('reviewer',{enabled:!state.reviewer.enabled});
};
$('stop').onclick = () => send('stop');
$('filter').oninput = () => { if (state) drawNav(); };
input.oninput = () => {
  if (Boolean(drafts.get(state.selected)) !== Boolean(input.value)) send('draft',{present:Boolean(input.value)});
  drafts.set(state.selected,input.value);
  updateSend();
  composer.change();
};
input.onkeydown = e => {
  if (composer.key(e)) return;
  if (e.key === 'Escape' && (current?.busy || current?.shell)) {
    e.preventDefault();
    send('stop');
    return;
  }
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    input.form.requestSubmit();
  }
};
input.form.onsubmit = e => {
  e.preventDefault();
  if (terminalHint() || current?.readOnly || current?.transferring || (!current?.managed && !current?.canFork) ||
      pending.has(current.id) || !input.value.trim()) return;
  const tabs = new Map([['/links','links'],['/bg','jobs'],['/pi-lens','lens'],['/mcp','mcp']]);
  const text = input.value.trim();
  const type = tabs.get(text);
  const local = ['/fleet','/artifacts','/skills','/hotkeys'].includes(text);
  composer.hide();
  if (type || local) {
    input.value = '';
    drafts.delete(current.id);
    send('draft',{present:false});
    if (type) setResource(type);
    else if (text==='/artifacts') send('artifacts');
    else if (text==='/fleet') openFleet();
    else if (text==='/hotkeys') {
      setResource('');
      const box = $('resource-list');
      box.hidden = false;
      resource = 'hotkeys';
      box.append(node('pre','shortcut-help','/  Commands    ↑ ↓  Select    Tab  Complete\nEnter  Send    Shift+Enter  New line\nEsc  Dismiss / stop    Ctrl+O  Expand tools\n!  Shell    !!  Shell without model context'));
    } else {
      widgets.show(text.slice(1));
      if (current.managed) send('runtime');
    }
    draw();
    return;
  }
  pending.add(current.id);
  $('send').disabled = true;
  send('send',{message:input.value});
};
send('ready');
