'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {EventEmitter}=require('node:events');
const {permissionLink}=require('../src/bridge/permission-link');
const {runReader}=require('../src/board/browser');
const {hierarchy}=require('../src/board/data');

const details={requestId:'one',payload:{request:{surface:'bash',toolName:'bash',value:'printf test'},evidence:[]}};
function fixture(){
  const pi=new EventEmitter();pi.events=new EventEmitter();
  let authorize:(request:typeof details)=>Promise<{kind:string}>,close:()=>void;
  const reviews=permissionLink(pi,()=>({registerAuthorizer(name,callback){
    assert.equal(name,'pi-desk');authorize=callback;return ()=>{};
  }}));
  const ctx={mode:'tui',sessionManager:{getSessionId:()=>'demo'},ui:{select:(_t,_a,{signal})=>new Promise<void>(resolve=>{
    close=resolve;signal.addEventListener('abort',()=>resolve());
  })}};
  pi.emit('session_start',{},ctx);
  return {reviews,pi,authorize,terminal:()=>close(),hasDialog:()=>!!close};
}

test('web review: display receipt never approves, no TUI modal, disconnect defers',async()=>{
  const {reviews,authorize,hasDialog}=fixture();
  let card:{nonce:string;requestId:string};
  reviews.subscribe('web',item=>{card=item;},true);
  const first=authorize(details);
  assert.equal(reviews.shown('web',{...card,nonce:'other'}),false);
  assert.equal(reviews.shown('web',card),true);
  await Promise.resolve();
  assert.equal(hasDialog(),false);
  assert.equal(reviews.pending(),true);
  reviews.answer('web',{...card,verdict:'deny'});
  assert.deepEqual(await first,{kind:'deny'});
  assert.equal(card,undefined);
  const next=authorize(details);
  reviews.shown('web',card);
  reviews.unavailable('web');
  assert.deepEqual(await next,{kind:'defer'});
  assert.equal(hasDialog(),false);
});

test('six concurrent requests stay in web FIFO with independent decisions and stale-click rejection',async()=>{
  const {reviews,authorize,hasDialog}=fixture();
  let active:{nonce:string;requestId:string;waiting:number};
  reviews.subscribe('web',card=>{active=card;},true);
  const calls=Array.from({length:6},(_,i)=>authorize({...details,requestId:`read-${i}`}));
  const ids=new Set<string>();
  for(let i=0;i<6;i++) {
    const card=active;
    assert.equal(card.requestId,`read-${i}`);
    assert.equal(card.waiting,5-i);
    assert.ok(!ids.has(card.nonce));ids.add(card.nonce);
    assert.ok(reviews.shown('web',card));
    const verdict=i%2?'allow':'deny';
    reviews.answer('web',{...card,verdict});
    assert.throws(()=>reviews.answer('web',{...card,verdict:'allow'}),/already handled/);
    assert.deepEqual(await calls[i],{kind:verdict});
  }
  assert.equal(active,undefined);
  assert.equal(hasDialog(),false);
});

test('queue drops externally resolved requests and defers the rest on disconnect or shutdown',async()=>{
  for(const stop of ['disconnect','shutdown']){
    const {reviews,pi,authorize}=fixture();
    let active:{nonce:string;requestId:string;waiting:number};
    reviews.subscribe('web',card=>{active=card;},true);
    const calls=['a','b','c'].map(requestId=>authorize({...details,requestId}));
    reviews.shown('web',active);
    pi.events.emit('permissions:decision',{requestId:'b'});
    assert.equal(active.waiting,1);
    assert.equal(active.requestId,'a');
    if(stop==='disconnect') reviews.leave('web');
    else pi.emit('session_shutdown');
    assert.deepEqual(await Promise.all(calls),Array(3).fill({kind:'defer'}));
    assert.equal(reviews.pending(),false);
  }
});

test('path, external and fail-closed checks wait for one explicit, session-bound decision',async t=>{
  t.mock.timers.enable({apis:['Date','setTimeout']});
  const {reviews,authorize,hasDialog}=fixture();
  let active;
  reviews.subscribe('web',item=>{active=item;},true);
  for(const surface of ['path','path_read','path_write','external_directory_read','external_directory_write']){
    const value='/fixture/link\u202ereport\u200b\u001b.txt';
    const evidence=[{label:'resolves to',text:'/resolved/report.txt'}];
    const request={requestId:surface,ruleFloor:'fail-closed',forwarding:{requesterAgentName:'Agent\u2066A'},
      payload:{request:{surface,toolName:'read',value},evidence}};
    const answer=authorize(request);
    t.mock.timers.tick(10000);
    assert.equal(active.surface,surface);
    assert.equal(active.ruleFloor,'fail-closed');
    assert.doesNotMatch(active.body+active.agent,/[\u202e\u200b\u001b\u2066]/);
    assert.equal(JSON.parse(active.body).request.value,value);
    assert.deepEqual(JSON.parse(active.body).evidence,evidence);
    assert.equal(reviews.shown('web',active),true);
    t.mock.timers.tick(120000);
    assert.equal(reviews.pending(),true);
    assert.equal(hasDialog(),false);
    assert.throws(()=>reviews.answer('other',{...active,verdict:'allow'}));
    assert.throws(()=>reviews.answer('web',{...active,requestId:'old',verdict:'allow'}));
    const verdict=surface.endsWith('write')?'deny':'allow';
    reviews.answer('web',{...active,verdict});
    assert.deepEqual(await answer,{kind:verdict});
    assert.equal(active,undefined);
  }
});

test('long reviews are complete, never clipped to fit the Bridge frame',async()=>{
  const {reviews,authorize}=fixture();
  let card;
  reviews.subscribe('web',item=>{card=item;},true);
  const ask=value=>authorize({...details,payload:{...details.payload,request:{...details.payload.request,value}}});
  const value='test '.repeat(5000)+'last argument';
  const decision=ask(value);
  assert.equal(JSON.parse(card.body).request.value,value);
  reviews.answer('web',{...card,verdict:'defer'});
  assert.deepEqual(await decision,{kind:'defer'});
  assert.deepEqual(await ask('字'.repeat(360000)),{kind:'defer'});
  assert.equal(card,undefined);
});

test('no automatic allow: missing viewer, malformed requests and invalid decisions defer to Pi',async()=>{
  const {reviews,authorize,terminal}=fixture();
  assert.deepEqual(await authorize(details),{kind:'defer'});
  reviews.view('graph');
  assert.deepEqual(await authorize({...details,payload:{...details.payload,request:{surface:'path',toolName:'read',value:''}}}),{kind:'defer'});
  const decision=authorize(details);
  await Promise.resolve();
  const card=reviews.view('graph');
  assert.throws(()=>reviews.answer('graph',{...card,nonce:'stale',verdict:'allow'}));
  assert.throws(()=>reviews.answer('graph',{...card,verdict:'always'}));
  terminal();
  assert.deepEqual(await decision,{kind:'defer'});
  assert.throws(()=>reviews.answer('graph',{...card,verdict:'allow'}));
});
test('a single decision closes both views, shutdown revokes the outstanding request',async()=>{
  const {reviews,pi,authorize}=fixture();
  reviews.view('web');
  for(const verdict of ['deny','allow']) {
    const decision=authorize(details);await Promise.resolve();
    const card=reviews.view('editor');
    assert.equal(card,reviews.view('web'));
    reviews.answer('editor',{...card,verdict});
    assert.deepEqual(await decision,{kind:verdict});
    assert.throws(()=>reviews.answer('web',{...card,verdict}));
  }
  const open=authorize(details);pi.emit('session_shutdown');
  assert.deepEqual(await open,{kind:'defer'});
});

test('nested runs follow the recorded parent step, duplicate summaries do not duplicate nodes',()=>{
  const leaf={id:'leaf',parentRunId:'inner',state:'running',agent:'Leaf'};
  const inner={id:'inner',parentRunId:'root',parentStepIndex:1,state:'running',agent:'Nested',children:[leaf]};
  const nodes=hierarchy({runId:'root',state:'running',steps:[{agent:'A',status:'running'},{agent:'B',status:'running',children:[inner]}],children:[inner]},true);
  assert.equal(nodes.length,4);
  assert.equal(nodes[2].parent,nodes[1].key);
  assert.equal(nodes[3].parent,nodes[2].key);
  assert.equal(nodes[3].source,'nested');
});

test('Thoughts uses public child summaries, not the mixed recent-output log',async t=>{
  const root=await fs.mkdtemp(path.join(__dirname,'tmp-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const dir=path.join(root,'demo');await fs.mkdir(dir);
  await fs.writeFile(path.join(dir,'status.json'),JSON.stringify({
    runId:'demo',mode:'single',sessionId:'s',pid:process.pid,state:'running',startedAt:1,
    steps:[{agent:'Reviewer',status:'running',recentOutput:['read: demo.ts','raw tool log']}]
  }));
  const event=message=>JSON.stringify({type:'message_end',message,subagentSource:'child',subagentRunId:'demo',subagentStepIndex:0});
  await fs.writeFile(path.join(dir,'events.jsonl'),[
    event({role:'assistant',content:[{type:'thinking',thinking:'opaque',thinkingSignature:'signature'}]}),
    event({role:'assistant',display:false,content:'hidden message'}),
    event({role:'assistant',redacted:true,content:'redacted message'}),
    event({role:'assistant',content:[{type:'thinking',summary:'Checked data.'},
      {type:'thinking',redacted:true,summary:'hidden'},
      {type:'thinking',summary:[{type:'summary_text',text:'Checking metrics.'},{type:'text',redacted:true,text:'hidden'}]}]}),
    ''
  ].join('\n'));
  const reader=runReader('s',null,root);
  const [node]=await reader.read();
  assert.equal(node.outputPreview,undefined);
  assert.deepEqual(reader.feed().map(row=>[row.kind,row.body]),[['Summary','Checked data.'],['Summary','Checking metrics.']]);
  assert.doesNotMatch(JSON.stringify([node,reader.feed()]),/raw tool log|opaque|signature|hidden|redacted message/);
  const log=node.artifacts.find(a=>a.type==='Recent output');
  assert.match((await reader.artifact(log.key)).text,/raw tool log/);
});

test('feed and snapshot are attributed to the actual step, never open tool paths or symlinked outputs',async t=>{
  const root=await fs.mkdtemp(path.join(__dirname,'tmp-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const dir=path.join(root,'run');await fs.mkdir(dir);
  const run={runId:'run',state:'running',sessionId:'s',pid:process.pid,steps:[{agent:'A'},{agent:'B'}]};
  await fs.writeFile(path.join(dir,'status.json'),JSON.stringify(run));
  const events=[{type:'message_end',message:{role:'assistant',content:[{type:'thinking',thinking:'private'},{type:'text',text:'Hi'}]}},
    {type:'tool_execution_start',toolName:'write',toolCallId:'a',args:{path:'/not/opened',content:'snapshot'}},
    {type:'tool_execution_end',toolCallId:'a',isError:false},
    {type:'message_end',subagentRunId:'other',message:{role:'assistant',content:[{type:'text',text:'wrong'}]}}];
  await fs.writeFile(path.join(dir,'events.jsonl'),events.map(e=>JSON.stringify({subagentSource:'child',subagentRunId:'run',subagentStepIndex:1,...e})).join('\n'));
  await fs.symlink(path.join(dir,'status.json'),path.join(dir,'output-0.log'));
  await fs.writeFile(path.join(dir,'output-1.log'),'Output');
  const reader=runReader('s',undefined,root);
  const [a,b]=await reader.read();
  assert.equal(a.artifacts.length,0);assert.deepEqual(b.artifacts.map(a=>a.type),['Write snapshot','Last assistant message','Command','Run output']);
  assert.equal(b.outputPreview.text,'Hi');
  assert.equal(b.outputPreview.kind,'Last assistant message');
  assert.deepEqual(reader.feed().map(m=>[m.key,m.body]),[[b.key,'Hi']]);
  assert.equal((await reader.artifact(b.artifacts[0].key)).text,'snapshot');
  assert.equal((await reader.artifact(b.artifacts[1].key)).text,'Hi');
  assert.equal((await reader.artifact(b.artifacts[3].key)).text,'Output');
  assert.throws(()=>reader.artifact('../status.json'));
});
