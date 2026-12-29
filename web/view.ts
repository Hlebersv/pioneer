'use strict';
function createGraphComponent(embedded?:{
  root:ShadowRoot;
  request:(message:ViewFrame)=>Promise<unknown>;
  visible:()=>boolean;
}){
  const root=embedded?.root || document;
  const $=((id:string)=>root.getElementById(id)) as DeskLookup;
  const mode=embedded?'editor':document.body.dataset.mode;
  const lifetime=embedded ? new AbortController() : undefined;
  const shared=!!embedded || mode==='workspace';
  let live:LivePreview;
  let queued:ViewFrame[]=[];
  let resync=false;
  const inputs=new Map();
  let seq=0,api:ReturnType<typeof acquireVsCodeApi>,token:string;
  const web=['browser','monitor','review'].includes(mode);
  const storageKey=`pioneer:${document.body.dataset.instance}`;
  function remember(value) {
    token=value;
    try {
      if(value) sessionStorage.setItem(storageKey,value);
      else sessionStorage.removeItem(storageKey);
    } catch { /* Storage is optional; the in-memory ticket still works. */ }
  }
  function lock(message='') {
    remember('');
    document.body.classList.add('locked');
    $('access').hidden=false;
    $('logout').hidden=true;
    $('login-error').textContent=message;
    for(const modal of document.querySelectorAll<HTMLDialogElement>('dialog[open]')) modal.close();
    $('key').value='';
    $('key').focus();
  }
  function authRequest(path,secret) {
    return fetch(path,{method:'POST',headers:{Authorization:`Bearer ${secret}`,'Content-Type':'application/json'},
      credentials:'omit',redirect:'error',signal:AbortSignal.timeout(10000),body:'{}'});
  }
  async function login(secret) {
    if(!secret || $('connect').disabled) return;
    $('connect').disabled=true;
    $('key').value='';
    try {
      const response=await authRequest('/login',secret);
      if(!response.ok) return lock('Invalid key. Use the key from the current Pi terminal.');
      const {ticket}=await response.json();
      if(!ticket) return lock('No session received.');
      remember(ticket);
      await refresh();
    } catch {lock('Cannot reach Pioneer. Check your SSH tunnel.');}
    finally {$('connect').disabled=false;}
  }
  if (!embedded && (mode==='editor' || mode==='monitor-editor' || mode==='workspace')) {
    api=mode==='workspace'?{postMessage:message=>window.parent.postMessage({board:message},location.origin)}:globalThis.acquireVsCodeApi();
    window.addEventListener('message',({data,origin,source})=>{
      if(mode==='workspace' && (origin!==location.origin || source!==window.parent)) return;
      if(mode==='workspace' && data?.fleetEvent){onSessionEvent(data.fleetEvent);return;}
      const call=inputs.get(data.seq);
      if (!call) return;
      inputs.delete(data.seq);
      clearTimeout(call.timer);
      if (data.error) call.reject(new Error(data.error)); else call.resolve(data.data);
    });
  }
  const monitor=mode==='monitor' || mode==='monitor-editor';
  let session='',sessionStamp='';
  if (mode==='review' || monitor) {
    $('stop').hidden=true;
    $('draft').closest<HTMLElement>('.compose-row').hidden=true;
    $('compose').querySelector('label').hidden=true;
  }
  if (monitor) {
    $('monitor').hidden=false;
    $('sessions').onchange=()=>{
      session=$('sessions').value;
      selected='main';
      inspection++;
      library.reset();lab.reset();
      void refresh();
    };
  }
  async function ask(action,params={}) {
    const message:{action:string;session?:string}={action,...params};
    if(embedded){
      if(lifetime.signal.aborted || !embedded.visible())throw new Error('Fleet is not visible.');
      const result=await embedded.request(message);
      if(lifetime.signal.aborted)throw new Error('Session changed.');
      return result;
    }
    if(monitor) message.session=session;
    if (mode==='demo') return window.demoRequest(message);
    if (api) return new Promise((resolve,reject)=>{
      const id=++seq;
      const timer=setTimeout(()=>{inputs.delete(id);reject(new Error('No response. Check Pi before retrying.'));},50000);
      inputs.set(id,{resolve,reject,timer});
      api.postMessage({...message,seq:id});
    });
    if (!token) throw new Error('Sign in to Pioneer.');
    const currentToken=token;
    const response=await fetch('/graph',{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},
      body:JSON.stringify(message),signal:AbortSignal.timeout(50000),credentials:'omit',redirect:'error'});
    if(currentToken!==token) throw new Error('Session changed.');
    if(response.status===401) {
      lock('Session expired. Enter the key from your Pi terminal.');
      throw new Error('Sign in again.');
    }
    const result=await response.json();
    if (!response.ok) throw new Error(result.error || 'Request unavailable for this view.');
    return result.data;
  }
  const el=<K extends keyof HTMLElementTagNameMap>(tag:K,cls?:string,text?:string|number)=>{
    const node=document.createElement(tag);
    if (cls) node.className=cls;
    if (text!==undefined) node.textContent=String(text);
    return node;
  };
  const amount=new Intl.NumberFormat('en',{notation:'compact',maximumFractionDigits:1});
  const num=n=>Number.isFinite(n)?amount.format(n):'—';
  const time=ms=>{
    const s=Math.floor(Math.max(0,ms)/1000);
    return s>=3600?`${Math.floor(s/3600)}h ${Math.floor(s/60)%60}m`:`${Math.floor(s/60)}m ${s%60}s`;
  };
  const elapsed=n=>n.started && (n.ended || n.active)?time((n.ended || Date.now())-n.started):'—';
  const needs=n=>n.attention || n.waiting || ['failed','paused','partial','rejected','unknown'].includes(n.status);
  function status(n) {
    if (n.stopRequested && n.active) return 'Stopping';
    return n.attention && n.active?'Needs input':n.status;
  }
  function tone(n) {
    if (['failed','rejected'].includes(n.status)) return 'bad';
    if (needs(n)) return 'warn';
    if (n.status==='running') return 'live';
    if (['complete','completed','success'].includes(n.status)) return 'success';
    if (n.key==='main') return 'primary';
    return n.active?'pending':'done';
  }
  type NodeInfo=AgentCard & {workflowStepKey?:string; agentId?:string; source?:string; waiting?:boolean;
writing?:string;reasoning?:string;liveTools?:{name:string;output?:string}[]};
  let state:{id:string; title:string; main:NodeInfo; nodes:NodeInfo[]; connected:boolean; bridge?:boolean;
    chatOnly?:boolean; canStop?:boolean; boardRevision?:number; review?:Review & {agentId?:string};
    questions?:Questionnaire[]; queue?:QueueSnapshot; feed?:{key:string;kind:string;body:string;at:number}[]};
  let selected='main',saving=false,offline=true,reading=false,challenge:string,revision='',inspection=0,lastRead=0;
  const cards=new Map();
  const surface=window.piCanvas($);
  function cube() {
    const icon=el('span','cube');
    icon.setAttribute('aria-hidden','true');
    return icon;
  }
  function card(n) {
    let button=cards.get(n.key);
    if (!button) {
      button=el('button','agent');
      button.dataset.key=n.key;
      button.onclick=()=>{
        selected=n.key;
        surface.reveal(button);
        updateSelection();
        if (matchMedia('(max-width: 760px)').matches) root.querySelector('aside').scrollIntoView({block:'start'});
      };
      cards.set(n.key,button);
    }
    const stamp=JSON.stringify(n);
    button.classList.toggle('reviewing',!!state.review && (n.agentId ? n.agentId===state.review.agentId : n.key==='main' && !state.review.agentId));
    if (button.stamp===stamp) return button;
    button.stamp=stamp;
    button.dataset.tone=tone(n);
    button.dataset.parent=n.parent===undefined && n.key!=='main'?'main':n.parent || '';
    const top=el('span','top');
    const title=el('strong','clip',n.title);
    title.title=n.title;
    top.append(cube(),title,el('span','badge',status(n)));
    const model=el('span','model clip',n.model || 'Model not reported');
    model.title=n.model || '';
    const info=el('span','row');
    const activity=el('span','clip',n.assignment || n.progress || (n.key==='main'?'Coordinator':'No update yet'));
    activity.title=activity.textContent;
    info.append(activity,el('span','clock',elapsed(n)));
    const budget=el('span','row budget');
    const quota=n.remaining==null ? `${num(n.tokens)} tokens` : `7d left: ${n.remaining}%`;
    const tools=n.toolLimit ? `${num(n.toolCount)} / ${num(n.toolLimit)} tools` : quota;
    budget.append(el('span','',`Ctx ${num(n.used)} / ${num(n.limit)}`),el('span','',tools));
    const meter=el('progress');
    meter.max=n.limit || 1;
    meter.value=n.used || 0;
    meter.setAttribute('aria-label','Context usage');
    const header=el('span','node-head');
    header.append(top,model);
    const ports=el('span','row ports');
    const left=el('span','clip',n.tool || n.thinking || 'No current tool');
    left.title=left.textContent;
    const count=n.artifacts?.filter(f=>f.type!=='Command').length || 0;
    const files=count===1?'1 artifact':`${count} artifacts`;
    ports.append(left,el('span','',count ? files : `${num(n.turns)} turns`));
    button.replaceChildren(header,ports,info,budget,meter);
    return button;
  }
  let topology='',feedStamp='';
  function drawTree(main,nodes) {
    const top=card(main);
    if(!top.parentElement) $('root').append(top);
    for(const n of nodes) card(n).querySelector('.clock').textContent=elapsed(n);
    const stamp=JSON.stringify(nodes.map(n=>[n.key,n.parent]));
    if(stamp===topology) return;
    const reset=!topology;
    topology=stamp;
    const groups=new Map(),placed=new Set();
    for(const n of nodes) {
      const parent=n.parent===undefined?'main':n.parent;
      if(!groups.has(parent)) groups.set(parent,[]);
      groups.get(parent).push(n);
    }
    function branch(n) {
      if(placed.has(n.key)) return null;
      placed.add(n.key);
      const box=el('div','branch');
      box.dataset.key=n.key;
      box.append(cards.get(n.key));
      const children=groups.get(n.key) || [];
      if (children.length) {
        const nest=el('div','children');
        for(const child of children) {const item=branch(child);if(item) nest.append(item);}
        box.append(nest);
      }
      return box;
    }
    const grid=$('agents');
    grid.replaceChildren();
    for(const n of groups.get('main') || []) {const item=branch(n);if(item) grid.append(item);}
    for(const n of nodes) if(!placed.has(n.key)) {
      const orphan=el('div','unknown');
      orphan.append(el('small','','Parent not reported'),branch(n));
      grid.append(orphan);
    }
    surface.layout(reset);
  }

  function markdown(text:string) {
    const body=el('div','thought-md');
    window.piMarkdown(body,text,'external');
    return body;
  }

  // Tool activity is observable even when Pi records no public summary.
  // Never interpret tool arguments, stdout or progress logs as agent prose.
  const toolLabels = new Map([
    ['read','File reads'],['grep','Searches'],['ls','Directory listings'],['find','File searches'],
    ['write','Writes'],['edit','Edits'],['bash','Shell commands'],['codemode','Code calls'],
    ['contact_supervisor','Supervisor requests'],['subagent','Delegations']
  ]);
  function activity(n) {
    const calls=(n.artifacts || []).filter(file=>file.type==='Command');
    const counts=new Map<string,number>();
    let running=0, failed=0;
    for(const call of calls){
      const label=toolLabels.get(call.tool) || 'Other calls';
      counts.set(label,(counts.get(label) || 0)+1);
      if(call.status==='running')running++;
      if(call.status==='failed')failed++;
    }
    const parts=[...counts].map(([label,count])=>`${label}: ${count}`);
    if(n.active && running)parts.push(`${running} in progress`);
    if(failed)parts.push(`${failed} failed`);
    if(!calls.length && n.toolCount)parts.push(`Tool calls: ${n.toolCount}`);
    if(!parts.length && n.active && n.tool)parts.push(`Using ${n.tool}`);
    return parts.join(' · ');
  }
  function displayUpdate(item) {
    if(item.key==='main' || item.kind!=='Message')return item;
    const match=/^DESK_(POST|QUESTION|REPLY)(?:\s*\[[\w-]+\])?\s*:\s*([\s\S]+)/i.exec(item.body);
    if(!match)return item;
    const labels={POST:'Update',QUESTION:'Question',REPLY:'Reply'};
    return {...item,kind:labels[match[1].toUpperCase()],body:match[2]};
  }
  // Draft text has its own DOM node. Appending tokens must not rebuild
  // the graph, parse incomplete Markdown, or replace a focused tool card.
  function showLive() {
    const area=$('stream-preview');
    const main=selected==='main';
    const blocks:string[][]=[];
    if(main && live && state && live.id===state.id){
      if(live.summary && live.thinking)blocks.push(['Thinking',live.summary]);
      if(live.text)blocks.push(['Writing…',live.text]);
      for(const row of live.research || [])blocks.push([row.label,row.text]);
      for(const tool of live.tools)blocks.push([
        `${tool.preparing?'Preparing':'Running'} · ${tool.name}`,
        [tool.input,tool.output].filter(Boolean).join('\n')
      ]);
    }
    for(const child of state?.nodes || []){
      if(!child.active || (!main && child.key!==selected))continue;
      if(child.writing)blocks.push([`${child.title} · Writing…`,child.writing]);
      if(child.reasoning)blocks.push([`${child.title} · Thinking`,child.reasoning]);
      if(child.liveTools?.length){
        for(const tool of child.liveTools)blocks.push([
          `${child.title} · Running · ${tool.name}`,tool.output || ''
        ]);
      }else if(child.tool)blocks.push([`${child.title} · Running`,child.tool]);
    }
    if($('thoughts').hidden || !blocks.length){
      if(!area.hidden){area.hidden=true;area.replaceChildren();}
      return;
    }
    area.hidden=false;
    for(const [index,[label,text]] of blocks.entries()){
      let row=area.children[index];
      if(!row){
        row=el('div','live-item');
        row.append(el('strong','overline'),el('div','live-text'));
        area.append(row);
      }
      if(row.firstElementChild.textContent!==label)row.firstElementChild.textContent=label;
      if(row.lastElementChild.textContent!==text)row.lastElementChild.textContent=text;
    }
    while(area.childElementCount>blocks.length)area.lastElementChild.remove();
  }

  function liveFeed(items,empty:string) {
    const stamp=JSON.stringify([items,empty]);
    if(stamp===feedStamp) return;
    const list=$('feed');
    if($('thoughts').hidden) return;
    feedStamp=stamp;
    const entries=items.map((item,index)=>{
      const previous=list.children[index] as DeskElement;
      const key=JSON.stringify(item);
      if(previous?.stamp===key) return previous;
      const row=el('article') as DeskElement;
      row.stamp=key;
      const name=el('button','sender',item.title);
      name.onclick=()=>cards.get(item.key)?.click();
      const when=item.at ? new Date(item.at).toLocaleTimeString('en-GB') : '';
      row.append(name,el('small','',when),markdown(item.body));
      if(item.kind!=='Message') row.prepend(el('small','kind',item.kind));
      return row;
    });
    if(!entries.length && empty) entries.push(el('small','feed-empty',empty));
    for (const [index,row] of entries.entries()) {
      const current=list.children[index];
      if(!current) list.append(row);
      else if(current!==row) current.replaceWith(row);
    }
    while(list.childElementCount>entries.length) list.lastElementChild.remove();
  }

  const lab=window.piExperiments({$,ask});
  const library=window.piLibrary({$,el,ask,lab});
  const showPending=(mode==='workspace' || mode==='editor') ? window.piPending(root,lifetime?.signal) : undefined;

  const prompts=window.piQuestions({
    node:el,
    button(label,title,handler,cls){
      const b=el('button',cls,label);
      b.title=title;
      b.onclick=handler;
      return b;
    },
    async send(type,message){
      const {id,nonce}=message;
      try {
        if (offline || state.id!==id) throw new Error('Reconnect to this session first.');
        const result=await ask(type==='answer'?'answer':'review',message);
        prompts.result({id,nonce});
        $('notice').textContent=result.notice;
        void refresh();
      } catch(e) {prompts.result({id,nonce,error:e.message});}
    }
  },root);

  const panes={thoughts:'thoughts',runs:'runs',artifacts:'artifacts'};
  // Each pane is a single chronological list. Follow only if the reader
  // was at the tail before the change, never while inspecting an older row.
  function timeline() {
    return $(Object.keys(panes).find(id=>!$(id).hidden) || 'thoughts');
  }
  function keepPosition(force=false) {
    const pane=timeline();
    const top=pane.scrollTop;
    if(force || pane.scrollHeight-pane.clientHeight-top<32) return ()=>{pane.scrollTop=pane.scrollHeight;};
    const edge=pane.getBoundingClientRect().top;
    const anchor=[...pane.querySelectorAll('article,details')].find(row=>row.getBoundingClientRect().bottom>edge);
    const before=anchor?.getBoundingClientRect().top;
    return ()=>{
      pane.scrollTop=anchor?.isConnected ? pane.scrollTop+anchor.getBoundingClientRect().top-before : top;
    };
  }
  function showPane(name) {
    $('side').dataset.pane=name;
    for(const [tab,id] of Object.entries(panes)) {
      $(id).hidden=tab!==name;
      $(`tab-${tab}`).setAttribute('aria-pressed',String(tab===name));
    }
  }
  for(const name of Object.keys(panes)) $(
    `tab-${name}`).onclick=()=>{showPane(name);if(state)updateSelection();keepPosition(true)();};
  function showThoughts(n) {
    const main=n.key==='main';
    const items=(state.feed || []).filter(entry=>main || entry.key===n.key)
      .sort((a,b)=>(a.at || Number.MAX_SAFE_INTEGER)-(b.at || Number.MAX_SAFE_INTEGER));
    const output=n.outputPreview?.kind==='Recent output'?undefined:n.outputPreview;
    const repeated=output && items.some(entry=>entry.kind==='Message' && entry.key===n.key &&
      entry.body.startsWith(output.text));
    const details=main?'':activity(n);
    const progress=main || !details?n.progress:'';
    const preview=$('result-preview');
    const stamp=JSON.stringify([n.key,output,repeated,progress,details]);
    if(preview.stamp!==stamp){
      preview.stamp=stamp;
      preview.replaceChildren();
      if(details)preview.append(el('div','overline','Activity'),el('div','agent-activity',details));
      if(output && !repeated){
        const update=displayUpdate({key:n.key,kind:'Message',body:output.text});
        preview.append(el('div','overline',update.kind==='Message'?output.kind:update.kind),markdown(update.body));
      }else if(!output && progress && !items.some(entry=>entry.body===progress)){
        preview.append(el('div','overline','Latest update'),markdown(progress));
      }
    }
    const fallback=n.active?'Waiting for a public update…':'No public message recorded.';
    const empty=output || progress || n.writing || n.liveTools?.length || n.tool || main?'':fallback;
    liveFeed(items.map(displayUpdate),empty);
    showLive();
  }

  function describe(n) {
    $('agent-name').title=n.title;
    $('agent-name').textContent=n.title;
    $('agent-state').textContent=status(n);
    $('agent-state').dataset.tone=tone(n);
    $('agent-meta').textContent=[n.model,Number.isFinite(n.tokens)?`${num(n.tokens)} tokens`:'',n.source==='main'?'All agents':''].filter(Boolean).join(' · ') || 'Agent details';
    const panel=$('inspector');
    const stamp=JSON.stringify([n.key,n.model,n.thinking,n.tool,n.turns,n.toolCount,n.toolLimit,n.tokens,
      n.used,n.limit,n.remaining,n.tokenBudget,n.tokenSpend,n.timeout,n.assignment,n.progress]);
    if(panel.stamp===stamp){
      const clock=panel.querySelector('.agent-duration');
      if(clock)clock.textContent=elapsed(n);
      return;
    }
    const detail=el('dl');
    const add=(name,value)=>detail.append(el('dt','',name),el('dd','',value || '—'));
    add('Model',n.model);add('Thinking',n.thinking);
    if(n.source!=='main'){
      add('Duration',elapsed(n));
      detail.lastElementChild.className='agent-duration';
    }
    add('Current tool',n.tool);
    if(n.source!=='main') {
      add('Turns',num(n.turns));add('Tool calls',`${num(n.toolCount)} / ${num(n.toolLimit)}`);
      add('Tokens',num(n.tokens));
    }
    add('Context',`${num(n.used)} / ${num(n.limit)}`);
    if(n.remaining!=null) add('7d remaining',`${n.remaining}%`);
    if(n.tokenBudget) add('Run tokens',`${num(n.tokenSpend)} / ${num(n.tokenBudget)}`);
    if(n.timeout) add('Run timeout',time(n.timeout));
    if(n.source==='bg') add('Controls','Observe only');
    const fields:HTMLElement[]=[detail];
    if(n.assignment) fields.push(el('div','overline','Assignment'),markdown(n.assignment));
    if(n.progress) fields.push(el('div','overline','Latest update'),markdown(n.progress));
    fields.push(el('small','','— = not reported by Pi'));
    panel.stamp=stamp;
    panel.replaceChildren(...fields);
  }
  $('log').ontoggle=()=>{if(state && ($('log') as HTMLDetailsElement).open)updateSelection();};
  async function inspect(n,force) {
    const log=$('transcript');
    const stamp=JSON.stringify([n.key,n.started,n.active,state.connected]);
    const changed=revision!==stamp;
    if (changed) {
      revision=stamp;inspection++;lastRead=0;
      $('log').hidden=n.source!=='async' || !state.connected;
      log.textContent='Loading…';
    }
    if (!($('log') as HTMLDetailsElement).open || $('log').hidden || offline || (!changed && (!force || !n.active || Date.now()-lastRead<4500))) return;
    const request=++inspection;
    lastRead=Infinity;
    try {
      const result=await ask('inspect',{key:n.key,started:n.started});
      if (request!==inspection) return;
      const follow=changed || log.scrollTop+log.clientHeight>=log.scrollHeight-20;
      if(log.textContent!==result.text) log.textContent=result.text;
      if(follow) log.scrollTop=log.scrollHeight;
    } catch (e) { if(request===inspection) log.textContent=e.message; }
    finally {if(request===inspection) lastRead=Date.now();}
  }
  function updateSelection() {
    const item=state.nodes.find(n=>n.key===selected) ||
      state.nodes.find(n=>n.workflowStepKey===selected) || state.main;
    const changed=$('log').dataset.agent!==item.key;
    if(changed){
      ($('log') as HTMLDetailsElement).open=false;
      $('log').dataset.agent=item.key;
      feedStamp='';
    }
    selected=item.key;
    for (const [key,button] of cards) button.setAttribute('aria-pressed',String(key===selected));
    describe(item);
    showThoughts(item);
    library.focus(item.key);
    if(!$('runs').hidden)void inspect(item,true);
    if(changed)keepPosition(true)();
  }
  function buttons() {
    $('stop').disabled=saving || offline || !state?.canStop;
    const command=/^[!/]/.test($('draft').value.trimStart());
    const hint=$('command-hint');
    hint.hidden=!command;
    hint.textContent=command?'Fleet only sends messages to Main. Use Chat for supported commands or the Pi terminal for terminal-only actions.':'';
    $('send').disabled=command || saving || offline || !state?.connected || state.main.waiting || !$('draft').value.trim();
    $('draft').disabled=offline || !state?.connected;
  }
  function render(next) {
    if(web) {
      if(!token) return;
      $('access').hidden=true;
      $('logout').hidden=false;
      document.body.classList.remove('locked');
    }
    const restore=keepPosition(!state || next.id!==state.id);
    offline=false;
    if(monitor) {
      const menu=$('sessions');
      const stamp=JSON.stringify(next.sessions);
      if(stamp!==sessionStamp) {
        const choices=next.sessions.map(item=>{
          const option=el('option','',`${item.running} running · ${item.title}`);
          option.value=item.id;
          return option;
        });
        if(!next.id) choices.unshift(el('option','','Select a session'));
        menu.replaceChildren(...choices);
        sessionStamp=stamp;
      }
      session=next.id || session;
      menu.value=next.id;
      menu.disabled=!next.sessions.length;
      $('seen').textContent=`${next.sessions.length} sessions · ${new Date().toLocaleTimeString('en-GB')}`;
      $('empty').textContent=next.empty;
      $('root').hidden=!next.id;
      $('notice').textContent='';
      if(state?.id!==next.id) {
        selected='main';topology='';revision='';feedStamp='';
      }
    }
    state=next;
    const {nodes,main,connected}=state;
    if(state.chatOnly) $('stop').hidden=true;
    $('session').textContent=state.title;
    const label=connected?'Live':'Read only';
    $('connection').textContent=mode==='demo'?'Demo':label;
    $('connection').className=connected?'online':'';
    const count=fn=>nodes.filter(fn).length;
    const summary=[['Agents',nodes.length],['Running',count(n=>n.status==='running')],['Needs attention',count(needs)],['Queued',count(n=>n.active && n.status!=='running')]];
    $('summary').replaceChildren(...summary.map(([label,value])=>{
      const metric=el('span','',`${label} `);metric.append(el('b','',value));return metric;
    }));
    const keep=new Set([main.key,...nodes.map(n=>n.key)]);
    const colors=JSON.stringify(nodes.map(n=>tone(n)));
    if(colors!==$('map').dataset.tones) {
      $('map').dataset.tones=colors;
      surface.layout();
    }
    for (const [key,button] of cards) if (!keep.has(key)) {button.remove();cards.delete(key);}
    drawTree(main,nodes);
    lab.update(state);
    library.update(state);
    prompts.update({id:state.id,title:state.title,bridge:state.bridge??connected,managed:connected},state.questions || [],state.review);
    showPending?.(state.id,state.queue,state.review,item=>ask('reviewShown',item));
    $('empty').hidden=!!nodes.length;
    updateSelection();buttons();
    restore();
  }
  function onSessionEvent(event:ViewFrame) {
    if(!shared || lifetime?.signal.aborted || !event)return;
    if(event.artifacts && state && event.id===state.id){
      selected='main';
      $('tab-artifacts').click();
      return;
    }
    if(event.reveal && state && event.id===state.id){keepPosition(true)();return;}
    if(event.preview){
      if(state && event.id!==state.id)return;
      live=event.preview as LivePreview;
      if(state && !$('thoughts').hidden){
        const pane=$('thoughts');
        const follow=pane.scrollHeight-pane.clientHeight-pane.scrollTop<32;
        showLive();
        if(follow)pane.scrollTop=pane.scrollHeight;
      }
      return;
    }
    if(event.boardReset){
      live=undefined;
      showLive();
      if(reading)resync=true;
      else void refresh();
      return;
    }
    if(!event.boardPatch)return;
    if(reading){
      if(queued.length<32)queued.push(event);else resync=true;
      return;
    }
    if(!state || event.id!==state.id || typeof event.revision!=='number' || event.revision<=state.boardRevision)return;
    if(event.base!==state.boardRevision){void refresh();return;}
    render({...state,...event.patch as object,boardRevision:event.revision});
  }

  async function refresh() {
    if (reading || (web && !token) || lifetime?.signal.aborted || (embedded && !embedded.visible())) return;
    reading=true;
    const requested=session;
    try {
      const snapshot=await ask('state',shared?{watch:true}:{});
      if(session===requested) render(snapshot);
    }
    catch(e){
      offline=true;
      if(web && $('access').hidden===false && token) lock('Cannot load the dashboard. Check your tunnel and retry.');
      $('connection').textContent='Offline';$('connection').className='';$('notice').textContent=e.message;buttons();
    }
    finally {
      reading=false;
      const buffered=queued;queued=[];
      if(resync || (monitor && requested && requested!==session)){
        resync=false;
        void refresh();
      }else for(const event of buffered)onSessionEvent(event);
    }
  }
  async function action(name:string,params?:Record<string,unknown>) {
    if (saving || offline) return;
    saving=true;buttons();
    $('notice').textContent='';
    try {
      const result=await ask(name,params);
      if (name==='prepare') {
        $('description').textContent=result.description;
        challenge=result.code;
        $('confirm').closest('dialog').showModal();
      } else {
        if (name==='message' && $('draft').value===params.text) $('draft').value='';
        $('notice').textContent=result.notice;
        void refresh();
      }
    } catch(e) {$('notice').textContent=e.message;}
    finally {saving=false;buttons();}
  }
  $('stop').onclick=()=>action('prepare');
  $('cancel').onclick=()=>$('confirm').closest('dialog').close();
  $('confirm').onclick=()=>{$('confirm').closest('dialog').close();void action('stop',{code:challenge});};
  $('send').onclick=()=>action('message',{text:$('draft').value});
  $('draft').oninput=buttons;
  $('draft').onkeydown=e=>{if ((e.metaKey || e.ctrlKey) && e.key==='Enter') $('send').click();};
  if(web) {
    const initial=location.hash.slice(1);
    history.replaceState(null,'','/');
    $('access-scope').textContent=monitor?'Read-only monitor · Paste the key printed by observe.js.':'Paste the key displayed in your Pi terminal.';
    $('login').onsubmit=event=>{
      event.preventDefault();
      void login($('key').value.trim());
    };
    $('logout').onclick=async()=>{
      const currentToken=token;
      lock();
      try {await authRequest('/logout',currentToken);}
      catch { /* Local credentials have already been cleared. */ }
      finally {location.reload();}
    };
    if (!initial) {
      try {token=sessionStorage.getItem(storageKey);} catch { /* private browsing */ }
    }
    if(token) void refresh();
    else {
      lock();
      if(initial) void login(initial);
    }
  } else void refresh();
  const visibleRefresh=()=>{if(!document.hidden) void refresh();};
  // Standalone monitor pages have no workspace stream.
  const timer=shared?undefined:setInterval(visibleRefresh,1000);
  document.addEventListener('visibilitychange',visibleRefresh,{signal:lifetime?.signal});
  return {
    refresh:visibleRefresh,
    sessionEvent:onSessionEvent,
    dispose(){
      lifetime?.abort();
      clearInterval(timer);
      surface.dispose();
      library.reset();
      lab.reset();
    }
  };
}
Object.assign(window,{piGraph:createGraphComponent});
if(document.body.dataset.mode)createGraphComponent();
