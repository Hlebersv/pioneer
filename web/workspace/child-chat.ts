'use strict';

const createChildChatComponent = function piChildChat({node,button,send}) {
  const panel = document.querySelector<HTMLElement>('#child-chat');
  const main = panel.parentElement;
  const parentChat = document.querySelector<HTMLElement>('#chat');
  const toolbar = node('div','toolbar');
  const heading = node('div','child-heading');
  const status = node('div','meta child-status');
  const messages = node('div','child-messages');
  const refresh = button('Refresh','Refresh subagent messages',request,'secondary');
  toolbar.append(button('← Parent chat','Return to the parent conversation',close,'secondary'),refresh);
  panel.append(toolbar,heading,status,messages);
  let parent:string,child:AgentCard,serial=0,pending:string,dirty=false,scroll=0;

  function close() {
    if (!child) return;
    child=undefined;parent=undefined;pending=undefined;
    dirty = false;
    panel.hidden = true;
    main.classList.remove('reading-child');
    parentChat.scrollTop = scroll;
    messages.replaceChildren();
  }

  function request() {
    if (!child || pending) return;
    dirty = false;
    pending = `chat-${++serial}`;
    refresh.disabled = true;
    status.textContent = 'Reading messages…';
    send('fleet',{action:'chat',key:child.key,request:pending});
  }

  function title(model?:string) {
    heading.replaceChildren(node('strong','',child.title),
      node('span','meta',[model || child.model,child.status,child.tool,'Read-only'].filter(Boolean).join(' · ')));
  }

  function open(session,item) {
    if (!session?.managed || !item) return;
    if (!child) scroll = parentChat.scrollTop;
    parent = session.id;
    child = item;
    pending = undefined;
    panel.hidden = false;
    main.classList.add('reading-child');
    messages.replaceChildren();
    title();
    request();
  }

  function render(chat) {
    const nearEnd = !messages.childElementCount || messages.scrollHeight-messages.scrollTop-messages.clientHeight < 60;
    const top = messages.scrollTop;
    const fragment = document.createDocumentFragment();
    const labels = {task:'Task',user:'Instruction',assistant:child.title,final:'Final response'};
    for (const msg of chat.messages) {
      if (msg.role === 'tool') {
        const tool = node('details','child-tool');
        tool.append(node('summary',msg.failed?'error':'',msg.name || 'Tool output'),node('pre','',msg.text));
        fragment.append(tool);
        continue;
      }
      const block = node('div',msg.role==='user' || msg.role==='task' ? 'message user' : 'message assistant');
      const body = node('div','body');
      if (window.piMarkdown) window.piMarkdown(body,msg.text);
      else body.textContent = msg.text;
      block.append(node('div','caption',labels[msg.role]),body);
      fragment.append(block);
    }
    if (!chat.messages.length) fragment.append(node('p','muted',
      child.active ? 'No messages recorded yet. Waiting for the agent.' : 'No retained messages for this agent.'));
    messages.replaceChildren(fragment);
    messages.scrollTop = nearEnd ? messages.scrollHeight : top;
    status.textContent = chat.truncated ? 'Partial history · Some content was truncated by Pi.' :
      'Recent messages · Up to 200 entries. Use Fleet → Steer to send instructions.';
    if (chat.tail) status.textContent = 'Terminal bridge · Transcript tail (up to 80 lines)';
    title(chat.model);
  }

  function reply(data) {
    if (!child || data.id !== parent || data.request !== pending) return;
    pending = undefined;
    refresh.disabled = false;
    if (data.chat) render(data.chat);
    else status.textContent = data.error || 'Chat unavailable. Try Refresh.';
    if (dirty && !data.error) request();
  }

  function update(session,runs) {
    if (!child) return;
    if (session?.id !== parent || !session.managed) return close();
    const latest = runs.find(r=>r.key===child.key);
    if (!latest || latest.id !== child.id || latest.started !== child.started || latest.inspectId !== child.inspectId) {
      pending = undefined;
      dirty = false;
      refresh.disabled = true;
      status.textContent = 'Run no longer available. Showing the last snapshot.';
      return;
    }
    const changed = latest.status !== child.status || latest.revision !== child.revision || latest.tool !== child.tool;
    child = latest;
    if (changed) {
      title();
      if (pending) dirty = true;
      else request();
    }
  }

  return {open,close,reply,update};
};
Object.assign(window,{piChildChat:createChildChatComponent});
