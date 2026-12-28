'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {projectRun}=require('../src/board/swarm');
const {graphControl,graphState}=require('../src/board/control');
const {serveGraph,runReader}=require('../src/board/browser');

function fixture(){
  const calls=[];
  const runs=projectRun({runId:'shared',mode:'parallel',state:'running',startedAt:100,usageBudget:{tokens:{hard:9000,used:3400}},steps:[
    {status:'running',childId:'first',tokens:{total:3000,window:1400},contextLimit:8000,toolBudget:{hard:12},resolvedModel:{provider:'p',model:'a'}},
    {status:'pending',childId:'second'},{status:'completed',childId:'third'}]},true);
  const state=graphState({id:'s',owner:{private:true},connected:true,busy:true,turn:5,runs,
    agents:[{id:'live:s',source:'live',runId:'shared'},{id:'bg:1',source:'bg',runId:'1'}]});
  const control=graphControl({snapshot:()=>state,valid:()=>true,request:async (method,params)=>{calls.push({method,params});return {text:'Testing…'};},
    send:text=>calls.push(text),abort:()=>calls.push('abort')});
  return {control,calls,state};
}

test('inspect is session scoped and cannot steer; main accepts only text',async()=>{
  const {control,calls}=fixture();
  const view=await control({action:'state'});
  assert.equal(view.nodes.length,4);
  assert.equal(view.owner,undefined);
  const [first]=view.nodes;
  assert.equal(first.used,1400);assert.equal(first.tokens,3000);assert.equal(first.tokenBudget,9000);
  assert.equal(first.model,'p/a');assert.equal(first.toolLimit,12);
  await assert.rejects(control({action:'inspect',key:'other'}));
  await assert.rejects(control({action:'steer'}));
  for(const text of [' /reload','!echo test','']) await assert.rejects(control({action:'message',text}));
  assert.equal(calls.length,0);
  await control({action:'inspect',key:first.key,started:first.started});
  await control({action:'message',text:'Report progress'});
  assert.deepEqual(calls,[{method:'status',params:{id:'shared',view:'transcript',lines:80,index:0}},'Report progress']);
});
test('stop confirmation expires on new turn, is single use and deduplicates parallel children',async()=>{
  const {control,calls,state}=fixture();
  const prepare=()=>control({action:'prepare'});
  const old=await prepare();
  state.main.turn++;
  await assert.rejects(control({action:'stop',code:old.code}),/changed/);
  assert.equal(calls.length,0);
  const {code}=await prepare();
  const result=await control({action:'stop',code});
  assert.match(result.notice,/2\/2/);
  await assert.rejects(control({action:'stop',code}));
  assert.deepEqual(calls,[{method:'stop',params:{id:'shared'}},'abort']);
  assert.equal(state.nodes[0].status,'running');
});
test('loopback requires separate authorization and exact origin, no capability in shell',async t=>{
  const {control}=fixture();
  const server=await serveGraph(control);
  t.after(()=>server.close());
  const {origin,hash}=new URL(server.url);
  const shell=await (await fetch(origin)).text();
  assert.match(shell,/Swarm Graph/);
  assert.ok(!shell.includes(hash.slice(1)));
  const post=headers=>fetch(`${origin}/graph`,{method:'POST',headers:{'content-type':'application/json',...headers},body:'{"action":"state"}'});
  const authorization=`Bearer ${hash.slice(1)}`;
  assert.equal((await post({origin})).status,403);
  assert.equal((await post({authorization,origin:'https://example.com'})).status,403);
  const res=await post({authorization,origin});
  assert.equal(res.status,200);
  assert.equal((await res.json()).data.nodes.length,4);
});
test('browser scan ignores other sessions, missing owners and symlinks are not active',async t=>{
  const root=await fs.mkdtemp(path.join(__dirname,'tmp-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  for(const [id,sessionId] of [['one','/session'],['two','foreign'],['dead','s']]) {
    await fs.mkdir(path.join(root,id));
    await fs.writeFile(path.join(root,id,'status.json'),JSON.stringify({sessionId,runId:id,pid:id==='dead'?0:process.pid,state:'running',mode:'single'}));
  }
  await fs.symlink(path.join(root,'one'),path.join(root,'link'));
  const rows=await runReader('s','/session',root).read();
  assert.deepEqual(rows.map(n=>[n.id,n.active]),[['one',true],['dead',false]]);
});
