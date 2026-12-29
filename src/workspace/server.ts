'use strict';
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {Dashboard}=require('./dashboard');
const {WorkspaceUI}=require('./ui');
const {serveGraph}=require('../board/browser');
const {workspaceHtml}=require('../../web/workspace/html');

// Keep local task bindings outside project files and Pi session history.
async function plansAt(root) {
  await fs.mkdir(root,{recursive:true,mode:0o700});
  const info=await fs.lstat(root);
  if(!info.isDirectory() || info.uid!==process.getuid() || (info.mode & 0o077)) throw new Error('Pioneer needs a private, user-owned data directory.');
  const file=path.join(root,'plans.json');
  const data=await fs.readFile(file,'utf8').catch(e=>{if(e.code!=='ENOENT')throw e;return '{}';});
  const plans=new Map(Object.entries(JSON.parse(data)));
  let writing=Promise.resolve();
  return {
    get:(key,fallback)=>plans.get(key) || fallback,
    update(key,value){
      plans.set(key,value);
      const save=async()=>{
        const tmp=path.join(root,`${randomUUID()}.tmp`);
        await fs.writeFile(tmp,JSON.stringify(Object.fromEntries(plans)),{flag:'wx',mode:0o600});
        await fs.rename(tmp,file);
      };
      writing=writing.then(save,save);
      return writing;
    }
  };
}

// One interactive workspace per listener. Browser reconnections receive an
// authoritative snapshot. Never replay a command, prompt or decision.
async function startWorkspace({port=8319,cwd=process.cwd(),root=path.join(os.homedir(),'.pi','pioneer'),onClose,preferredSession,observe}:{observe?:(id:string,publish:(data:Wire)=>void)=>()=>void;port?:number;cwd?:string;root?:string;onClose?:()=>void;preferredSession?:string}={}) {
  if(typeof process.getuid!=='function') throw new Error('Requires Linux or macOS.');
  const plans=await plansAt(root);
  type EventStream=import('node:http').ServerResponse & {channel?:string};
  let stream:EventStream,owner:string,heartbeat:NodeJS.Timeout,stopped=false,shutdown:Promise<void>;
  function postMessage(frame){
    if(!app.authorized && !frame.connected && !frame.heartbeat && !frame.locked && !frame.dismiss && !frame.dialog?.access) return false;
    if(!stream || stream.destroyed || stream.writableEnded) return false;
    if(stream.writableLength>12*1024*1024) {stream.destroy();return false;}
    stream.write(`${JSON.stringify(frame)}\n`);
    return true;
  }
  const ui=new WorkspaceUI(postMessage);
  const folder=await fs.realpath(cwd);
  const app=new Dashboard({cwd:folder,plans,locks:path.join(root,'locks'),ui,active:()=>!stopped && Boolean(owner),
    viewerOnline:()=>Boolean(stream && !stream.destroyed && !stream.writableEnded)});
  app.selected=preferredSession;
  const unsubscribe=preferredSession && observe?.(preferredSession,frame=>{
    if(!stopped && frame.id===preferredSession)app.observe(frame);
  });
  const web={postMessage};
  app.views.add(web);app.drafts.set(web,new Set());
  function disconnect(){
    app.board.unsubscribe();
    clearInterval(heartbeat);
    stream?.end();stream=undefined;
  }
  function revoke(ticket){
    if(owner!==ticket) return;
    disconnect();owner=undefined;
    app.authorized=false;ui.close();app.permission=undefined;
    app.drafts.get(web).clear();
    clearInterval(app.interval);app.interval=undefined;
    // Do not quit a terminal merely because the browser disconnected.
    for(const pi of app.clients.values()) if(pi.bridge) pi.close();
  }
  function connect(ticket,res,renew) {
    if(owner && owner!==ticket && stream && !stream.destroyed) return false;
    if(owner && owner!==ticket) revoke(owner);
    disconnect();owner=ticket;stream=res;
    const channel=randomUUID();
    res.channel=channel;
    res.socket?.setNoDelay(true);
    res.writeHead(200,{'Content-Type':'application/x-ndjson; charset=utf-8','Cache-Control':'no-store, no-transform',
      'X-Content-Type-Options':'nosniff','X-Accel-Buffering':'no'});
    res.once('close',()=>{
      if(stream!==res) return;
      app.board.unsubscribe();
      clearInterval(heartbeat);
      stream=undefined;
      for(const client of app.clients.values()) client.reviewUnavailable?.();
    });
    postMessage({connected:channel,host:os.hostname()});
    heartbeat=setInterval(()=>{
      if(!renew()) return revoke(ticket);
      postMessage({heartbeat:true});
    },15000);
    heartbeat.unref();
    if(app.authorized){app.last=undefined;app.render();}
    if(app.authorized || app.permission) ui.replay();
    return true;
  }
  async function handle(request,ticket){
    if(!owner || ticket!==owner || !stream || stream.channel!==request?.channel || stopped) throw new Error('Workspace connection changed. Reconnect.');
    const message=request.message;
    if(!message || typeof message!=='object' || Array.isArray(message)) throw new Error('Invalid request.');
    if(request.action==='dialog') {ui.answer(message);return {};}
    if(request.action==='board') {
      if(!app.authorized) throw new Error('Open the workspace first.');
      return app.board.handle(request.session,message);
    }
    if(request.action!=='chat' || typeof message.type!=='string') throw new Error('Unknown workspace action.');
    if(message.type==='ready') {
      void app.authorize().catch(e=>app.error(e));
      return {};
    }
    if(!app.authorized) throw new Error('Workspace is locked.');
    // Long RPC turns and interactive confirmations must never block the
    // event stream or require a retry from the browser.
    void app.handle(message,web).catch(e=>app.error(e));
    return {};
  }
  function dispose(){
    if(stopped) return shutdown;
    stopped=true;unsubscribe?.();disconnect();owner=undefined;
    shutdown=app.dispose();onClose?.();return shutdown;
  }
  const page=await serveGraph(handle,dispose,{port,workspace:{html:workspaceHtml,connect,revoke}})
    .catch(error=>{unsubscribe?.();throw error;});
  return {address:page.address,key:page.key,
    showArtifacts(){
      if(app.authorized && preferredSession && app.selected===preferredSession)
        postMessage({openArtifacts:true,id:preferredSession});
    },
    close(){page.close();return dispose();}};
}
module.exports={startWorkspace};
