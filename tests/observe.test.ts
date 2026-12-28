'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {observer}=require('../observe');
const {serveGraph,registerGraph}=require('../src/board/browser');
const {EventEmitter}=require('node:events');

function request(address,path,credential,body={},origin=new URL(address).origin) {
  return fetch(new URL(path,address),{method:'POST',headers:{origin,authorization:`Bearer ${credential}`,
    'content-type':'application/json'},body:JSON.stringify(body)});
}
async function signIn(address,key) {
  const response=await request(address,'/login',key);
  assert.equal(response.status,200);
  const {ticket}=await response.json();
  assert.ok(ticket && ticket!==key);
  return message=>request(address,'/graph',ticket,message);
}

test('monitor selects session-scoped data and rejects actions at HTTP and controller boundaries',async t=>{
  const root=await fs.mkdtemp(path.join(__dirname,'tmp-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  for(const name of ['one','two']) {
    const dir=path.join(root,name);
    await fs.mkdir(dir);
    await fs.writeFile(path.join(dir,'status.json'),JSON.stringify({sessionId:`/private/${name}.jsonl`,runId:name,
      pid:process.pid,state:name==='one'?'running':'completed',agent:name,mode:'single'}));
    await fs.writeFile(path.join(dir,'output-0.log'),`Output ${name}`);
  }
  const read=observer(root,'testvm');
  const server=await serveGraph(read,null,{monitor:true});
  t.after(()=>server.close());
  assert.equal(new URL(server.url).hash,'');
  const post=await signIn(server.url,server.key);
  const first=(await (await post({action:'state'})).json()).data;
  assert.equal(first.host,'testvm');assert.equal(first.sessions.length,2);
  assert.equal(first.nodes.length,1);assert.equal(first.nodes[0].title,'one');
  assert.equal(first.connected,false);assert.equal(first.canStop,false);
  assert.ok(!JSON.stringify(first).includes('/private/'));
  const other=first.sessions[1].id;
  const second=await read({action:'state',session:other});
  assert.equal(second.nodes[0].title,'two');
  const artifact={action:'artifact',session:first.id,key:first.nodes[0].key,file:first.nodes[0].artifacts[0].key};
  assert.equal((await read(artifact)).text,'Output one');
  await assert.rejects(read({...artifact,session:other}));
  for(const action of ['message','prepare','stop','review','answer','inspect','unknown']) {
    await assert.rejects(read({action}));
    assert.equal((await post({action})).status,403);
  }
});

test('web review rejects all control actions, accepts session review and Ask, close revokes access',async t=>{
  const pi=new EventEmitter();pi.events=new EventEmitter();
  let action,url,key,decision,answer;
  pi.registerCommand=(_,cmd)=>{action=cmd.handler;};
  pi.getSessionName=()=> 'Fixture';pi.getThinkingLevel=()=> 'low';
  const ctx={mode:'tui',sessionManager:{getSessionFile:()=>'/demo.jsonl',getSessionId:()=> 'demo'},isIdle:()=>true,
    ui:{confirm:async()=>true,notify:text=>{
      const match=text.match(/URL: (http:\/\/127\.0\.0\.1:\d+\/)\nKey: ([\w-]+)/);
      if(match) [,url,key]=match;
    }}};
  const reviews={leave(){},view:()=>({nonce:'review-id'}),answer:(_,m)=>{decision=m;return {notice:'done'};}};
  registerGraph(pi,reviews,{list:()=>[{nonce:'ask-id'}],answer:m=>{answer=m;}});
  t.after(()=>pi.emit('session_shutdown'));
  const tmp=require('node:net').createServer();
  await new Promise(resolve=>tmp.listen(0,'127.0.0.1',resolve));
  const port=tmp.address().port;
  await new Promise(resolve=>tmp.close(resolve));
  await action(`web ${port}`,ctx);
  assert.ok(url);
  const post=await signIn(url,key);
  const data=(await (await post({action:'state'})).json()).data;
  assert.equal(data.questions[0].nonce,'ask-id');assert.equal(data.review.nonce,'review-id');
  for(const name of ['message','prepare','stop']) assert.equal((await post({action:name})).status,403);
  assert.equal((await post({action:'review',verdict:'deny',nonce:'review-id'})).status,200);
  assert.equal(decision.verdict,'deny');
  assert.equal((await post({action:'answer',nonce:'ask-id'})).status,200);
  assert.equal(answer.nonce,'ask-id');
  await action('close',ctx);
  await assert.rejects(post({action:'state'}));
});
