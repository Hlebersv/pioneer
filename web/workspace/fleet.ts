'use strict';

const createFleetComponent = function piFleet({node,button,send,openChat}) {
  const panel = document.getElementById('fleet');
  const main = panel.parentElement;
  const graph = node('div','fleet-graph');
  const plan = node('div','fleet-plan');
  const detail = node('div','fleet-detail');
  const receipt = node('pre','fleet-reply');
  const toolbar = node('div','toolbar');
  const add = button('New swarm','Plan a parallel review',()=>request('catalog'),'primary');
  const team=window.piTeam(send);
  toolbar.append(button('← Chat','Return to chat',()=>toggle(false),'secondary'),add,team.toggle);
  const controls = node('div','fleet-filters');
  const search = node('input','fleet-search');
  search.type='search';
  search.placeholder='Filter by agent, model, task or tool';
  search.setAttribute('aria-label',search.placeholder);
  const counters = node('div','fleet-counters');
  controls.append(counters,search);
  panel.append(toolbar,team.panel,plan,receipt,controls,graph);
  let current:SessionCard, nodes:AgentCard[] = [], selected:string, pending:number, last:string, focus:string, serial = 0, filter='All';
  search.oninput=()=>draw();

  function timeText(ms) {
    const seconds = Math.max(0,Math.floor(ms/1000));
    const mm = String(Math.floor(seconds/60)%60).padStart(2,'0');
    const ss = String(seconds%60).padStart(2,'0');
    return seconds>=3600 ? `${Math.floor(seconds/3600)}:${mm}:${ss}` : `${mm}:${ss}`;
  }
  if (typeof setInterval==='function') setInterval(()=>{
    if (panel.hidden) return;
    for (const clock of graph.querySelectorAll('time[data-start]')) clock.textContent = timeText(Date.now()-Number(clock.dataset.start));
  },1000);

  function category(item) {
    if (item.attention || ['failed','rejected','partial','paused','unknown'].includes(item.status)) return 'Attention';
    if (['pending','queued'].includes(item.status)) return 'Queued';
    return item.active ? 'Running' : 'Finished';
  }

  function taskPath(taskId) {
    let id = taskId;
    const path = [], seen = new Set();
    while (id && !seen.has(id)) {
      seen.add(id);
      const task = current.tasks.find(t=>t.id===id);
      if (!task) break;
      path.unshift(task.title);
      id = task.parent;
    }
    return path.join(' / ');
  }

  function toggle(visible = panel.hidden) {
    panel.hidden = !visible;
    team.visible(visible);
    main.classList.toggle('fleet-mode',visible);
    if (visible) draw();
    else receipt.textContent='';
  }

  let operation = '';
  function reconnect() {
    team.reconnect();
    if (!pending) return;
    pending = undefined;
    add.disabled = !current?.managed;
    const submit = plan.querySelector('.fleet-launch');
    if (submit) submit.disabled = false;
    receipt.textContent = ['launch','steer','stop'].includes(operation)
      ? 'Connection restored. Check Pi before retrying. Nothing was resent.'
      : 'Connection restored. Please repeat your request.';
    drawDetail();
  }

  function request(action,extra={}) {
    if (pending || !current?.managed) return;
    pending = ++serial;
    operation = action;
    receipt.classList.remove('error');
    receipt.textContent = action==='launch' ? 'Waiting for launch confirmation…' : 'Contacting pi-subagents…';
    send('fleet',{action,request:pending,...extra});
    add.disabled = true;
    drawDetail();
  }

  function reply(message) {
    if (!pending || message.id !== current?.id || message.request !== pending) return;
    pending = undefined;
    add.disabled = !current.managed;
    receipt.classList.toggle('error',!!message.error);
    receipt.textContent = message.error || message.text || '';
    if (message.models) composer(message);
    if (message.submitted) plan.replaceChildren();
    const submit = plan.querySelector('.fleet-launch');
    if (submit) submit.disabled = false;
    drawDetail();
    if (receipt.textContent) receipt.scrollIntoView?.({block:'nearest'});
  }

  function choices(label,values,preferred) {
    const select = node('select');
    select.setAttribute('aria-label',label);
    for (const value of values) {
      const option = node('option','',value);
      option.value = value;
      if (value === preferred) option.selected = true;
      select.append(option);
    }
    return select;
  }

  function composer({models,roles,researchTopics}) {
    const profile=window.piProfile();
    profile.reset(researchTopics);
    const brief = node('textarea');
    brief.placeholder = 'Shared brief: goal, files, constraints and expected result';
    brief.setAttribute('aria-label','Shared brief');
    brief.rows = 3;
    brief.maxLength = 4000;
    const task = current.tasks.find(t=>t.id===focus);
    brief.value = task?.title || '';
    const lanes = node('div','lanes');
    const plus = button('+ Agent','Add a parallel agent',()=>lane(''),'secondary');
    const submit = button('Review launch','Confirm roles, models and tasks before launch',()=>{
      const rows = [...lanes.children].map(row=>{
        const [agent,model,skill] = row.querySelectorAll('select');
        const topic = skill.value && profile.value().mode==='research' ? skill.value : undefined;
        return {agent:agent.value,model:model.value,focus:row.querySelector('input').value,topic};
      });
      if (!brief.value.trim()) { brief.focus(); return; }
      if (pending) return;
      submit.disabled = true;
      request('launch',{...profile.value(),brief:brief.value,lanes:rows,taskId:task?.id});
    },'fleet-launch');
    function lane(hint) {
      if (lanes.childElementCount >= 4) return;
      const row = node('div','lane');
      const role = choices('Agent role',roles,'reviewer');
      const preferred = models.find(value=>value.endsWith(`/${current.model}`)) || models[0];
      const model = choices('Model',models,preferred);
      const note = node('input');
      note.placeholder = 'Focus for this agent';
      note.value = hint;
      note.maxLength = 500;
      note.setAttribute('aria-label','Agent focus');
      const remove = button('×','Remove agent',()=>{
        if (lanes.childElementCount > 1) row.remove();
        plus.disabled = false;
      });
      row.append(role,model,remove,note,profile.agentTopic());
      lanes.append(row);
      plus.disabled = lanes.childElementCount >= 4;
    }
    lane('Correctness and edge cases');
    lane('Test coverage and regressions');
    const commands = node('div','toolbar');
    commands.append(plus,button('Cancel','Discard plan',()=>plan.replaceChildren()),submit);
    plan.replaceChildren(node('strong','',task ? `Parallel review · ${task.title}` : 'Parallel review'),
      node('p','muted','1–4 independent agents · fresh context · choose a model per agent'),profile.row,brief,lanes,commands);
    brief.focus();
  }

  function drawDetail() {
    detail.replaceChildren();
    const item = nodes.find(n=>n.key===selected);
    if (!item) return;
    detail.append(node('strong','',item.title),node('div','meta',
      [item.model,item.status,item.id].filter(Boolean).join(' · ')));
    const stats = [item.agent,item.turns ? `${item.turns} turns` : '',item.toolCount ? `${item.toolCount} tools` : ''].filter(Boolean);
    if (stats.length) detail.append(node('div','meta',stats.join(' · ')));
    if (item.progress || item.tool) detail.append(node('p','',item.progress || item.tool));
    if (item.attention && item.active) detail.append(node('span','attention-note','Check the transcript or steer the agent.'));
    const worker = current.agents.find(w=>w.id===item.key);
    if (worker && current.tasks.length) {
      const select = node('select');
      select.setAttribute('aria-label','Assign to task');
      for (const task of [{id:'',title:'Unassigned'},...current.tasks]) {
        const option = node('option','',task.title);
        option.value = task.id;
        option.selected = task.id === worker.task;
        select.append(option);
      }
      select.onchange = ()=>send('assign',{agent:worker.id,task:select.value});
      detail.append(select);
    }
    if (!item.displayOnly) detail.append(button('Open output','Show recorded result in Pioneer',
      ()=>send('openOutput',{key:item.key}),'secondary open-output'));
    if (!current.managed || item.displayOnly) return;
    const commands = node('div','toolbar');
    function action(label,method) {
      const control = button(label,label,()=>request(method,{key:item.key}),'secondary');
      control.disabled = !!pending;
      commands.append(control);
    }
    if (item.single || item.inspectId) {
      commands.append(button('Open chat','Read this subagent’s messages',()=>{
        toggle(false);
        openChat(item);
      },'primary open-child-chat'));
    }
    action('Transcript','status');
    if (item.active) {
      action('Steer','steer');
      if (item.single || item.childId) action('Stop','stop');
    }
    detail.append(commands);
  }

  function agentCard(item) {
    const leaf = button('',`${item.title} · ${item.model || item.id}`,()=>{
      selected = selected===item.key ? undefined : item.key;
      draw();
      if (selected) detail.scrollIntoView?.({block:'nearest'});
    },'fleet-node');
    leaf.setAttribute('aria-pressed',String(selected===item.key));
    leaf.dataset.bucket = category(item);
    leaf.dataset.state = item.status;
    const top = node('div','fleet-node-head');
    const state = item.attention && item.active ? 'Needs attention' : item.status;
    top.append(node('span','fleet-state',state));
    if (item.started && (item.active || item.ended)) {
      const elapsed = node('time','',timeText((item.ended || Date.now())-item.started));
      if (item.active) elapsed.dataset.start=String(item.started);
      top.append(elapsed);
    }
    leaf.append(top,node('strong','fleet-name',item.title),
      node('span','meta fleet-model',item.model || 'Model not reported'));
    const action = item.active ? item.tool || item.progress : item.progress;
    if (action) leaf.append(node('code','fleet-action',action));
    return leaf;
  }

  function draw() {
    if (!current || panel.hidden) return;
    add.disabled = !!pending || !current.managed;
    const previouslyFocused = document.activeElement?.closest?.('.fleet-node');
    graph.replaceChildren();
    counters.replaceChildren();
    const categories = ['All','Attention','Running','Queued','Finished'];
    const buckets = new Map(categories.map(name=>[name,0]));
    const matches = (item,name)=>name==='All' || category(item)===name ||
      (name==='Running' && item.status==='running');
    for (const name of categories) buckets.set(name,nodes.filter(item=>matches(item,name)).length);
    for (const [label,total] of buckets) {
      const help = label==='Attention' ? 'Failures, paused agents and running agents waiting for input' : label;
      const choice = button('',help,()=>{
        filter=label;
        draw();
      },'fleet-counter');
      choice.append(node('strong','',total),node('span','',label));
      choice.setAttribute('aria-pressed',String(label===filter));
      choice.dataset.bucket=label;
      counters.append(choice);
    }
    const root = node('div','fleet-root');
    const status = current.busy ? 'Running' : 'Idle';
    const waiting = current.waiting || current.questionCount;
    const owner = current.managed ? status : 'History';
    root.append(node('span','caption','Parent session'),node('strong','',current.title),
      node('span','meta',[current.model,waiting ? 'Waiting for input' : owner].filter(Boolean).join(' · ')));
    graph.append(root);
    if (!current.managed) graph.append(node('p','muted','Resume or connect to manage this fleet.'));
    if (!nodes.length) {
      graph.append(node('p','muted','No retained agents. New swarm starts independent reviews.'));
      return;
    }
    const groups = new Map();
    const query=(search.value || '').toLowerCase().trim();
    const ranked = nodes.slice().sort((a,b)=>categories.indexOf(category(a))-categories.indexOf(category(b)));
    for (const item of ranked) {
      if (!matches(item,filter)) continue;
      const assigned = current.agents.find(w=>w.id===item.key)?.task ?? item.task;
      const group = taskPath(assigned);
      const title = group || (item.active ? 'Unassigned' : 'Recent runs');
      if (query && ![item.title,item.agent,item.model,title,item.tool,item.id,item.status,item.progress]
        .some(value=>value?.toLowerCase().includes(query))) continue;
      const key = group ? `task:${assigned}` : title;
      if (!groups.has(key)) groups.set(key,{title,items:[]});
      groups.get(key).items.push(item);
    }
    if (!groups.size) graph.append(node('p','muted','No agents match this filter.'));
    for (const group of groups.values()) {
      const branch = node('section','fleet-branch');
      const heading = node('div','fleet-label');
      const active = group.items.filter(item=>item.status==='running').length;
      heading.append(node('strong','',group.title),node('span','meta',`${active}/${group.items.length} running`));
      branch.append(heading);
      const leaves = node('div','fleet-children');
      for (const item of group.items) {
        const card = agentCard(item);
        leaves.append(card);
        if (item.key===selected) {
          leaves.append(detail);
          drawDetail();
        }
      }
      branch.append(leaves);
      graph.append(branch);
    }
    if (previouslyFocused) graph.querySelector('.fleet-node[aria-pressed="true"]')?.focus({preventScroll:true});
  }

  function update(session,runs,task) {
    if (current?.id !== session?.id) {
      toggle(false);
      selected=undefined;pending=undefined;last=undefined;
      filter='All';
      search.value='';
      receipt.textContent = '';
      plan.replaceChildren();
    }
    current = session;
    team.update(session,runs);
    focus = task;
    if (!current) return;
    const key = JSON.stringify([runs,current.agents,current.tasks,current.title,current.managed,current.model,current.busy,current.waiting,current.questionCount]);
    if (last===key) return;
    last = key;
    nodes = [...runs];
    for (const agent of current.agents) {
      if (nodes.some(n=>n.key===agent.id)) continue;
      nodes.push({key:agent.id,title:agent.title,tool:agent.tool,model:agent.model,
        id:agent.runId,status:'running',active:true,displayOnly:true});
    }
    if (!current.managed) plan.replaceChildren();
    draw();
  }
  return {toggle,reply,update,reconnect,teamReply:team.reply};
};
Object.assign(window,{piFleet:createFleetComponent});
