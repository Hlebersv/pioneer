'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const path=require('node:path');
const fs=require('node:fs/promises');
const {boardLibrary}=require('../src/board/data');
const {conversation}=require('../src/board/control');
const {runReader,serveGraph}=require('../src/board/browser');

const messages=[{role:'assistant',content:[{type:'thinking',thinking:'private'},
  {type:'toolCall',name:'write',id:'w',arguments:{path:'report.md',content:'Report text'}},
  {type:'toolCall',name:'edit',id:'e',arguments:{path:'note.txt',edits:[{oldText:'before',newText:'after'}]}}]},
  {role:'toolResult',toolCallId:'w',isError:false},{role:'toolResult',toolCallId:'e',isError:false}];

test('foreground receipts: project only successful snapshots, diffs and agent output',()=>{
  const library=boardLibrary();
  const agent={agent:'Reviewer',messages,finalOutput:'Done'};
  const [group]=library.project([{message:{role:'toolResult',toolName:'subagent',toolCallId:'a',details:{results:[agent]}}}]);
  assert.deepEqual(group.artifacts.map(f=>f.type),['Write snapshot','Diff','Final output','Command','Command']);
  assert.equal(library.read(group.artifacts[1].key).text,'- before\n+ after');
  assert.doesNotMatch(JSON.stringify(group),/Report text|private/);
  library.project([]);
  assert.equal(library.read(group.artifacts[1].key,()=>null),null);
});
test('journal indexes files before the previous 512 KiB cutoff and across incremental refreshes',async t=>{
  const root=await fs.mkdtemp(path.join(__dirname,'tmp-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const dir=path.join(root,'demo');await fs.mkdir(dir);
  await fs.writeFile(path.join(dir,'status.json'),JSON.stringify({runId:'demo',mode:'single',sessionId:'s',pid:process.pid,state:'running'}));
  const file=path.join(dir,'events.jsonl');
  const event=message=>JSON.stringify({type:'message_end',message,subagentSource:'child',subagentRunId:'demo',subagentStepIndex:0});
  await fs.writeFile(file,[event(messages[0]),event(messages[1]),JSON.stringify({padding:'a'.repeat(600000)}),''].join('\n'));
  const reader=runReader('s',null,root);
  const [first]=await reader.read();
  assert.deepEqual(first.artifacts.map(a=>a.type),['Write snapshot','Command']);
  await fs.appendFile(file,`${event(messages[2])}\n`);
  reader.invalidate();
  const [again]=await reader.read();
  assert.deepEqual(again.artifacts.map(a=>a.type),['Write snapshot','Diff','Command','Command']);
  assert.equal((await reader.artifact(first.artifacts[0].key)).text,'Report text');
  assert.equal((await reader.artifact(again.artifacts[1].key)).text,'- before\n+ after');
});
test('board merges parent messages, live reply and child feed without tool arguments',()=>{
  const feed=conversation([{message:{role:'user',timestamp:1,content:'Please review'}},...messages,{role:'assistant',timestamp:3,text:'Done'}],
    [{title:'Reviewer',at:2,body:'Working'}],'Current reply');
  assert.deepEqual(feed.map(m=>m.body),['Please review','Working','Done','Current reply']);
});
test('Main retains nested code, read and failed tool calls with sanitized lazy bodies',()=>{
  const lib=boardLibrary();
  const calls=[{type:'toolCall',id:'code',name:'codemode',arguments:{code:'return 42'}},
    {type:'toolCall',id:'read',name:'read',arguments:{path:'demo.ts'}}];
  const [main]=lib.project([{role:'assistant',content:calls},
    {role:'toolResult',toolCallId:'code',isError:false,details:{calls:[{name:'read',args:{token:'hidden'},cost:12}]},content:[{type:'text',text:'42'}]},
    {role:'toolResult',toolCallId:'read',isError:true,content:[{type:'text',text:'failed'}]}]);
  assert.deepEqual(main.artifacts.map(a=>a.tool),['codemode','read']);
  assert.equal(main.artifacts[1].status,'failed');
  assert.doesNotMatch(JSON.stringify(main),/return 42|hidden|demo\.ts/);
  const code=lib.read(main.artifacts[0].key).text;
  assert.match(code,/return 42/);assert.match(code,/read/);assert.doesNotMatch(code,/hidden|cost/);
  assert.match(lib.read(main.artifacts[1].key).text,/demo\.ts/);
});
test('web chat uses a session ticket and cannot request Stop all',async t=>{
  const server=await serveGraph(m=>({notice:m.action}),null,{chatOnly:true});
  t.after(()=>server.close());
  const {origin}=new URL(server.address);
  const send=(route,token,action)=>fetch(`${origin}/${route}`,{method:'POST',headers:{origin,authorization:`Bearer ${token}`,'content-type':'application/json'},body:JSON.stringify({action})});
  assert.equal((await send('graph',server.key,'message')).status,401);
  const {ticket}=await (await send('login',server.key,'auth')).json();
  assert.equal((await send('graph',ticket,'message')).status,200);
  assert.equal((await send('graph',ticket,'stop')).status,403);
  assert.equal((await send('graph',ticket,'prepare')).status,403);
});
