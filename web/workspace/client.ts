'use strict';
(() => {
  const $=((id:string)=>document.getElementById(id)) as DeskLookup;
  const key=`desk.workspace.${document.body.dataset.instance}`;
  let board=$('board');
  let wantArtifacts=location.hash==='#artifacts';
  function artifacts(){
    if(!selected)return;
    const loaded=board.hasAttribute('src');
    wantArtifacts=true;
    modeSwitch('fleet');
    if(loaded){
      toFleet({id:selected,artifacts:true});
      if(latest?.id===selected)wantArtifacts=false;
    }
  }
  window.addEventListener('hashchange',()=>{if(location.hash==='#artifacts')artifacts();});
  const dialogs=new Map();
  const layouts = ['chat','fleet'] as const;
  let ticket:string,channel:string,receive:(frame:ViewFrame)=>void,selected:string;
  let retry:number,toastTimer:number,connection:AbortController,liveDialog:string;
  function remember(value){
    ticket=value;
    try {if(value) sessionStorage.setItem(key,value);else sessionStorage.removeItem(key);}
    catch { /* Storage is optional. */ }
  }
  function notify(text){
    $('toast').textContent=text;
    $('toast').hidden=false;
    clearTimeout(toastTimer);
    toastTimer=setTimeout(()=>{$('toast').hidden=true;},6500);
  }
  function request(url:string,body:ViewFrame,secret=ticket,signal?:AbortSignal){
    return fetch(url,{method:'POST',headers:{Authorization:`Bearer ${secret}`,'Content-Type':'application/json'},
      body:JSON.stringify(body),credentials:'omit',cache:'no-store',redirect:'error',signal});
  }
  async function invoke(action:string,message:ViewFrame,session?:string){
    if(!channel) throw new Error('Not connected. Check Pi before retrying.');
    const active=channel;
    const response=await request('/workspace',{channel,action,message,session});
    if(response.status===401) {lock('Session expired. Enter the key again.');throw new Error('Session expired.');}
    const result=await response.json();
    if(!response.ok || active!==channel) throw new Error(result.error || 'Connection changed.');
    return result.data;
  }
  function modeSwitch(next:typeof layouts[number]){
    if(document.body.dataset.layout===next) return;
    if(next==='fleet' && !selected) {notify('Select a session first.');return;}
    if(next==='fleet'){
      const chat=$('chat');
      if(chat.scrollHeight-chat.scrollTop-chat.clientHeight>50)chat.dataset.reading='true';
      else delete chat.dataset.reading;
    }
    document.body.dataset.layout=next;
    board.hidden=next==='chat';
    if(!board.hidden && !board.hasAttribute('src')) board.src='/board';
    else if(!board.hidden){
      toFleet({id:selected,reveal:true});
      if(latest)sendPreview(latest);
    }else{
      const chat=$('chat');
      if(!chat.dataset.reading)chat.scrollTop=chat.scrollHeight;
    }
    for(const name of layouts) $(`tab-${name}`).setAttribute('aria-pressed',String(name===next));
    document.body.classList.remove('show-sessions','show-widgets');
    window.dispatchEvent(new Event('resize'));
  }
  function send(message){
    if(message.type==='ready' && !channel) return;
    if(message.type==='artifacts')return artifacts();
    if(message.type==='graph') return modeSwitch('fleet');
    if(message.type==='select') document.body.classList.remove('show-sessions');
    void invoke('chat',message).catch(e=>{
      notify(e.message);
      if(message.type==='send') receive({failed:message.id});
      if(message.type==='team' || message.type==='fleet'){
        receive({[`${message.type}Reply`]:true,id:message.id,request:message.request,
          error:'No acknowledgement. Check Pi before retrying.'});
      }
    });
  }
  let latest:LivePreview;
  function toFleet(event:ViewFrame){
    if(event.id!==selected || !board.contentWindow || !board.hasAttribute('src'))return;
    board.contentWindow.postMessage({fleetEvent:event},location.origin);
  }
  function sendPreview(frame:LivePreview){
    latest=frame;
    if(!board.hidden)toFleet({id:frame.id,preview:frame});
  }
  window.piDesk={send,preview:sendPreview,listen:fn=>{receive=fn;}};
  window.addEventListener('message',async event=>{
    if(event.origin!==location.origin || event.source!==board.contentWindow)return;
    if(event.data?.connectArtifacts && event.data.id===selected && !board.hidden){
      send({type:'resume',id:selected});
      return;
    }
    const frame=event.data?.board;
    if(!frame || !Number.isSafeInteger(frame.seq)) return;
    const session=selected;
    const reply:{seq:number;data?:unknown;error?:string}={seq:frame.seq};
    try {reply.data=await invoke('board',frame,session);}
    catch(e){reply.error=e.message;}
    if(session===selected && event.source===board.contentWindow) {
      board.contentWindow.postMessage(reply,location.origin);
      if(frame.action==='state' && !reply.error){
        if(latest?.id===session)sendPreview(latest);
        if(wantArtifacts)toFleet({id:session,artifacts:true});
        wantArtifacts=false;
      }
    }
  });
  const button=(label,fn)=>{
    const node=document.createElement('button');node.textContent=label;node.type='button';node.onclick=fn;return node;
  };
  function promptNext(){
    if(liveDialog || !dialogs.size) return;
    const d=dialogs.values().next().value;
    liveDialog=d.requestId;
    const box=$('modal'),body=$('modal-body'),actions=$('modal-actions');
    $('modal-title').textContent=d.title;
    body.textContent=d.description || '';
    const answer=value=>{
      if(liveDialog!==d.requestId) return;
      for(const btn of box.querySelectorAll('button')) btn.disabled=true;
      void invoke('dialog',{requestId:d.requestId,value}).catch(e=>{
        notify(e.message);
        for(const btn of box.querySelectorAll('button')) btn.disabled=false;
      });
    };
    const cancel=button('Cancel',()=>answer(null));cancel.className='secondary';
    actions.replaceChildren(cancel);
    box.oncancel=e=>{e.preventDefault();answer(null);};
    let focus:HTMLElement=cancel;
    if(d.kind==='confirm') actions.append(button(d.action,()=>answer(true)));
    if(d.kind==='input') {
      const field=document.createElement('textarea');field.rows=4;field.value=d.value || '';field.placeholder=d.placeholder || '';
      body.append(field);focus=field;
      actions.append(button('Submit',()=>answer(field.value)));
    }
    if(d.kind==='pick') {
      const filter=document.createElement('input');filter.type='search';filter.placeholder='Filter options';
      const list=document.createElement('div');list.className='options';
      d.items.forEach((value,i)=>{list.append(button(value,()=>answer(i)));});
      filter.oninput=()=>{for(const option of list.querySelectorAll('button')) option.hidden=!option.textContent.toLowerCase().includes(filter.value.toLowerCase());};
      body.append(filter,list);focus=filter;
    }
    box.showModal();focus.focus();
  }
  function preview({title,text}:{title:string;text?:string},url?:string){
    $('doc-title').textContent=title;
    const body=$('doc-body');body.replaceChildren();
    if(url){
      const link=document.createElement('a');link.href=url;link.textContent=url;link.target='_blank';link.rel='noopener noreferrer';body.append(link);
    } else {
      if(/\.(md|markdown)$/i.test(title) && window.piMarkdown) {
        window.piMarkdown(body,text,target=>send({type:'open',id:selected,target}));
      } else {
        const pre=document.createElement('pre');pre.textContent=text;body.append(pre);
      }
    }
    $('doc-copy').onclick=async()=>{
      try {await navigator.clipboard.writeText(text || url);notify('Copied');}
      catch {notify('Select and copy the displayed text.');}
    };
    if(!$('document').open) $('document').showModal();
  }
  $('doc-close').onclick=()=>$('document').close();
  function dispatch(data){
    if(data.heartbeat) return;
    if(data.boardPatch || data.boardReset)return toFleet(data);
    if(data.connected){
      channel=data.connected;
      $('host').textContent=data.host;
      $('transport').textContent='Live';
      document.body.classList.remove('locked');
      latest=undefined;
      if(board.hasAttribute('src'))toFleet({id:selected,boardReset:true});
      receive({streamReset:true});
      send({type:'ready'});return;
    }
    if(data.dialog){dialogs.set(data.dialog.requestId,data.dialog);promptNext();return;}
    if(data.dismiss){
      dialogs.delete(data.dismiss);
      if(liveDialog===data.dismiss){liveDialog=undefined;$('modal').close();promptNext();}
      return;
    }
    if(data.notice) return notify(data.notice);
    if(data.clipboard){
      const fallback=()=>preview({title:'Last reply',text:data.clipboard});
      if(!navigator.clipboard) return fallback();
      void navigator.clipboard.writeText(data.clipboard).then(()=>notify('Copied')).catch(fallback);
      return;
    }
    if(data.preview) return preview(data.preview);
    if(data.link) return preview({title:'Open external link'},data.link);
    if(data.download){
      const url=URL.createObjectURL(new Blob([data.download.text],{type:'application/octet-stream'}));
      const a=document.createElement('a');a.href=url;a.download=data.download.name;a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);return;
    }
    if(data.openArtifacts && data.id===selected)return artifacts();
    if(data.openBoard) return modeSwitch('fleet');
    if(data.sessions && selected!==data.selected){
      latest=undefined;
      if(selected)wantArtifacts=false;
      selected=data.selected;
      delete $('chat').dataset.reading;
      if(!$('document').hidden && $('document').open) $('document').close();
      if(!selected) modeSwitch('chat');
      // Drop the previous browsing context so its delayed commands cannot
      // target a new session through the same WindowProxy.
      if(board.hasAttribute('src')){
        const next=board.cloneNode(false) as HTMLIFrameElement;
        next.removeAttribute('src');
        board.replaceWith(next);board=next;
      }
      if(!board.hidden) board.src='/board';
    }
    receive(data);
  }
  function resetDialogs(){
    liveDialog=undefined;dialogs.clear();
    if($('modal').open) $('modal').close();
  }
  function lock(message){
    clearTimeout(retry);connection?.abort();channel=undefined;remember('');resetDialogs();
    if($('document').open) $('document').close();
    if($('new-session').open) $('new-session').close();
    board.removeAttribute('src');document.body.classList.add('locked');
    $('auth-error').textContent=message;
  }
  async function subscribe(){
    if(!ticket) return;
    const controller=new AbortController();connection=controller;
    try {
      const res=await request('/events',{},ticket,controller.signal);
      if(res.status===401 || res.status===403) return lock('Session expired. Enter the key again.');
      if(res.status===409) return lock('Workspace already open in another browser. Sign out there first.');
      if(!res.ok) throw new Error('Stream unavailable');
      const reader=res.body.getReader(),decoder=new TextDecoder();let buffer='';
      for(;;){
        const {value,done}=await reader.read();
        if(done || controller!==connection) break;
        const frames=(buffer+decoder.decode(value,{stream:true})).split('\n');
        buffer=frames.pop();
        for(const frame of frames) if(frame) dispatch(JSON.parse(frame));
      }
    } catch(e) {if(!controller.signal.aborted) notify(`Connection interrupted: ${e.message}`);}
    finally {
      if(controller===connection && ticket){
        controller.abort();channel=undefined;resetDialogs();$('transport').textContent='Reconnecting…';
        retry=setTimeout(subscribe,1600);
      }
    }
  }
  $('access-form').onsubmit=async e=>{
    e.preventDefault();
    const input=$('access-key'),secret=input.value.trim();input.value='';
    if(!secret || input.disabled) return;
    input.disabled=true;
    try {
      const response=await request('/login',{},secret);
      if(!response.ok) return lock('Invalid key. Use the one printed on the Pi host.');
      remember((await response.json()).ticket);void subscribe();
    } catch {lock('Cannot reach the workspace. Check the tunnel.');}
    finally {input.disabled=false;}
  };
  $('signout').onclick=async()=>{
    const old=ticket;lock('');
    try {await request('/logout',{},old);} finally {location.reload();}
  };
  for(const name of layouts) $(`tab-${name}`).onclick=()=>modeSwitch(name);
  $('tab-outputs').onclick=()=>{
    if(!selected) return notify('Select a session first.');
    send({type:'outputs',id:selected});
  };
  $('session-toggle').onclick=()=>document.body.classList.toggle('show-sessions');
  modeSwitch('chat');
  try {ticket=sessionStorage.getItem(key);} catch { /* tab storage unavailable */ }
  if(ticket) void subscribe();
})();
