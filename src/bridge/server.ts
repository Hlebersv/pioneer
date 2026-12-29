'use strict';

// Loaded by the optional Pi TUI companion. Only Pi is allowed to write the
// session. Observe queued input without modifying it or starting a model.
const {fleetBus} = require('../shared/fleet-bus');
const {observeMcp} = require('../shared/mcp-status');
const {eventName,parseReview} = require('../shared/reviewer');
const {usageEvent,measurements} = require('../shared/usage');
const {callBody,resultBody,clean} = require('../shared/tool-display');
const {summaryDelta,updateDraft,displayDraft,compaction}=require('../shared/live');
const {workersFromRun,toolTarget} = require('../shared/model');

const {VERSION,CAPABILITIES,MAX_REQUEST,MAX_FRAME,FRAME_MS,FLEET_EVENTS} = require('./protocol');
const {createQuestions} = require('./questions');
const {observeQueue}=require('../shared/queue');
const levels = ['off','minimal','low','medium','high','xhigh','max'];
const commands = pi => pi.getCommands().filter(c=>!['subagents-inspect-rpc','dashboard-navigate','pioneer-graph','pioneer','artifacts'].includes(c.name))
  .map(c=>({name:c.name,source:c.source,description:c.description?.slice(0,200)}));

function handleCommand(pi,ctx,req,waiting) {
  const sm = ctx.sessionManager;
  switch (req.type) {
    case 'get_commands': return {commands:commands(pi)};
    case 'get_session_stats': {
      let totalMessages=0,toolCalls=0,total=0;
      for(const {message} of sm.getBranch()) {
        if(!message)continue;
        totalMessages++;
        if(message.role!=='assistant')continue;
        if(Array.isArray(message.content))toolCalls+=message.content.filter(part=>part.type==='toolCall').length;
        total+=message.usage?.totalTokens || 0;
      }
      return {sessionId:sm.getSessionId(),totalMessages,toolCalls,tokens:{total},contextUsage:ctx.getContextUsage?.()};
    }
    case 'get_state': return {sessionId:sm.getSessionId(),sessionName:pi.getSessionName(),
      model:{id:ctx.model?.id},thinkingLevel:pi.getThinkingLevel(),isStreaming:!ctx.isIdle()};
    case 'get_available_models':
      return {models:ctx.modelRegistry.getAvailable().map(m=>({provider:m.provider,id:m.id}))};
    case 'get_fork_messages': {
      const messages = [];
      let bytes = 0;
      for (const entry of sm.getBranch().slice().reverse()) {
        if (entry.message?.role!=='user') continue;
        const content = entry.message.content;
        const text = typeof content==='string' ? content : (content || []).filter(c=>c.type==='text').map(c=>c.text).join('\n');
        if (!text || text.length>64000) continue;
        bytes += text.length;
        if (bytes>128000) break;
        messages.push({entryId:entry.id,text});
      }
      return {messages:messages.reverse()};
    }
    case 'get_last_assistant_text': {
      const row = sm.getBranch().findLast(e=>e.message?.role==='assistant' &&
        e.message.content?.some?.(c=>c.type==='text' && c.text));
      return {text:row?.message.content.filter(c=>c.type==='text').map(c=>c.text).join('\n').slice(-64000)};
    }
    case 'abort':
      if (!ctx.isIdle()) ctx.abort();
      return {};
    case 'prompt': {
      if (waiting) throw new Error('Answer the pending dialog first.');
      const message = req.message;
      if (typeof message!=='string' || !message.trim() || message.length>100000) throw new Error('Invalid or oversized message.');
      if (message.startsWith('!')) throw new Error('Run shell commands in the connected terminal.');
      const slash = message.startsWith('/');
      if (slash && !commands(pi).some(c=>c.name===message.slice(1).split(/\s/,1)[0])) {
        throw new Error('Use this command directly in the terminal.');
      }
      const idle = ctx.isIdle();
      const options:{expandPromptTemplates:boolean;deliverAs?:'steer'} = {expandPromptTemplates:slash};
      if (!idle) options.deliverAs = 'steer';
      pi.sendUserMessage(message,options);
      // This is a dispatch acknowledgement, not proof of completion.
      return {disposition:idle?'dispatched':'queued'};
    }
    default: break;
  }
  if (waiting || !ctx.isIdle()) throw new Error('Wait until terminal Pi is idle.');
  switch (req.type) {
    case 'compact': {
      if(ctx.hasPendingMessages?.())throw new Error('Wait for queued messages before compacting.');
      if(req.customInstructions!=null && (typeof req.customInstructions!=='string' || req.customInstructions.length>64000))
        throw new Error('Invalid compaction instructions.');
      return new Promise((resolve,reject)=>ctx.compact({
        customInstructions:req.customInstructions,
        onComplete:result=>resolve({tokensBefore:result?.tokensBefore,estimatedTokensAfter:result?.estimatedTokensAfter}),
        onError:reject
      }));
    }
    case 'set_session_name':
      if (typeof req.name!=='string' || !req.name.trim()) throw new Error('Invalid session name.');
      pi.setSessionName(req.name.trim());
      return {};
    case 'set_thinking_level':
      if (!levels.includes(req.level)) throw new Error('Invalid thinking level.');
      pi.setThinkingLevel(req.level);
      return {};
    case 'get_available_thinking_levels': return {levels:ctx.model?.reasoning ? levels : ['off']};
    case 'set_model': {
      const model = ctx.modelRegistry.getAvailable().find(m=>m.id===req.modelId && m.provider===req.provider);
      if (!model) throw new Error('Model not available in the terminal.');
      return pi.setModel(model).then(ok=>{
        if (!ok) throw new Error('Pi could not switch model.');
        return {};
      });
    }
    default: throw new Error('Use this operation directly in terminal Pi.');
  }
}

// Only approved peers get updates. Interactive questionnaires use rpiv's
// answer channel, never a generic terminal input or permission-dialog API.
interface BridgeContext {
  sessionManager:{getLeafId():string};isIdle():boolean;hasPendingMessages():boolean;model?:{id:string};
}
function createBridge(pi,reviews,research?) {
  type Peer={socket:import('node:net').Socket;ctx:BridgeContext;approval:AbortController;approved:boolean;sessionId?:string;
    fleet?:ReturnType<typeof fleetBus>;stream?:boolean;queue?:boolean;leaf?:string};
  let peer:Peer,waiting=false,partial='',thinking=false,timer:NodeJS.Timeout;
  let reviewer:{sessionId:string;status:string},usage:{sessionId:string;metrics:Metrics};
  const tools = new Map(),drafts=new Map();
  const queue=observeQueue(pi,()=>schedule());
  let summary='',compactState:ChatRow;
  const questions = createQuestions(pi,items=>send({type:'questions',items}));
  let textOnly = false, previous = '', fleetTimer:NodeJS.Timeout;
  // A workspace explicitly opened by this terminal can observe its public
  // reply before the separate, interactive Bridge approval. No tools or RPC.
  let viewer:{id:string; publish:(data:Wire)=>void};
  function observe(id:string,publish:(data:Wire)=>void) {
    const current=viewer={id,publish};
    publish({id,partial,thinking,summary:clean(summary)});
    return ()=>{if(viewer===current)viewer=undefined;};
  }
  pi.events?.on('pioneer:research-live',frame=>{
    if(!frame?.id)return;
    if(viewer?.id===frame.id)viewer.publish(frame);
    if(peer?.approved && peer.sessionId===frame.id)send({type:'research',...frame});
  });
  for (const name of FLEET_EVENTS) pi.events?.on(name,()=>{
    if (!peer?.approved || fleetTimer) return;
    fleetTimer = setTimeout(()=>{
      fleetTimer=undefined;
      send({type:'fleet-changed'});
    },30);
    fleetTimer.unref();
  });

  function send(record) {
    const socket = peer?.socket;
    if (!socket?.writable || !peer.approved) return;
    try {
      const line = JSON.stringify(record);
      if (Buffer.byteLength(line)>MAX_FRAME || socket.writableLength>MAX_FRAME) socket.destroy();
      else socket.write(`${line}\n`);
    } catch { socket.destroy(); }
  }

  function publish() {
    clearTimeout(timer);
    timer = undefined;
    if (viewer) viewer.publish({id:viewer.id,partial,thinking,summary:clean(summary)});
    if (!peer?.approved) return;
    try {
      const {ctx} = peer;
      const leaf = ctx.sessionManager.getLeafId();
      if (peer.stream && textOnly && peer.leaf===leaf && partial.startsWith(previous)) {
        const delta = partial.slice(previous.length);
        if (delta) send({type:'text',offset:previous.length,delta});
        previous = partial;
        return;
      }
      peer.leaf = leaf;
      previous = partial;
      send({type:'snapshot',leaf,busy:!ctx.isIdle(),
        waiting,queued:ctx.hasPendingMessages(),queue:peer.queue?queue.read(ctx):undefined,
        model:ctx.model?.id,thinkingLevel:pi.getThinkingLevel(),
        title:pi.getSessionName(),partial,thinking,summary:clean(summary),compaction:compactState,
        drafts:[...drafts.values()].slice(-4).map(displayDraft),tools:[...tools.values()]});
    } catch { peer.socket.destroy(); }
  }

  function schedule(delta=false) {
    if (!peer?.approved && !viewer) return;
    textOnly = timer ? textOnly && delta : delta;
    if (timer) return;
    timer = setTimeout(publish,FRAME_MS);
    timer.unref();
  }

  function dispose() {
    clearTimeout(timer);
    clearTimeout(fleetTimer);
    viewer=undefined;
    questions.clear();
    queue.clear();
    timer = fleetTimer = undefined;
    const client = peer;
    peer = undefined;
    client?.approval.abort();
    client?.fleet.close();
    client?.socket.destroy();
    tools.clear();
    partial='';
    thinking=waiting=false;
    drafts.clear();
    compactState=undefined;
    summary='';
    reviewer=undefined;
    usage=undefined;
  }

  function activity(e,ctx) {
    if (ctx?.mode!=='tui') return;
    if(viewer && viewer.id!==ctx.sessionManager?.getSessionId())viewer=undefined;
    try {
      if (e.type==='ui_prompt_start') waiting = true;
      if (e.type==='ui_prompt_end') waiting=false;
      if (e.type==='provider_stream_event') {
        const delta=summaryDelta(e);
        if (!delta || (!peer?.approved && !viewer) || compactState?.running) return;
        thinking=true;
        summary=(summary+delta).slice(-12000);
      }
      if (['session_before_compact','session_compact','session_compact_failed'].includes(e.type)) {
        compactState=compaction(e,compactState?.running ? compactState : undefined);
        if (e.type==='session_compact') compactState=undefined; // persisted by Pi, rendered from the active branch
      }
      if (e.type==='agent_start' && !compactState?.running) compactState=undefined;
      if (e.type==='message_update') {
        const part = e.assistantMessageEvent;
        if (part?.type==='text_delta') partial = (partial+part.delta).slice(-64000);
        if (part?.type==='thinking_start' || part?.type==='thinking_delta') thinking=true;
        if (part?.type==='thinking_end') thinking=false;
        if (part?.type?.startsWith('toolcall_')) {
          thinking=false;
          if (peer?.approved) updateDraft(drafts,part,e.message);
        }
      }
      if (e.type==='agent_settled' || (e.type==='message_end' && e.message?.role==='assistant')) {
        if (timer && partial) publish();
        partial='';
        summary='';
        drafts.clear();
        thinking=false;
      }
      if (e.type==='agent_settled') tools.clear();
      if (e.type==='tool_execution_start' || e.type==='tool_execution_update') {
        const old = tools.get(e.toolCallId);
        const tool:{id:string;name:string;started:number;target?:string;workers:AgentRow[];display?:ToolBody} = {id:e.toolCallId,name:e.toolName,started:old?.started || Date.now(),
          target:toolTarget(e.toolName,e.args),workers:[]};
        // Keep only the header before attach; do not make a detached
        // terminal serialize or buffer its tool output.
        if (peer?.approved) {
          const data = e.partialResult?.details;
          if (e.toolName==='subagent' && data?.progress) tool.workers = workersFromRun({
            state:'running',runId:data.runId || e.toolCallId,toolCallId:e.toolCallId,steps:data.progress
          },'live');
          tool.display = {...callBody(e.toolName,e.args),...resultBody(e.toolName,e.partialResult)};
        }
        tools.set(e.toolCallId,tool);
      }
      if (e.type==='tool_execution_end') tools.delete(e.toolCallId);
      schedule(e.type==='message_update' && e.assistantMessageEvent?.type==='text_delta');
    } catch { /* Observing a host event must never interrupt the terminal. */ }
  }

  for (const name of ['ui_prompt_start','ui_prompt_end','agent_start','agent_settled','message_update',
    'message_end','tool_execution_start','tool_execution_update','tool_execution_end','session_tree',
    'session_info_changed','model_select','thinking_level_select','provider_stream_event',
    'session_before_compact','session_compact','session_compact_failed']) pi.on(name,activity);

  pi.events?.on(usageEvent,event=>{
    if (typeof event?.sessionId!=='string' || (peer?.sessionId && peer.sessionId!==event.sessionId)) return;
    usage = {sessionId:event.sessionId,metrics:measurements(event.metrics)};
    if (peer?.sessionId===usage.sessionId) send({type:'usage',metrics:usage.metrics});
  });

  pi.events?.on(eventName,event=>{
    if (typeof event?.sessionId!=='string') return;
    reviewer = {sessionId:event.sessionId,status:`review: ${parseReview(event.status)}`};
    if (peer?.sessionId===reviewer.sessionId) send({type:'reviewer',status:reviewer.status});
  });

  const mcpSnapshot = observeMcp(pi,servers=>send({type:'mcp',servers}));

  async function connect(socket,ctx,valid) {
    if (peer || waiting) return socket.end('Pi is already connected or waiting for terminal input.\n');
    const approval = new AbortController();
    const client:Peer = {socket,ctx,approval,approved:false};
    client.fleet = fleetBus(pi,record=>{ if (peer===client && valid()) send(record); },research);
    peer = client;
    socket.setTimeout(0);
    socket.once('close',()=>{
      approval.abort();
      reviews?.leave(client);
      client.fleet.close();
      if (peer===client) {
        peer=undefined;
        summary='';
        drafts.clear();
        for (const tool of tools.values()) delete tool.display;
      }
    });
    try {
      const ok = await ctx.ui.confirm('Connect Pioneer?',
        'Allow Pioneer to show activity, answer questionnaires, send messages and manage agents? If enabled in your policy, Chat and Fleet can review one-time requests, including access outside the working directory.',
        {timeout:60000,signal:approval.signal});
      if (!ok || peer!==client || !valid()) return socket.end('Connection declined or session changed.\n');
      client.approved=true;
      const sessionId = ctx.sessionManager.getSessionId();
      client.sessionId = sessionId;
      send({type:'connected',version:VERSION,plugin:'pi-desk',capabilities:CAPABILITIES,
        questions:questions.list(),sessionId,file:ctx.sessionManager.getSessionFile(),pid:process.pid,
        reviewer:reviewer?.sessionId===sessionId ? reviewer.status : undefined,
        metrics:usage?.sessionId===sessionId ? measurements(usage.metrics) : undefined,
        commands:commands(pi),servers:mcpSnapshot()});
      textOnly=false;
      publish();

      let buffer='';
      const seen = new Set();
      async function receive(line) {
        if (peer!==client || !valid()) return socket.destroy();
        let req:Wire & {type:string;id:string;sessionId:string};
        try { req = JSON.parse(line); } catch { return socket.destroy(); }
        const id = req?.id;
        if (req?.sessionId!==sessionId || typeof id!=='string' || !/^[a-f0-9-]{36}$/.test(id) || seen.has(id)) return socket.destroy();
        seen.add(id);
        if (seen.size>2048) seen.delete(seen.values().next().value);
        try {
          if (req.type==='subscribe') {
            client.stream = req.stream===true;
            client.queue=req.queue===true;
            if (req.reviews===true) reviews?.subscribe(client,review=>{
              if (peer===client && valid()) send({type:'review',review});
            },req.webFirst===true);
            textOnly=false;
            publish();
            send({type:'response',id,success:true,data:{stream:client.stream}});
            return;
          }
          if(req.type==='review_shown' || req.type==='review_unavailable'){
            if(!reviews) throw new Error('Review unavailable.');
            if(req.type==='review_unavailable') reviews.unavailable(client);
            const shown=req.type==='review_shown' && reviews.shown(client,req);
            send({type:'response',id,success:true,data:{shown}});
            return;
          }
          if (req.type==='review_state' || req.type==='review_decide') {
            if (!reviews) throw new Error('Review unavailable.');
            const data=req.type==='review_state' ? {review:reviews.view(client)} : reviews.answer(client,req);
            send({type:'response',id,success:true,data});
            return;
          }
          if (req.type==='answer') {
            const data = await questions.answer(req);
            if (peer===client) send({type:'response',id,success:true,data});
            return;
          }
          if (req.type==='fleet') {
            client.fleet.handle({method:req.method,requestId:id,sessionId,params:req.params},ctx);
            return;
          }
          if (req.type==='get_commands') {
            const servers = mcpSnapshot();
            if (servers) send({type:'mcp',servers});
          }
          const data = await handleCommand(pi,ctx,req,waiting || questions.list().length>0 || Boolean(reviews?.pending?.()));
          if (peer===client) send({type:'response',id,success:true,data});
          if (!req.type.startsWith('get_')) schedule();
        } catch (error) {
          if (peer===client) send({type:'response',id,success:false,error:error.message});
        }
      }
      socket.on('data',chunk=>{
        buffer += chunk;
        if (Buffer.byteLength(buffer)>MAX_REQUEST) return socket.destroy();
        const lines=buffer.split('\n');
        buffer=lines.pop();
        for (const line of lines) void receive(line).catch(()=>socket.destroy());
      });
    } catch { socket.destroy(); }
  }
  return {connect,dispose,questions,observe,connected:()=>!!peer};
}

module.exports = {createBridge,handleCommand};
