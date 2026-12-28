import {createHash,randomBytes} from 'node:crypto';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';

// A reveal is a UI hint, not a Bridge connection. The only payload is the
// existing session fingerprint and Pi PID, never a path, URL, command or key.
const folderKey=(dir:string)=>createHash('sha256').update(path.resolve(dir)).digest('hex').slice(0,20);
const endpoint=/^fleet-([a-f0-9]{20})-\d+-[a-f0-9]{8}\.sock$/;

async function sendHint(address:string,key:string){
  const info=await fs.lstat(address).catch(()=>null);
  if(!info?.isSocket() || info.uid!==process.getuid())return false;
  return new Promise<boolean>(resolve=>{
    const socket=net.createConnection(address);
    const finish=(ok=false)=>{socket.destroy();resolve(ok);};
    socket.setTimeout(800,()=>finish());
    socket.once('error',()=>finish());
    socket.once('close',()=>resolve(false));
    socket.once('connect',()=>socket.write(`${key} ${process.pid}\n`));
    socket.once('data',data=>finish(data.toString()==='ok\n'));
  });
}

export async function revealFleet(dir:string,cwd:string,key:string){
  if(!dir || !path.isAbsolute(cwd) || !/^[a-f0-9]{20}$/.test(key))return false;
  const entries=await fs.readdir(dir);
  // Prefer the most specific open workspace, never an unrelated project.
  for(let folder=await fs.realpath(cwd);folder!==path.dirname(folder);folder=path.dirname(folder)){
    const hash=folderKey(folder);
    const candidates=entries.filter(name=>endpoint.exec(name)?.[1]===hash);
    for(const name of candidates)if(await sendHint(path.join(dir,name),key))return true;
  }
  return false;
}

export async function listenForFleet(
  dir:string, folder:string, accept:(key:string,pid:number)=>Promise<boolean>
){
  const hash=folderKey(await fs.realpath(folder));
  const address=path.join(dir,`fleet-${hash}-${process.pid}-${randomBytes(4).toString('hex')}.sock`);
  if(Buffer.byteLength(address)>103)throw new Error('Pioneer workspace socket path is too long.');
  let closed=false;
  const server=net.createServer(socket=>{
    socket.setTimeout(1500,()=>socket.destroy());
    socket.on('error',()=>socket.destroy());
    let line='';
    socket.on('data',chunk=>{
      line+=chunk.toString();
      if(line.length>32)return socket.destroy();
      if(!line.includes('\n'))return;
      socket.pause();
      const match=/^([a-f0-9]{20}) ([1-9]\d{0,8})\n$/.exec(line);
      if(!match || closed)return socket.destroy();
      void accept(match[1],Number(match[2])).then(ok=>{
        if(!closed && !socket.destroyed)socket.end(ok?'ok\n':'skip\n');
      },()=>socket.destroy());
    });
  });
  server.maxConnections=8;
  await new Promise<void>((resolve,reject)=>{
    server.once('error',reject);
    server.listen(address,()=>{server.unref();resolve();});
  });
  return {dispose(){closed=true;server.close();}};
}

type Session = {
  mode:string;cwd:string;
  sessionManager:{getSessionId():string;getSessionFile():string|undefined};
  ui:{notify:(text:string,level:string)=>void};
};

// Subscribe to the actual launch, not status refreshes or model text.
export function observeLaunches(pi, reveal:(ctx:Session)=>Promise<boolean>, viewing:()=>boolean){
  let current:Session|undefined;
  const seen=new Set<string>();
  let last=-Infinity;
  function reset(){
    current=undefined;
    last=-Infinity;
    seen.clear();
  }
  pi.on('session_start',(_event,ctx:Session)=>{
    reset();
    if(ctx.mode==='tui')current=ctx;
  });
  pi.on('session_shutdown',reset);
  async function started(event){
    const ctx=current;
    if(!ctx || typeof event?.id!=='string' || !event.id || seen.has(event.id))return;
    const id=ctx.sessionManager.getSessionId(),file=ctx.sessionManager.getSessionFile();
    if(!event.sessionId || (event.sessionId!==id && event.sessionId!==file))return;
    seen.add(event.id);
    if(seen.size>256)seen.delete(seen.values().next().value);
    const now=Date.now();
    if(now-last<3000 || viewing())return;
    last=now;
    let opened=false;
    try{opened=!!file && await reveal(ctx);}catch{ /* No local editor available. */ }
    if(!opened && current===ctx && ctx.sessionManager.getSessionId()===id && !viewing()){
      const command=process.env.SSH_CONNECTION || process.env.SSH_TTY?'/pioneer-graph web':'/pioneer-graph';
      ctx.ui.notify(`Swarm started · Open Fleet in your browser: ${command}`,'info');
    }
  }
  pi.events?.on('subagent:async-started',started);
  pi.on('tool_execution_update',(e,ctx)=>{
    const data=e.partialResult?.details;
    if(ctx?.mode==='tui' && e.toolName==='subagent' && Array.isArray(data?.progress) && data.progress.length>1)
      return started({id:data.runId || e.toolCallId,sessionId:ctx.sessionManager.getSessionId()});
  });
}
