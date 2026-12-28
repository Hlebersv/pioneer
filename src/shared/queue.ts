'use strict';

const {clean}=require('./tool-display');

// RPC publishes the full queue. The extension API only exposes a boolean;
// keep a bounded projection of observed user inputs, never the provider payload.
const interactions=require('./interactions');
const projectQueue=event=>interactions.projectQueue(event,clean);

function observeQueue(pi,changed){
  const steering=[],followUp=[];
  let timer;
  function clear(){
    clearInterval(timer);timer=undefined;
    steering.length=0;followUp.length=0;
  }
  function watch(ctx){
    if(timer) return;
    // Clearing the queue from the TUI need not produce a message event.
    timer=setInterval(()=>{
      try {
        if(!ctx.hasPendingMessages()){clear();changed();}
      } catch {clear();}
    },500);
    timer.unref();
  }
  pi.on('input',(event,ctx)=>{
    const kind=event.streamingBehavior;
    if(ctx?.mode!=='tui' || !['steer','followUp'].includes(kind) || typeof event.text!=='string') return;
    const dest=kind==='steer'?steering:followUp;
    if(dest.length<100) dest.push(event.text.slice(0,8000));
    watch(ctx);
    changed();
  });
  pi.on('message_start',(event,ctx)=>{
    if(ctx?.mode!=='tui' || event.message?.role!=='user') return;
    const content=event.message.content;
    const text=typeof content==='string'?content:(Array.isArray(content)?content:[]).filter(b=>b?.type==='text').map(b=>b.text).join('\n');
    for(const items of [steering,followUp]) {
      const index=items.indexOf(text.slice(0,8000));
      if(index!==-1) {items.splice(index,1);break;}
    }
    if(!ctx.hasPendingMessages()) clear();
    changed();
  });
  pi.on('agent_settled',clear);
  pi.on('session_shutdown',clear);
  return {clear,read(ctx){
    const pending=ctx.hasPendingMessages();
    if(pending) watch(ctx);
    return {...projectQueue(pending?{steering,followUp}:{}),pending,observed:true};
  }};
}
module.exports={observeQueue,projectQueue};
