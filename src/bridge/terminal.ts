'use strict';

// TUI companion plus the VS Code side of the handoff protocol.
// Each endpoint closes only its own writer. No shell commands or kill signals.
const {createHash,randomBytes} = require('node:crypto');
const fs = require('node:fs/promises');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const {setTimeout:delay} = require('node:timers/promises');

function identity(id,file) {
  return createHash('sha256').update(JSON.stringify([id,path.resolve(file)])).digest('hex').slice(0,20);
}

async function privateDir(home,create) {
  const dir = path.join(home,'.pi','vsc');
  if (create) await fs.mkdir(dir,{recursive:true,mode:0o700});
  const stat = await fs.lstat(dir);
  if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o077)) {
    throw new Error('Pi handoff requires a private, user-owned ~/.pi/vsc directory (0700).');
  }
  return dir;
}

function alive(pid) {
  try { process.kill(pid,0); return true; } // signal 0 only queries existence
  catch (error) { return error.code !== 'ESRCH'; }
}

async function owners(home = os.homedir(),kind = 'terminal') {
  const result = new Map();
  if (typeof process.getuid !== 'function') return result;
  let dir;
  try { dir = await privateDir(home,false); }
  catch (error) { if (error.code === 'ENOENT') return result; throw error; }
  for (const entry of await fs.readdir(dir,{withFileTypes:true})) {
    const prefix = kind === 'editor' ? 'v-' : '';
    if (!entry.name.startsWith(prefix)) continue;
    const match = /^([a-f0-9]{20})-([1-9]\d{0,8})-[a-f0-9]{8}\.sock$/.exec(entry.name.slice(prefix.length));
    if (!match || !entry.isSocket() || !alive(Number(match[2]))) continue;
    const key = match[1];
    if (!result.has(key)) result.set(key,[]);
    result.get(key).push({file:path.join(dir,entry.name),pid:Number(match[2])});
  }
  return result;
}

function ownerFor(index,row) {
  if (!row) return;
  const matches = index.get(identity(row.id,row.file)) || [];
  if (matches.length > 1) throw new Error('Multiple Pi clients own this session. Close the extra copies first.');
  return matches[0];
}

async function requestRelease(owner,row,ack) {
  const key = identity(row.id,row.file);
  const stat = await fs.lstat(owner.file);
  if (!stat.isSocket() || stat.uid !== process.getuid()) throw new Error('Invalid Pi handoff socket.');
  await new Promise<void>((resolve,reject)=>{
    const socket = net.createConnection(owner.file);
    const timer = setTimeout(()=>socket.destroy(new Error('Pi did not confirm shutdown. The session was not opened.')),12000);
    socket.setEncoding('utf8');
    socket.once('connect',()=>socket.write(`takeover ${key}\n`));
    let reply = '';
    socket.on('data',data=>{
      reply += data;
      if (reply.length > 512) socket.destroy(new Error('Invalid Pi handoff response.'));
    });
    socket.once('error',reject);
    socket.once('close',()=>{
      clearTimeout(timer);
      if (reply.trim() === `${ack} ${owner.pid}`) resolve();
      else reject(new Error(reply.trim() || 'The terminal did not confirm shutdown. Try again.'));
    });
  });
}

async function releaseTerminal(owner,row) {
  await requestRelease(owner,row,'quitting');
  // session_shutdown is the beginning of teardown, not proof of process
  // exit. Wait for the process to finish its other hooks and flush history.
  const deadline = Date.now()+10000;
  while (alive(owner.pid)) {
    if (Date.now() >= deadline) throw new Error('Pi is still exiting. No second writer was started.');
    await delay(80);
  }
}

// An editor endpoint belongs to the VS Code host, not to the child PID.
// Acknowledge only after the RPC child has exited and its lease is gone.
async function listenEditor(row,release,home = os.homedir()) {
  if (!row.file || typeof process.getuid !== 'function') return;
  const dir = await privateDir(home,true);
  const key = identity(row.id,row.file);
  const file = path.join(dir,`v-${key}-${process.pid}-${randomBytes(4).toString('hex')}.sock`);
  if (Buffer.byteLength(file)>103) throw new Error('Pi handoff socket path is too long.');
  let stopping = false;
  const server = net.createServer(socket=>{
    socket.on('error',()=>socket.destroy());
    socket.setTimeout(5000,()=>socket.destroy());
    socket.setEncoding('utf8');
    let input = '';
    async function receive(chunk) {
      input += chunk;
      if (input.length > 64) return socket.destroy();
      if (!input.includes('\n')) return;
      socket.off('data',receive);
      if (input !== `takeover ${key}\n` || !server.listening) return socket.end('Session changed.');
      if (stopping) return socket.end('Another handoff is already pending.');
      stopping = true;
      socket.setTimeout(0);
      try {
        await release(()=>!socket.destroyed && server.listening);
        socket.end(`released ${process.pid}\n`);
      } catch (error) {
        stopping = false;
        socket.end(String(error.message || 'Handoff declined.').slice(0,480));
      }
    }
    socket.on('data',receive);
  });
  await new Promise((resolve,reject)=>{
    server.once('error',reject);
    server.listen(file,resolve);
  });
  server.unref();
  return ()=>{if (server.listening) server.close();};
}

async function targetId(file) {
  const handle = await fs.open(file,'r');
  try {
    const buf = Buffer.alloc(32768);
    const {bytesRead} = await handle.read(buf,0,buf.length,0);
    const header = JSON.parse(buf.toString('utf8',0,bytesRead).split('\n',1)[0]);
    if (header.type !== 'session' || !header.id) throw new Error('Invalid session header.');
    return header.id;
  } finally { await handle.close(); }
}

function sameFile(a,b) {
  return a.ino === b.ino && a.size === b.size && a.mtimeMs === b.mtimeMs;
}

// /resume can cancel before Pi opens the file. At CLI startup Pi has already
// read it; a changed file then requires a fresh resume rather than stale input.
async function takeFromEditor(ctx,file:string,id?:string,home = os.homedir()) {
  const index = await owners(home,'editor');
  if (!index.size || !file) return;
  const before = await fs.lstat(file).catch(error=>{
    if (error.code !== 'ENOENT') throw error;
  });
  if (!before) return;
  if (!before.isFile()) throw new Error('Expected a local session file.');
  const row = {file,id:id || await targetId(file)};
  const owner = ownerFor(index,row);
  if (!owner) return;
  const ok = await ctx.ui.confirm('Take over from VS Code?',
    'Disconnect the idle VS Code agent and continue this session here? The editor will keep the history open.');
  if (!ok) throw new Error('Takeover cancelled. VS Code keeps the session.');
  const current = ownerFor(await owners(home,'editor'),row);
  if (current?.file !== owner.file || !sameFile(before,await fs.lstat(file))) {
    throw new Error('Session changed. Resume again to load its latest history.');
  }
  await requestRelease(owner,row,'released');
  if (id && !sameFile(before,await fs.lstat(file))) {
    throw new Error('Pi saved new history during shutdown. Resume again to load it.');
  }
  ctx.ui.notify('Session transferred from VS Code.','info');
}

function idleError(ctx) {
  if (!ctx.isIdle() || ctx.hasPendingMessages()) return 'Pi is busy or has queued messages. Retry when idle.';
  if (ctx.ui.getEditorText()?.length) return 'There is an unsent draft in Pi. Save or clear it first.';
}

function serve(socket,ctx,state) {
  socket.setTimeout(5000,()=>socket.destroy());
  socket.on('error',()=>socket.destroy());
  socket.setEncoding('utf8');
  let request = '';
  function receive(data) {
    request += data;
    if (request.length > 64) return socket.destroy();
    if (!request.includes('\n')) return;
    socket.off('data',receive);
    const sm = ctx.sessionManager;
    const file = sm.getSessionFile();
    const valid = ()=>state.open && !!file && sm.getSessionFile()===file &&
      identity(sm.getSessionId(),file)===state.key;
    if (!valid()) return socket.end('The active terminal session changed. Select it again in the dashboard.\n');
    if (request === 'probe\n') return socket.end(state.bridge ? 'Pi Bridge v1\n' : 'Pi Bridge unavailable\n');
    if (state.client) return socket.end('Another handoff is already pending.');
    if (request === `bridge ${state.key}\n`) {
      if (!state.bridge) return socket.end('Bridge unavailable. Reload the companion in Pi.\n');
      void state.bridge.connect(socket,ctx,valid).catch(()=>socket.destroy());
      return;
    }
    if (request !== `takeover ${state.key}\n`) return socket.end('Unknown Pi request.');
    if (state.bridge?.connected()) return socket.end('A live bridge is attached. Disconnect it first.');
    const reason = idleError(ctx);
    if (reason) return socket.end(reason);
    state.client = socket;
    socket.setTimeout(0);
    try {
      ctx.ui.notify('Session taken over by VS Code.','info');
      ctx.shutdown();
    }
    catch {
      state.client = undefined;
      socket.end('Pi could not begin graceful shutdown.');
    }
  }
  socket.on('data',receive);
}

// VS Code registers only a reveal listener. A hint must match a live Pi
// owner in the same private directory. No Bridge request or takeover.
async function listenForSwarm(folder:string,show:(key:string)=>boolean,home=os.homedir()) {
  const {listenForFleet}=require('./fleet-launch');
  return listenForFleet(await privateDir(home,true),folder,async(key:string,pid:number)=>{
    const matches=(await owners(home)).get(key);
    return matches?.length===1 && matches[0].pid===pid && show(key);
  });
}

function attach(pi) {
  let reviews;
  if (typeof process.getuid==='function' && pi.registerCommand) {
    reviews=require('./permission-link').permissionLink(pi);
  }
  // Resolve from the trusted companion, not the current project or cwd.
  // Failure to load the optional bridge must not prevent Pi from starting.
  const research=reviews ? require('../workspace/research-command').registerResearch(pi) : undefined;
  let bridge;
  try {
    const {createBridge} = require('./server');
    bridge = createBridge(pi,reviews,research);
  } catch { /* Older standalone installations still support handoff. */ }
  let state;
  if (reviews) {
    const graphOpen=require('../board/browser').registerGraph(pi,reviews,bridge?.questions);
    const workspaceOpen=require('../workspace/command').registerWorkspace(pi,bridge?.observe);
    const {observeLaunches,revealFleet}=require('./fleet-launch');
    observeLaunches(pi,async ctx=>{
      const entry=state;
      if(process.env.PIONEER_REVEAL_EDITOR!=='1' || !entry?.open)return false;
      const dir=await privateDir(os.homedir(),false);
      return state===entry && entry.open && revealFleet(dir,ctx.cwd,entry.key);
    },()=>graphOpen() || workspaceOpen() || bridge?.connected());
  }
  let blocked = false;
  pi.on('session_before_switch',async(event,ctx)=>{
    if (ctx.mode !== 'tui' || event.reason !== 'resume' || !event.targetSessionFile) return;
    try {
      await takeFromEditor(ctx,event.targetSessionFile);
    } catch (error) {
      ctx.ui.notify(error.message,'warning');
      return {cancel:true};
    }
  });
  pi.on('input',()=>{
    if (blocked) return {action:'handled'};
  });
  async function register(_event,ctx) {
    if (ctx.mode !== 'tui' || typeof process.getuid !== 'function' || state || blocked) return;
    const sm = ctx.sessionManager;
    const file = sm.getSessionFile();
    if (!file) return;
    const id = sm.getSessionId();
    const key = identity(id,file);
    try {
      await takeFromEditor(ctx,file,id);
    } catch (error) {
      // session_start cannot cancel a direct --session/--resume startup.
      // Exit this new TUI instead of leaving a second writer open.
      blocked = true;
      ctx.ui.notify(error.message,'warning');
      ctx.shutdown();
      return;
    }
    const entry:{key:string;open:boolean;bridge:typeof bridge;server?:import("node:net").Server} = {key,open:false,bridge};
    state = entry;
    try {
      const dir = await privateDir(os.homedir(),true);
      if (entry !== state) return;
      const name = `${key}-${process.pid}-${randomBytes(4).toString('hex')}.sock`;
      const address = path.join(dir,name);
      if (Buffer.byteLength(address)>103) throw new Error('Pi handoff socket path is too long.');
      const server = net.createServer(socket=>serve(socket,ctx,entry));
      entry.server = server;
      server.on('error',error=>{
        entry.open = false;
        ctx.ui.notify(`Pi handoff unavailable: ${error.message}`,'warning');
      });
      server.listen(address,()=>{
        if (state !== entry) {server.close();return;}
        entry.open = true;
        server.unref();
      });
    } catch (error) { ctx.ui.notify(`Pi handoff unavailable: ${error.message}`,'warning'); }
  }
  pi.on('session_start',register);
  pi.on('agent_settled',register);
  pi.on('session_shutdown',event=>{
    bridge?.dispose();
    const current = state;
    state = undefined;
    if (!current) return;
    current.open = false;
    current.server?.close();
    if (!current.client) return;
    current.client.end(event.reason === 'quit' ? `quitting ${process.pid}\n` : 'Pi switched sessions instead of quitting.');
  });
}

module.exports = attach;
Object.assign(module.exports,{identity,owners,ownerFor,releaseTerminal,idleError,listenEditor,takeFromEditor,listenForSwarm});
