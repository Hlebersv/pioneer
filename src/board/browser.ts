'use strict';

const http=require('node:http');
const {randomBytes}=require('node:crypto');
const {execFile}=require('node:child_process');
const {once}=require('node:events');
const {runIndex}=require('./run-index');
const {graphControl,graphState,conversation}=require('./control');
const {collect,boardLibrary}=require('./data');
const {fleetBus}=require('../shared/fleet-bus');
const {usageEvent,measurements}=require('../shared/usage');
const {workersFromRun}=require('../shared/model');
const {FLEET_EVENTS}=require('../bridge/protocol');

function runReader(id:string,file?:string,root?:string) {
  const index=runIndex(root,session=>session===id || session===file);
  let pending:Promise<Wire[]>,last=0,rows:Wire[]=[],data:Awaited<ReturnType<typeof collect>>;
  const watchers=new Map<string,import('node:fs').FSWatcher>();
  let changed:(()=>void)|undefined;
  function watchUpdates(notify?:()=>void){
    changed=notify;
    last=0;
    for(const watcher of watchers.values())watcher.close();
    watchers.clear();
  }
  function follow(records:RunEntry[]){
    if(!changed)return;
    const active=new Set(records.filter(r=>r.nodes.some(n=>n.active)).slice(0,32).map(r=>r.dir));
    for(const [dir,watcher] of watchers)if(!active.has(dir)){
      watcher.close();watchers.delete(dir);
    }
    for(const dir of active){
      if(watchers.has(dir))continue;
      try{
        const watcher=require('node:fs').watch(dir,{persistent:false},(_event,name)=>{
          if(name && name!=='events.jsonl' && name!=='status.json' && !/^output-\d+\.log$/.test(name))return;
          last=0;changed?.();
        });
        watcher.on('error',()=>{
          watcher.close();
          if(watchers.get(dir)===watcher)watchers.delete(dir);
        });
        watchers.set(dir,watcher);
      }catch{ /* The workspace's normal disk refresh still reconciles missed events. */ }
    }
  }
  async function scan() {
    const records=await index();
    follow(records);
    data=await collect(records,!!changed);
    rows=data.nodes;
    return rows;
  }
  return {watchUpdates,invalidate(){last=0;},feed:()=>data?.feed || [],artifact(key){
    const read=data?.catalog.get(key);
    if(!read) throw new Error('Artifact expired.');
    return read();
  },read(){
    if (pending) return pending;
    if (Date.now()-last<1500) return rows;
    last=Date.now();
    pending=scan().catch(e=>{last=0;throw e;}).finally(()=>{pending=undefined;});
    return pending;
  }};
}

// Only the application shell is public. Session data and actions require
// the per-open capability, an exact loopback Host, and a same-origin POST.
async function serveGraph(handle,expire,{port=0,monitor=false,reviewOnly=false,chatOnly=false,workspace}:{port?:number;monitor?:boolean;reviewOnly?:boolean;chatOnly?:boolean;workspace?:{html:(instance:string)=>string;connect:(ticket:string,response:import("node:http").ServerResponse,renew:()=>boolean)=>boolean;revoke:(ticket:string)=>void}}={}) {
  const {graphHtml}=require('../../web/html');
  const mode=reviewOnly?'review':'browser';
  const instance=randomBytes(16).toString('hex');
  const page=workspace ? workspace.html(instance) : graphHtml(monitor?'monitor':mode,instance);
  const embedded=workspace && graphHtml('workspace');
  const protectedPage=workspace || monitor || reviewOnly || chatOnly;
  const methods=new Set(['state','artifact','inspect','review','answer']);
  if(chatOnly && !reviewOnly) {methods.add('message');methods.add('editor');}
  const token=randomBytes(32).toString('base64url');
  const tickets=new Map();
  const idleMs=10*60*1000;
  let host:string,timer:NodeJS.Timeout,closed=false;
  function touch() {
    clearTimeout(timer);
    timer=setTimeout(()=>{close();expire?.();},idleMs);
    timer.unref();
  }
  const server=http.createServer({requestTimeout:10000},async (req,res)=>{
    const reply=(status,data,frame=false)=>{
      res.writeHead(status,{'Content-Type':typeof data==='string'?'text/html; charset=utf-8':'application/json',
        'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
        'Cross-Origin-Resource-Policy':'same-origin','Content-Security-Policy':frame?"frame-ancestors 'self'":"frame-ancestors 'none'"});
      res.end(typeof data==='string'?data:JSON.stringify(data));
    };
    if (closed || req.headers.host!==host) return reply(403,{});
    if (req.method==='GET' && req.url==='/') return reply(200,page);
    if (workspace && req.method==='GET' && req.url==='/board') return reply(200,embedded,true);
    if (req.method!=='POST' || req.headers.origin!==`http://${host}` ||
        req.headers['content-type']!=='application/json') return reply(403,{});
    const auth=req.headers.authorization;
    if (!auth?.startsWith('Bearer ')) return reply(403,{});
    const credential=auth.slice(7);
    const now=Date.now();
    for(const [key,until] of tickets) if(until<=now) {tickets.delete(key);workspace?.revoke(key);}
    if(req.url==='/login') {
      req.resume();
      if(credential!==token) return reply(401,{});
      const ticket=randomBytes(32).toString('base64url');
      if(tickets.size>=32) {
        const first=tickets.keys().next().value;
        tickets.delete(first);
        workspace?.revoke(first);
      }
      tickets.set(ticket,now+idleMs);
      touch();
      return reply(200,{ticket});
    }
    if(req.url==='/logout') {
      req.resume();
      tickets.delete(credential);
      workspace?.revoke(credential);
      return reply(200,{});
    }
    const ticket=tickets.has(credential);
    if(workspace && req.url==='/events') {
      req.resume();
      if(!ticket) return reply(401,{});
      const renew=()=>{
        if(closed || !tickets.has(credential)) return false;
        tickets.set(credential,Date.now()+idleMs);
        touch();return true;
      };
      renew();
      if(!workspace.connect(credential,res,renew)) return reply(409,{});
      return;
    }
    if(req.url!==(workspace?'/workspace':'/graph')) return reply(404,{});
    // Keep direct bearer access for the original local companion client.
    if(!ticket && (protectedPage || credential!==token)) return reply(401,{});
    try {
      let body='';
      req.setEncoding('utf8');
      for await (const chunk of req) {
        body+=chunk;
        if (body.length>(workspace?512*1024:32768)) return reply(413,{});
      }
      if (closed) return reply(410,{});
      if(ticket) {
        if(!tickets.has(credential)) return reply(401,{});
        tickets.set(credential,Date.now()+idleMs);
      }
      const message=JSON.parse(body);
      if (monitor && !['state','artifact'].includes(message?.action)) return reply(403,{});
      if ((reviewOnly || chatOnly) && !methods.has(message?.action)) return reply(403,{});
      touch();
      const data=await handle(message,credential);
      if(chatOnly && message.action==='state') return reply(200,{data:{...data,canStop:false,chatOnly:true}});
      reply(200,{data});
    } catch (e) {reply(400,{error:monitor?'Monitor request unavailable. Check the session and refresh.':e.message});}
  });
  function close(){closed=true;tickets.clear();clearTimeout(timer);server.close();server.closeAllConnections();}
  server.listen(port,'127.0.0.1');
  await once(server,'listening');
  if(!monitor && !workspace) server.unref();
  host=`127.0.0.1:${server.address().port}`;
  touch();
  const address=`http://${host}/`;
  return {address,key:token,url:protectedPage ? address : `${address}#${token}`,close};
}

function registerGraph(pi,reviews,questions) {
  if (!pi.registerCommand) return;
  let active:{partial:string;chat:boolean;reader:ReturnType<typeof runReader>;close():void},opening=false,waiting=false,turn=0,usage:Wire;
  const tools=new Map();
  pi.on('message_update',event=>{
    if(!active?.chat) return;
    const part=event.assistantMessageEvent;
    if(part?.type==='text_delta' && typeof part.delta==='string') active.partial=(active.partial+part.delta).slice(-8000);
  });
  pi.on('message_end',event=>{
    if(active && event.message?.role==='assistant') active.partial='';
  });
  function stop(){active?.close();active=undefined;}
  pi.on('session_shutdown',()=>{stop();tools.clear();usage=undefined;waiting=false;});
  pi.on('agent_start',()=>{turn++;});
  pi.on('agent_settled',()=>{tools.clear();if(active) active.partial='';});
  pi.on('ui_prompt_start',()=>{waiting=true;});
  pi.on('ui_prompt_end',()=>{waiting=false;});
  for (const event of ['tool_execution_start','tool_execution_update']) pi.on(event,e=>{
    const data=e.partialResult?.details;
    const workers=e.toolName==='subagent' && data?.progress ? workersFromRun({state:'running',runId:data.runId || e.toolCallId,
      toolCallId:e.toolCallId,steps:data.progress},'live') : tools.get(e.toolCallId)?.workers || [];
    const previous=tools.get(e.toolCallId);
    tools.set(e.toolCallId,{name:e.toolName,workers,started:previous?.started || Date.now(),
      args:e.args || previous?.args,partial:e.partialResult});
  });
  pi.on('tool_execution_end',e=>{tools.delete(e.toolCallId);});
  pi.events.on(usageEvent,e=>{if (e?.sessionId) usage={id:e.sessionId,...measurements(e.metrics)};});
  for (const topic of FLEET_EVENTS) pi.events.on(topic,()=>active?.reader.invalidate());
  pi.registerCommand('pioneer-graph',{description:'Swarm Graph: local browser, web [port] to review, chat [port] to message Main, or close',async handler(args,ctx){
    if (ctx.mode!=='tui') return ctx.ui.notify('Open the graph from terminal Pi.','warning');
    if (args.trim()==='close') {stop();return ctx.ui.notify('Browser graph closed.','info');}
    const remote=/^(web|chat)(?:\s+(\d{4,5}))?$/.exec(args.trim());
    const chatOnly=remote?.[1]==='chat';
    const port=Number(remote?.[2] || 8318);
    if ((args.trim() && !remote) || port<8300 || port>65535) return ctx.ui.notify('Use /pioneer-graph web [port], /pioneer-graph chat [port] or /pioneer-graph close.','warning');
    if (opening) return;
    opening=true;
    stop();
    const sm=ctx.sessionManager,id=sm.getSessionId(),file=sm.getSessionFile();
    const reader=runReader(id,file),calls=new Map();
    const bus=fleetBus(pi,reply=>{
      const call=calls.get(reply.requestId);
      calls.delete(reply.requestId);
      if (reply.error) call?.reject(new Error(reply.error)); else call?.resolve(reply.data);
    });
    let page:Awaited<ReturnType<typeof serveGraph>>;
    const session={reader,chat:!remote || chatOnly,partial:'',close(){
      control.close();
      reviews?.leave(session);
      page?.close(); bus.close();
      for (const call of calls.values()) call.reject(new Error('Graph closed.'));
      calls.clear();
    }};
    active=session;
    const valid=()=>active===session && sm.getSessionId()===id && sm.getSessionFile()===file;
    const library=boardLibrary();
    const control=graphControl({valid,workspace:()=>session.chat?ctx.cwd:undefined,artifact:key=>library.read(key,reader.artifact),review:m=>reviews.answer(session,m),async snapshot(){
      const runs=await reader.read(),context=ctx.getContextUsage?.();
      const stats=usage?.id===id?measurements(usage):{};
      if (context?.contextWindow) {
        stats.contextWindow=context.contextWindow;
        stats.contextPercent=context.percent;
      }
      const current=[...tools.values()];
      const messages=session.chat ? sm.getBranch?.() : [];
      const feed=session.chat?conversation(messages,reader.feed(),session.partial):reader.feed();
      const running=session.chat?Array.from(tools,([callId,t])=>({role:'tool',callId,text:t.name,running:true,
        started:t.started,args:t.args,partial:t.partial})):[];
      return {feed,contributions:library.project(messages,running),questions:questions?.list() || [],review:reviews?.view(session),...graphState({id,connected:true,title:pi.getSessionName() || `Session ${id.slice(-8)}`,model:ctx.model?.id,
        thinking:pi.getThinkingLevel(),busy:!ctx.isIdle(),turn,waiting,usage:stats,tools:current.map(t=>t.name),
        agents:current.flatMap(t=>t.workers),runs})};
    },request(method,params){
      return new Promise((resolve,reject)=>{
        const requestId=randomBytes(16).toString('hex');
        calls.set(requestId,{resolve,reject});
        bus.handle({method,params,sessionId:id,requestId},ctx);
      });
    },send:text=>{
      const options:{expandPromptTemplates:false;deliverAs?:'steer'}={expandPromptTemplates:false};
      if (!ctx.isIdle()) options.deliverAs='steer';
      return pi.sendUserMessage(text,options);
    },abort:()=>ctx.abort()});
    try {
      if (remote) {
        const warning=chatOnly?' This also grants access to recent chat and lets the holder send prompts to Main, which can run tools.':'';
        const accepted=await ctx.ui.confirm(chatOnly?'Enable private web chat?':'Open private web review?',
          `Anyone with the access key and tunnel can read agent data, answer Ask and decide one-time permission requests, including access outside the working directory.${warning} Only use a trusted browser.`);
        if(!accepted || !valid()) {if(active===session) stop();return;}
      }
      page=await serveGraph(async m=>{
        if(!valid()) throw new Error('Session changed.');
        if(m?.action==='answer' && questions) {
          await questions.answer(m);
          return {notice:'Answer accepted by Pi.'};
        }
        if(m?.action!=='state') reader.invalidate();
        return control(m);
      },()=>{if(active===session) stop();},{port:remote?port:0,reviewOnly:Boolean(remote) && !chatOnly,chatOnly});
      if (!valid()) return session.close();
      if (remote) {
        ctx.ui.notify(`Pioneer · SSH port ${port}\nURL: ${page.address}\nKey: ${page.key}\n/pioneer-graph close revokes access.`,'info');
        return;
      }
      execFile(process.platform==='darwin'?'/usr/bin/open':'xdg-open',[page.url],{timeout:10000},error=>{
        if (error && valid()) ctx.ui.notify(`URL: ${page.address}\nKey: ${page.key}`,'warning');
      });
      ctx.ui.notify('Swarm Graph opened locally. Use /pioneer-graph close to revoke access.','info');
    } catch (e) {if (active===session) stop();ctx.ui.notify(`Cannot open graph: ${e.message}`,'error');}
    finally {opening=false;}
  }});
  return ()=>!!active || opening;
}
module.exports={registerGraph,serveGraph,runReader};
