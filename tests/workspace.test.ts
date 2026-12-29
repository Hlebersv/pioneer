'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const vm=require('node:vm');
const {startWorkspace}=require('../src/workspace/server');
const os=require('node:os');
const piBinary=path.join(os.homedir(),'.pi','agent','bin','pi');

async function fixture(t,options={}){
  // Keep the socket path independent of the checkout or unpacked release path.
  const root=await fs.mkdtemp(path.join(os.homedir(),'pioneer-test-'));
  const previous={HOME:process.env.HOME,PI_CODING_AGENT_DIR:process.env.PI_CODING_AGENT_DIR,TMPDIR:process.env.TMPDIR};
  const dir=path.join(root,'.pi','agent');
  Object.assign(process.env,{HOME:root,PI_CODING_AGENT_DIR:dir,TMPDIR:root});
  let server:{close:()=>Promise<void>;address:string;key:string};
  t.after(async()=>{
    await server?.close();
    for(const [name,value] of Object.entries(previous)) {
      if(value===undefined) delete process.env[name];else process.env[name]=value;
    }
    await fs.rm(root,{recursive:true,force:true,maxRetries:3});
  });
  const folder=path.join(dir,'sessions','--fixture--');
  await fs.mkdir(folder,{recursive:true});
  const file=path.join(folder,'fixture.jsonl');
  const entries=[{type:'session',id:'fixture',cwd:root},{type:'message',id:'m1',parentId:null,message:{role:'user',content:'Offline workspace test'}},
    {type:'message',id:'m2',parentId:'m1',message:{role:'assistant',content:[{type:'text',text:'Hi there'}]}}];
  await fs.writeFile(file,entries.map(e=>JSON.stringify(e)).concat('').join('\n'));
  const runs=path.join(root,`pi-subagents-uid-${process.getuid()}`,'async-subagent-runs','run');
  await fs.mkdir(runs,{recursive:true});
  await fs.writeFile(path.join(runs,'status.json'),JSON.stringify({sessionId:file,runId:'demo',mode:'single',state:'completed',agent:'Test agent',startedAt:1,finalOutput:'Agent reply'}));
  server=await startWorkspace({port:0,cwd:root,...options});
  const signal=AbortSignal.timeout(8000);
  const {origin}=new URL(server.address);
  const post=(route,key,payload={},from=origin)=>fetch(`${origin}/${route}`,{method:'POST',signal,
    headers:{origin:from,authorization:`Bearer ${key}`,'content-type':'application/json'},body:JSON.stringify(payload)});
  const login=async()=> (await (await post('login',server.key)).json()).ticket;
  const ticket=await login();
  async function connect(){
    const response=await post('events',ticket);
    assert.equal(response.status,200);
    let buffer='';const decoder=new TextDecoder(),reader=response.body.getReader();
    async function until(predicate){
      for(;;){
        if(!buffer.includes('\n')){
          const {value,done}=await reader.read();assert.equal(done,false,'event stream disconnected');
          buffer+=decoder.decode(value,{stream:true});continue;
        }
        const newline=buffer.indexOf('\n');
        const frame=JSON.parse(buffer.slice(0,newline));buffer=buffer.slice(newline+1);
        if(frame.error) throw new Error(frame.notice);
        if(predicate(frame))return frame;
      }
    }
    const channel=(await until(f=>f.connected)).connected;
    async function send(message,action='chat',session='fixture'){
      const res=await post('workspace',ticket,{channel,action,message,session});
      const result=await res.json();
      if(!res.ok) throw new Error(result.error);
      return result.data;
    }
    return {until,send,cancel:()=>reader.cancel()};
  }
  return {root,dir,server,origin,post,login,ticket,connect};
}

async function enter(connection){
  const {send,until}=connection;
  await send({type:'ready'});
  const {dialog}=await until(f=>f.dialog);
  assert.equal(dialog.action,'Open workspace');
  await send({requestId:dialog.requestId,value:true},'dialog');
  return until(f=>f.sessions);
}

test('terminal public text streams on the authorized Web channel before Connect, with no control rights',async t=>{
  const {EventEmitter}=require('node:events');
  const {createBridge}=require('../src/bridge/server');
  const pi=new EventEmitter();
  pi.events=new EventEmitter();
  const bridge=createBridge(pi,undefined);
  t.after(()=>bridge.dispose());
  const ctx={mode:'tui',sessionManager:{getSessionId:()=>'fixture'}};
  const {connect}=await fixture(t,{preferredSession:'fixture',observe:bridge.observe});
  const c=await connect();
  const initial=await enter(c);
  assert.equal(initial.watching,true);
  assert.equal(initial.sessions.find(s=>s.id==='fixture').managed,false);
  const state=await c.send({action:'state',watch:true},'board');
  assert.equal(state.connected,false);
  await assert.rejects(c.send({action:'message',text:'not authorized'},'board'),/Connect/);
  const emit=(type,delta)=>pi.emit('message_update',{type:'message_update',assistantMessageEvent:{type,delta}},ctx);
  const samples:number[]=[];
  const count=process.env.PIONEER_BENCH?100:4;
  for(let i=0;i<count;i++){
    const start=performance.now();
    emit('text_delta','x');
    const frame=await c.until(frame=>frame.stream || frame.partial);
    samples.push(performance.now()-start);
    assert.deepEqual(frame,{stream:true,id:'fixture',offset:i,delta:'x'});
  }
  samples.sort((a,b)=>a-b);
  const ms=p=>samples[Math.ceil(count*p)-1].toFixed(2);
  t.diagnostic(`Terminal event → loopback HTTP reader (${count} samples): p50 ${ms(.5)} ms, p99 ${ms(.99)} ms`);
  emit('thinking_delta','not public');
  const status=await c.until(f=>f.activity?.length);
  assert.doesNotMatch(JSON.stringify(status),/not public/);
  pi.emit('message_end',{type:'message_end',message:{role:'assistant'}},ctx);
  await c.until(f=>f.sessions && f.partial==='');
});

test('workspace: no separate terminal endpoint, even with an authorized channel',async t=>{
  const {connect,origin}=await fixture(t);
  const c=await connect();
  await enter(c);
  await assert.rejects(c.send({type:'open',cols:80,rows:24},'terminal'),/Unknown workspace action/);
  const html=await (await fetch(origin)).text();
  assert.ok(!html.includes('.xterm-screen'));
});

test('Fleet subscription delivers revisioned changes on the authorized session stream',async t=>{
  const {connect,root}=await fixture(t);
  const c=await connect();
  await enter(c);
  const board=await c.send({action:'state',watch:true},'board');
  assert.equal(typeof board.boardRevision,'number');
  const dir=path.join(root,`pi-subagents-uid-${process.getuid()}`,'async-subagent-runs','run');
  const file=path.join(dir,'status.json');
  const record=JSON.parse(await fs.readFile(file,'utf8'));
  await fs.writeFile(file,JSON.stringify({...record,finalOutput:'Updated result',lastUpdate:Date.now()}));
  const frame=await c.until(f=>f.boardPatch && f.patch.nodes);
  assert.equal(frame.id,'fixture');
  assert.equal(frame.base,board.boardRevision);
  assert.ok(frame.revision>frame.base);
  assert.equal(frame.patch.nodes[0].outputPreview.text,'Updated result');
  assert.equal(frame.patch.owner,undefined);
  assert.equal(frame.patch.chat,undefined);
});

test('an active journal pushes public child text and clears it on the final message',async t=>{
  const {connect,root}=await fixture(t);
  const dir=path.join(root,`pi-subagents-uid-${process.getuid()}`,'async-subagent-runs','run');
  const file=path.join(dir,'status.json');
  const record=JSON.parse(await fs.readFile(file,'utf8'));
  await fs.writeFile(file,JSON.stringify({...record,pid:process.pid,state:'running',finalOutput:undefined}));
  const c=await connect();
  await enter(c);
  const board=await c.send({action:'state',watch:true},'board');
  const event=(type,delta,redacted=false)=>({type:'message_update',assistantMessageEvent:{type,delta,redacted}});
  const append=async events=>fs.appendFile(path.join(dir,'events.jsonl'),events.map(e=>JSON.stringify({
    subagentRunId:'demo',subagentStepIndex:0,subagentSource:'child',...e
  })).concat('').join('\n'));
  await append([event('thinking_delta','never display'),event('text_delta','private token',true),
    event('text_delta','Public '),event('text_delta','text')]);
  const next=await c.until(frame=>frame.boardPatch && frame.patch.nodes?.[0]?.writing);
  assert.equal(next.base,board.boardRevision);
  assert.equal(next.patch.nodes[0].writing,'Public text');
  assert.doesNotMatch(JSON.stringify(next),/never display|private token/);
  await append([{type:'message_end',message:{role:'assistant',content:'Public text',stopReason:'stop'}}]);
  const final=await c.until(frame=>frame.boardPatch && frame.patch.feed?.length);
  assert.equal(final.patch.nodes[0].writing,undefined);
  const child=final.patch.nodes[0].key;
  assert.deepEqual(final.patch.feed.filter(item=>item.key===child).map(item=>item.body),['Public text']);
  assert.deepEqual(final.patch.feed.filter(item=>item.key==='main'),board.feed);

  const call={toolCallId:'test-call',toolName:'bash'};
  await append([{...call,type:'tool_execution_start',args:{command:'test'}},
    {...call,type:'tool_execution_update',partialResult:{content:[
      {type:'text',text:'Step 1 token=hidden-value'},{type:'text',text:'hidden-block',redacted:true}
    ]}}]);
  const running=await c.until(frame=>frame.boardPatch && frame.patch.nodes?.[0]?.liveTools);
  assert.deepEqual(running.patch.nodes[0].liveTools,[{name:'bash',output:'Step 1 token=[redacted]'}]);
  assert.doesNotMatch(JSON.stringify(running),/hidden-value|hidden-block/);
  await append([{...call,type:'tool_execution_end',isError:false,result:{content:'Step 2'}}]);
  const done=await c.until(frame=>frame.boardPatch && frame.patch.nodes);
  assert.equal(done.patch.nodes[0].liveTools,undefined);
});

test('workspace: Outputs lists the selected agent and opens its recorded result',async t=>{
  const {connect}=await fixture(t);
  const c=await connect();
  const {selected}=await enter(c);
  await c.send({type:'outputs',id:selected});
  const {dialog}=await c.until(f=>f.dialog?.kind==='pick');
  assert.equal(dialog.title,'Subagent outputs');
  assert.deepEqual(dialog.items,['Test agent · completed']);
  await c.send({requestId:dialog.requestId,value:0},'dialog');
  const {preview}=await c.until(f=>f.preview);
  assert.deepEqual(preview,{title:'Test agent',text:'Agent reply'});
});

test('workspace: Outputs reports an empty session rather than silently ignoring a click',async t=>{
  const {root,connect}=await fixture(t);
  await fs.unlink(path.join(root,`pi-subagents-uid-${process.getuid()}`,'async-subagent-runs','run','status.json'));
  const c=await connect();
  const {selected}=await enter(c);
  await c.send({type:'outputs',id:selected});
  const {notice}=await c.until(f=>f.notice);
  assert.equal(notice,'No recorded subagent outputs yet.');
});

test('workspace: switching sessions while reading outputs discards the old picker',async()=>{
  const {Board}=require('../src/workspace/board');
  const app={selected:'one',ui:{showQuickPick:()=>assert.fail('stale picker')}};
  const board=new Board(app);
  board.messages=[];
  board.current={id:'one',reader:{read:async()=>{
    app.selected='two';
    board.current={id:'two'};
    return [{key:'old',title:'Previous agent',status:'completed'}];
  }}};
  await board.outputs();
});

test('workspace: private HTML shell, authenticated event stream, active session and board, reconnect and logout',async t=>{
  const {server,origin,post,login,ticket,connect}=await fixture(t);
  const html=await (await fetch(origin)).text();
  assert.ok(!html.includes(server.key) && !html.includes('Offline workspace test'));
  for(const [,js] of html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)) new vm.Script(js);
  assert.equal((await post('events',server.key)).status,401);
  assert.equal((await post('events',ticket,{},'https://example.com')).status,403);
  const c=await connect();
  assert.equal((await post('events',await login())).status,409);
  await assert.rejects(c.send({action:'state'},'board'),/Open the workspace/);
  const state=await enter(c);
  assert.equal(state.selected,'fixture');
  assert.equal(state.chat.at(-1).text,'Hi there');
  const board=await c.send({action:'state'},'board');
  assert.equal(board.nodes[0].title,'Test agent');
  const result=await c.send({action:'artifact',key:board.nodes[0].key,file:board.nodes[0].artifacts[0].key},'board');
  assert.equal(result.text,'Agent reply');
  await assert.rejects(c.send({action:'state'},'board','other'),/Select a session/);
  await c.send({type:'add',id:'fixture'});
  const {dialog}=await c.until(f=>f.dialog);
  await c.send({requestId:dialog.requestId,value:'Review docs'},'dialog');
  await c.until(f=>f.sessions?.[0]?.tasks?.[0]?.title==='Review docs');
  const again=await connect();
  const latest=await again.until(f=>f.sessions);
  assert.equal(latest.sessions[0].tasks[0].title,'Review docs');
  await assert.rejects(c.send({type:'select',id:'fixture'}),/connection changed/);
  await post('logout',ticket);
  assert.equal((await post('events',ticket)).status,401);
});

const terminal = String.raw`
import os, pty, sys, select, time, fcntl, termios, struct
pid, master = pty.fork()
if pid == 0:
    fcntl.ioctl(0,termios.TIOCSWINSZ,struct.pack("HHHH",36,120,0,0))
    os.execv(sys.argv[1], sys.argv[1:])
deadline = time.monotonic() + 22
while time.monotonic() < deadline:
    ready, _, _ = select.select([master,0], [], [], 1)
    if 0 in ready:
        data = os.read(0,1024)
        if not data:
            break
        os.write(master,data)
    if master in ready:
        try:
            part = os.read(master,65536)
        except OSError:
            break
        if not part:
            break
        os.write(1, part)
os.close(master)
_, status = os.waitpid(pid,0)
sys.exit(os.waitstatus_to_exitcode(status))
`;

test('a clean Pi package registers workspace and research commands before and after /reload without dev dependencies',async t=>{
  if(!process.env.PIONEER_SMOKE)return t.skip('Set PIONEER_SMOKE=1 to run against installed Pi.');
  const {spawn}=require('node:child_process');
  const {once}=require('node:events');
  const {stripVTControlCharacters}=require('node:util');
  const root=await fs.mkdtemp(path.join(os.homedir(),'pd-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true,maxRetries:3}));
  const pkg=path.join(root,'pioneer');
  const agentDir=path.join(root,'.pi','agent');
  const ext=path.join(agentDir,'extensions');
  await fs.mkdir(ext,{recursive:true});
  const manifest=require('../package.json');
  for(const name of ['package.json',...manifest.files]){
    const target=path.join(pkg,name);
    await fs.mkdir(path.dirname(target),{recursive:true});
    await fs.cp(path.resolve(__dirname,'..',name),target,{recursive:true});
  }
  await fs.writeFile(path.join(agentDir,'settings.json'),JSON.stringify({packages:[pkg]}));
  await fs.writeFile(path.join(ext,'fixture.ts'),`module.exports=pi=>{
    pi.on('session_start',event=>{
      const commands=pi.getCommands().filter(c=>['artifacts','pioneer','pioneer-graph','research'].includes(c.name)).map(c=>c.name).sort();
      require('node:fs').writeFileSync(require('node:path').join(process.env.HOME,event.reason+'.json'),JSON.stringify(commands));
    });
  };`);
  const signal=AbortSignal.timeout(12000);
  const marker=require('node:fs').watch(root);
  const ready=new Promise<void>((resolve,reject)=>{
    marker.on('change',(_,file)=>{if(file==='startup.json')resolve();});
    signal.addEventListener('abort',()=>reject(new Error('Missing startup event')),{once:true});
  });
  // Ignore all project-local resources. Only the isolated user package should load.
  const proc=spawn('python3',['-c',terminal,piBinary,'--no-approve','--no-mcp','--no-context-files','--no-prompt-templates','--no-builtin-tools'],
    {cwd:root,env:{PATH:process.env.PATH,HOME:root,PI_CODING_AGENT_DIR:agentDir,PI_OFFLINE:'1',TMPDIR:root,TERM:'xterm-256color',LANG:'en_US.UTF-8'}});
  const done=once(proc,'close');
  proc.stderr.resume();
  let output='';
  proc.stdout.setEncoding('utf8');
  proc.stdout.on('data',chunk=>{output=(output+chunk).slice(-20000);});
  async function screen(text:string){
    while(!stripVTControlCharacters(output).includes(text))await once(proc.stdout,'data',{signal});
    output='';
  }
  try{
    await ready;
    proc.stdin.write('/reload\r');
    await screen('Reloaded keybindings');
    for(const phase of ['startup','reload']){
      const commands=JSON.parse(await fs.readFile(path.join(root,`${phase}.json`),'utf8'));
      assert.deepEqual(commands,['artifacts','pioneer','pioneer-graph','research']);
    }
    proc.stdin.write('/pioneer\r');
    await screen('Enable interactive web workspace?');
    proc.stdin.write('\x1b');
  }catch(error){
    t.diagnostic(stripVTControlCharacters(output).slice(-600));throw error;
  }finally{marker.close();proc.stdin.end();await done;}
});

test('closing the Web stream hands current and later reviews back to Pi until reconnect',async t=>{
  const {root,dir,connect}=await fixture(t);
  const {identity}=require('../src/bridge/terminal');
  const {once}=require('node:events');
  const id='fixture',file=path.join(dir,'sessions','--fixture--','fixture.jsonl');
  const folder=path.join(root,'.pi','vsc');
  await fs.mkdir(folder,{recursive:true,mode:0o700});
  const signal=AbortSignal.timeout(6000);
  let post:(frame:Wire)=>void;
  const server=require('node:net').createServer(socket=>{
    post=frame=>socket.write(`${JSON.stringify(frame)}\n`);
    require('node:readline').createInterface({input:socket}).on('line',line=>{
      if(line.startsWith('bridge '))return post({type:'connected',version:1,pid:process.pid,file,sessionId:id,
        capabilities:['stream.v1','review-display.v1']});
      const req=JSON.parse(line);
      if(req.type==='review_unavailable'){
        post({type:'review'});
        server.emit('deferred');
      }
      post({type:'response',id:req.id,success:true,data:{}});
    });
  });
  t.after(()=>server.close());
  server.listen(path.join(folder,`${identity(id,file)}-${process.pid}-abcdef12.sock`));
  await once(server,'listening',{signal});
  const c=await connect();
  await enter(c);
  await c.send({type:'resume',id});
  await c.until(f=>f.sessions?.some(s=>s.id===id && s.bridge));
  const review=nonce=>post({type:'review',review:{nonce,requestId:nonce,agent:'Main',tool:'read',body:'fixture'}});
  review('first');
  await c.until(f=>f.permission?.nonce==='first');
  const first=once(server,'deferred',{signal});
  await c.cancel();
  await first;
  const offline=once(server,'deferred',{signal});
  review('offline');
  await offline;
  const back=await connect();
  await back.until(f=>f.sessions?.some(s=>s.id===id && s.bridge));
  review('back');
  await back.until(f=>f.permission?.nonce==='back');
});

test('workspace joins the original offline terminal over Bridge, renames and detaches without a second writer',async t=>{
  if(!process.env.PIONEER_SMOKE) return t.skip('Set PIONEER_SMOKE=1 to run against installed Pi.');
  const {spawn}=require('node:child_process');
  const {once}=require('node:events');
  const {watch}=require('node:fs');
  const {randomUUID}=require('node:crypto');
  const {root,dir,connect}=await fixture(t);
  const id=randomUUID(),timestamp=new Date().toISOString();
  const folder=path.join(dir,'sessions',`--${root.slice(1).replaceAll('/','-')}--`);
  await fs.mkdir(folder,{recursive:true});
  const file=path.join(folder,`${timestamp.replace(/[:.]/g,'-')}_${id}.jsonl`);
  await fs.writeFile(file,[{type:'session',version:3,id,timestamp,cwd:root},
    {type:'message',id:'deadbeef',parentId:null,timestamp,message:{role:'user',content:[{type:'text',text:'Session probe'}],timestamp:Date.now()}}]
    .map(e=>JSON.stringify(e)).concat('').join('\n'));
  const ipc=path.join(root,'.pi','vsc');
  await fs.mkdir(ipc,{recursive:true,mode:0o700});
  const events=watch(ipc);
  const signal=AbortSignal.timeout(7000);
  const ready=new Promise<void>((resolve,reject)=>{
    const names=[];
    events.on('change',(_,name)=>{
      names.push(name);
      if(name?.endsWith('.sock')) resolve();
    });
    signal.addEventListener('abort',()=>reject(new Error(`Missing terminal socket: ${names.join(', ')}`)),{once:true});
  });
  const entry=path.resolve(__dirname,'../src/index.ts');
  const proc=spawn('python3',['-c',terminal,piBinary,'--session',file,'-e',entry,'--no-approve','--no-mcp','--no-context-files','--no-skills','--no-prompt-templates','--no-builtin-tools'],
    {cwd:root,env:{PATH:process.env.PATH,HOME:root,PI_CODING_AGENT_DIR:dir,PI_OFFLINE:'1',TMPDIR:root,TERM:'xterm-256color',LANG:'en_US.UTF-8'}});
  const done=once(proc,'close');
  let output='',approved=false;
  proc.stdout.on('data',data=>{
    output=(output+data).slice(-6000);
    if(!approved && output.includes('Connect Pioneer?')){approved=true;proc.stdin.write('\r');}
  });
  proc.stderr.resume();
  try {
    await ready.catch(error=>{
      t.diagnostic(require('node:util').stripVTControlCharacters(output).replace(/\s+/g,' ').slice(-700));
      throw error;
    });
    const c=await connect();
    let state=await enter(c);
    if(!state.sessions.some(s=>s.id===id && s.terminal)) state=await c.until(f=>f.sessions?.some(s=>s.id===id && s.terminal));
    const {owners,identity}=require('../src/bridge/terminal');
    const expected=identity(id,file);
    assert.ok(state.sessions.find(s=>s.id===id)?.terminal,JSON.stringify({found:state.sessions.some(s=>s.id===id),expected,known:[...(await owners(root)).keys()],issue:state.issue}));
    if(state.selected!==id) {await c.send({type:'select',id});await c.until(f=>f.selected===id);}
    await c.send({type:'resume',id});
    await c.until(f=>f.sessions?.some(s=>s.id===id && s.bridge));
    assert.equal(approved,true);
    await c.send({type:'send',id,message:'/name Web bridge'});
    await c.until(f=>f.sessions?.some(s=>s.id===id && s.title==='Web bridge'));
    await c.send({type:'disconnect',id});
    await c.until(f=>f.sessions?.some(s=>s.id===id && !s.bridge));
    assert.equal(proc.exitCode,null);
  } finally {events.close();proc.stdin.end();await done;}
});

test('Web /research uses the installed Pi model API and private Fleet channel without an inference service',async t=>{
  if(!process.env.PIONEER_SMOKE)return t.skip('Requires installed Pi.');
  const {root,dir,connect}=await fixture(t);
  const old=process.env.PI_OFFLINE;
  process.env.PI_OFFLINE='1';
  t.after(()=>{if(old===undefined)delete process.env.PI_OFFLINE;else process.env.PI_OFFLINE=old;});
  await fs.mkdir(path.join(dir,'bin'));
  await fs.symlink(piBinary,path.join(dir,'bin','pi'));
  await fs.mkdir(path.join(dir,'extensions'));
  await fs.writeFile(path.join(dir,'settings.json'),JSON.stringify({defaultProvider:'fixture',defaultModel:'offline'}));
  await fs.writeFile(path.join(dir,'extensions','investigation.ts'),`
    import {createAssistantMessageEventStream} from '@earendil-works/pi-ai';
    export default function install(pi){
      let id;
      pi.on('session_start',(_,ctx)=>{id=ctx.sessionManager.getSessionId();});
      pi.events.on('subagents:rpc:v1:request',({method,requestId})=>{
        const data=method==='ping'?{session:{sessionId:id},methods:['spawn']}:{details:{runId:'demo-research'}};
        pi.events.emit('subagents:rpc:v1:reply:'+requestId,{requestId,version:1,success:true,data});
        if(method==='spawn')pi.events.emit('subagent:async-complete',{runId:'demo-research',summary:'Result X'});
      });
      pi.registerProvider('fixture',{
        api:'fixture-api',apiKey:'fixture',baseUrl:'http://127.0.0.1:1',
        models:[{id:'offline',name:'Offline',reasoning:false,input:['text'],
          cost:{input:0,output:0,cacheRead:0,cacheWrite:0},contextWindow:32000,maxTokens:4000}],
        streamSimple(model,context){
          const stream=createAssistantMessageEventStream();
          // Pi can normalize the system prompt into a transcript message.
          const input=JSON.stringify(context);
          const text=input.includes('# Swarm Director') && input.includes('Result X')?'Inspect result X':JSON.stringify({
            criterion:'Compare accuracy',lanes:[{model:'fixture/offline',agent:'reviewer',focus:'Check samples'}]
          });
          const message={role:'assistant',content:[{type:'text',text}],api:model.api,provider:model.provider,model:model.id,
            timestamp:Date.now(),stopReason:'stop',usage:{input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}}};
          stream.push({type:'start',partial:message});
          stream.push({type:'done',reason:'stop',message});stream.end();return stream;
        }
      });
    }`);
  const c=await connect();await enter(c);
  await c.send({type:'new'});await c.until(f=>f.newSession==='open');
  await c.send({type:'newSession',action:'start',folder:root});
  const {id}=await c.until(f=>f.newSession==='created');
  await c.send({type:'send',id,message:'/research Explain accuracy'});
  const {dialog}=await c.until(f=>f.dialog);
  assert.match(dialog.description,/Check samples/);
  await c.send({requestId:dialog.requestId,value:true},'dialog');
  let fleet=false,report=false;
  await c.until(f=>{
    fleet ||= !!f.openBoard;
    report ||= !!f.chat?.some(row=>row.text?.includes('Inspect result X'));
    return fleet && report;
  });
});

test('workspace: installed offline Pi starts a new session and resolves a safe local command',async t=>{
  if(!process.env.PIONEER_SMOKE) return t.skip('Set PIONEER_SMOKE=1 to run against installed Pi.');
  const {root,dir,connect}=await fixture(t);
  const bin=path.join(dir,'bin');
  await fs.mkdir(bin);
  await fs.symlink(piBinary,path.join(bin,'pi'));
  const prev=process.env.PI_OFFLINE;
  process.env.PI_OFFLINE='1';
  t.after(()=>{if(prev===undefined) delete process.env.PI_OFFLINE;else process.env.PI_OFFLINE=prev;});
  const c=await connect();await enter(c);
  await c.send({type:'new'});
  await c.until(f=>f.newSession==='open');
  await c.send({type:'newSession',action:'start',folder:root,name:'Browser smoke test'});
  const creation=await c.until(f=>['created','error'].includes(f.newSession));
  assert.equal(creation.newSession,'created',creation.message);
  const id=creation.id;
  await c.send({type:'send',id,message:'/name'});
  const preview=await c.until(f=>f.preview);
  assert.match(preview.preview.text,/Browser smoke test/);
  await c.send({type:'close',id});
});

test('installed RPC: new Web session presents a real permission gate and one rpiv form',async t=>{
  if(!process.env.PIONEER_SMOKE)return t.skip('Requires installed Pi and optional plugins.');
  const modules=path.join(os.homedir(),'.pi','agent','npm','node_modules');
  const ask=path.join(modules,'@juicesharp','rpiv-ask-user-question','ask-user-question.ts');
  const gate=path.join(modules,'@gotgenes','pi-permission-system','src','index.ts');
  if(![ask,gate].every(p=>require('node:fs').existsSync(p)))return t.skip('Optional plugins absent.');
  const {root,dir,connect}=await fixture(t);
  const old=process.env.PI_OFFLINE;
  process.env.PI_OFFLINE='1';
  t.after(()=>{if(old===undefined)delete process.env.PI_OFFLINE;else process.env.PI_OFFLINE=old;});
  for(const name of ['npm','bin','extensions/pi-permission-system'])await fs.mkdir(path.join(dir,name),{recursive:true});
  await fs.symlink(piBinary,path.join(dir,'bin','pi'));
  await fs.symlink(modules,path.join(dir,'npm','node_modules'),'dir');
  await fs.writeFile(path.join(dir,'extensions/pi-permission-system/config.json'),JSON.stringify({
    authorizerChain:['pi-desk'],permission:{ask_user_question:'ask'}
  }));
  await fs.writeFile(path.join(dir,'settings.json'),JSON.stringify({defaultProvider:'pioneer-offline',defaultModel:'test'}));
  await fs.writeFile(path.join(dir,'extensions','test.ts'),`
    import install from ${JSON.stringify(gate)};
    import {registerAskUserQuestionTool} from ${JSON.stringify(ask)};
    import {createAssistantMessageEventStream} from '@earendil-works/pi-ai';
    export default function fixture(pi){
      install(pi);
      registerAskUserQuestionTool(pi);
      let turn=0;
      pi.registerProvider('pioneer-offline',{
        api:'offline-api',apiKey:'fixture',baseUrl:'http://127.0.0.1:1',
        models:[{id:'test',name:'Offline',reasoning:false,input:['text'],
          cost:{input:0,output:0,cacheRead:0,cacheWrite:0},contextWindow:32000,maxTokens:4000}],
        streamSimple(model,context){
          const stream=createAssistantMessageEventStream();
          const options=[{label:'Alpha',description:'First'},{label:'Beta',description:'Second'}];
          const questions=[{header:'Pick',question:'Which?',options},{header:'Checks',question:'Select tests',options,multiSelect:true},
            {header:'Other',question:'Anything else?',options}];
          const result=JSON.stringify(context.messages.at(-1));
          const content=turn++===0 ? {type:'toolCall',name:'ask_user_question',id:'ask-1',arguments:{questions}}:
            {type:'text',text:['Beta','Alpha','Extra','note'].every(s=>result.includes(s))?'All answers received':'Answers missing'};
          const msg={role:'assistant',content:[content],api:model.api,provider:model.provider,model:model.id,
            timestamp:Date.now(),stopReason:content.type==='toolCall'?'toolUse':'stop',
            usage:{input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}}};
          stream.push({type:'start',partial:msg});
          stream.push({type:'done',reason:msg.stopReason,message:msg});
          stream.end();return stream;
        }
      });
    }`);
  const c=await connect();await enter(c);
  await c.send({type:'new'});await c.until(f=>f.newSession==='open');
  await c.send({type:'newSession',action:'start',folder:root});
  const created=await c.until(f=>['created','error'].includes(f.newSession));
  assert.equal(created.newSession,'created',created.message);
  const {id}=created;
  await c.send({type:'send',id,message:'Ask fixture'});
  const check=await c.until(f=>f.permission || f.dialog || f.notice || f.chat?.some(m=>m.role==='assistant'));
  assert.ok(check.permission,JSON.stringify(check.dialog || check.notice || check.chat).slice(0,600));
  const {nonce,requestId}=check.permission;
  await c.send({type:'reviewDecision',id,nonce,requestId,verdict:'allow'});
  const form=await c.until(f=>f.questions?.length || f.dialog || f.notice || f.chat?.some(m=>m.role==='assistant'));
  assert.ok(form.questions?.length,JSON.stringify(form.dialog || form.notice || form.chat).slice(0,600));
  const item=form.questions[0];
  assert.equal(item.questions.length,3);
  const board=await c.send({action:'state'},'board',id);
  assert.equal(board.questions[0].nonce,item.nonce);
  await c.send({action:'answer',toolCallId:item.toolCallId,nonce:item.nonce,answers:[
    {questionIndex:0,optionIndexes:[1]},{questionIndex:1,optionIndexes:[0],text:'Extra'},{questionIndex:2,text:'note'}
  ]},'board',id);
  const result=await c.until(f=>f.dialog || f.chat?.some(m=>m.role==='assistant'));
  assert.equal(result.chat?.findLast(m=>m.role==='assistant')?.text,'All answers received');
  assert.equal(result.questions.length,0);
});

test('workspace: isolated RPC process and web dialogs for a new chat, tool, model and stream',async t=>{
  const {root,dir,connect}=await fixture(t);
  const bin=path.join(dir,'bin');await fs.mkdir(bin);
  await fs.writeFile(path.join(bin,'pi'),`#!/usr/bin/env node
const send=x=>console.log(JSON.stringify(x));
const readline=require('node:readline').createInterface({input:process.stdin});
let model='local';
readline.on('line',line=>{
 const m=JSON.parse(line);
 const reply=data=>send({type:'response',success:true,id:m.id,data});
 if(m.type==='get_state')return reply({sessionId:'new-id',model:{id:model}});
 if(m.type==='get_available_models') return reply({models:[{provider:'demo',id:'other'}]});
 if(m.type==='set_model')model=m.modelId;
 if(m.type==='prompt') {
  send({type:'agent_start'});
  send({type:'message_update',assistantMessageEvent:{type:'text_delta',delta:'Streaming'}});
  send({type:'extension_ui_request',id:'test',method:'confirm',title:'Demo action',message:'Continue?'});
  setTimeout(()=>send({type:'queue_update',steering:['One','Two'],followUp:['Later']}),40);
 }
 if(m.type==='extension_ui_response') {
  send({type:'message_end',message:{role:'assistant',content:[{type:'text',text:m.confirmed?'Allowed':'Declined'}]}});
  send({type:'agent_settled'});
 }
 reply({commands:[],models:[]});
});`,{mode:0o700});
  const c=await connect();await enter(c);
  await c.send({type:'new'});
  await c.until(f=>f.newSession==='open');
  await c.send({type:'newSession',action:'start',folder:root});
  await c.until(f=>f.selected==='new-id');
  await c.send({type:'model',id:'new-id'});
  const choice=await c.until(f=>f.dialog?.kind==='pick');
  await c.send({requestId:choice.dialog.requestId,value:0},'dialog');
  await c.until(f=>f.sessions?.some(s=>s.id==='new-id' && s.model==='other'));
  await c.send({type:'send',id:'new-id',message:'Hello'});
  const prompt=await c.until(f=>f.dialog?.kind==='confirm');
  // The text can be batched into a snapshot or delivered as a delta.
  await c.until(f=>f.partial==='Streaming' || (f.stream && f.delta==='Streaming'));
  const queued=await c.until(f=>f.queue?.count===3);
  assert.deepEqual(queued.queue.rows.map(row=>row.text),['One','Two','Later']);
  const board=await c.send({action:'state'},'board','new-id');
  assert.deepEqual(board.queue,queued.queue);
  await c.send({requestId:prompt.dialog.requestId,value:false},'dialog');
  const completed=await c.until(f=>f.chat?.at(-1)?.text==='Declined');
  assert.equal(completed.selected,'new-id');
  assert.equal(completed.queue,undefined);
});
