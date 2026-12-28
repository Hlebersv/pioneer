import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
const {runReader}=require('../src/board/browser');
const {graphState}=require('../src/board/control');
const {boardLibrary}=require('../src/board/data');
const {Store}=require('../src/workspace/store');
const {combineWorkers}=require('../src/workspace/model');

test('workflow summaries do not duplicate workers, models or controls in graph and Fleet',async t=>{
  const root=await fs.mkdtemp(path.join(__dirname,'tmp-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const sessionId='s';
  const base={pid:process.pid,state:'running',startedAt:1,sessionId};
  async function save(runId:string,data:object){
    const folder=path.join(root,runId);
    await fs.mkdir(folder,{recursive:true});
    await fs.writeFile(path.join(folder,'status.json'),JSON.stringify({...base,runId,...data}));
  }
  const steps=['a','b','c'].map(runId=>({agent:'reviewer',status:'running',runId,parentWorkflowRunId:'wf'}));
  await save('wf',{mode:'workflow',toolCallId:'root-call',steps});
  const reader=runReader(sessionId,undefined,root);
  assert.equal((await reader.read()).length,3);
  const child={mode:'single',parentWorkflowRunId:'wf',steps:[{agent:'reviewer',status:'running',resolvedModel:{provider:'p',model:'m'}}]};
  await save('a',child);
  await save('b',child);
  await save('c',{...child,sessionId:'someone-else'});
  reader.invalidate();
  const partial=await reader.read();
  assert.equal(partial.length,3);
  assert.equal(partial.filter(n=>n.workflowChildId==='c').length,1);
  await save('c',child);
  reader.invalidate();
  const nodes=await reader.read();
  assert.deepEqual(nodes.map(n=>n.id).sort(),['a','b','c']);
  assert.ok(nodes.every(n=>n.model==='p/m' && n.single && n.key==='async:'+n.id+':0'));
  const live=[{id:'live:wf:0',callId:'root-call',runId:'wf',source:'live'}];
  const state=graphState({id:sessionId,agents:live,runs:nodes});
  assert.equal(state.nodes.length,3);
  const store=new Store({runs:root,tasks:path.join(root,'none')});
  const activity=(await store.activity([sessionId])).get(sessionId);
  assert.equal(activity.nodes.length,3);
  assert.equal(combineWorkers(activity.workers,live).length,3);
  assert.ok(activity.workers.every(w=>w.model==='p/m'));
});

test('same-length changes invalidate an expanded assistant preview without rekeying it',async t=>{
  const root=await fs.mkdtemp(path.join(__dirname,'tmp-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const folder=path.join(root,'child');
  await fs.mkdir(folder);
  await fs.writeFile(path.join(folder,'status.json'),JSON.stringify({
    sessionId:'s',runId:'child',state:'running',mode:'single',pid:process.pid,startedAt:10
  }));
  const reader=runReader('s',undefined,root);
  async function append(text:string){
    const event={type:'message_end',subagentSource:'child',subagentRunId:'child',subagentStepIndex:0,
      message:{role:'assistant',content:[{type:'text',text}]}};
    await fs.appendFile(path.join(folder,'events.jsonl'),JSON.stringify(event)+'\n');
    reader.invalidate();
    const [node]=await reader.read();
    return node.artifacts[0];
  }
  const first=await append('one');
  const second=await append('two');
  assert.equal(first.key,second.key);
  assert.notEqual(first.revision,second.revision);
  assert.equal((await reader.artifact(first.key)).text,'two');
});

test('identical foreground agent names have distinct and stable labels across invocations',()=>{
  const lib=boardLibrary();
  const receipt=(id:string)=>({role:'toolResult',toolCallId:id,toolName:'subagent',
    details:{results:[1,2].map(n=>({agent:'Reviewer',finalOutput:String(n)}))}});
  const messages=[receipt('first'),receipt('second')];
  const titles=()=>lib.project(messages).map(group=>group.title);
  assert.equal(new Set(titles()).size,4);
  assert.deepEqual(titles(),titles());
});
