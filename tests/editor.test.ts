import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {EVIDENCE} from '../src/board/discovery';
const {graphControl}=require('../src/board/control');

async function setup(t) {
  const root=await fs.mkdtemp(path.join(__dirname,'tmp-'));
  const name='loss sample.csv';
  const file=path.join(root,name);
  await fs.writeFile(file,'loss\n0.4');
  const at=Date.now()-2000;
  const evidence={tool:'bash',command:"df.to_csv('loss sample.csv')",status:'completed',at,ended:Date.now()+1000,body:''};
  const command={key:'cmd',name:'save',type:'Command',status:'completed',[EVIDENCE]:evidence};
  const snapshot={key:'history',name:'out.txt',type:'Write snapshot',revision:'r1'};
  const state={id:'s',connected:true,main:{key:'main'},nodes:[
    {key:'a',title:'Agent',artifacts:[command,snapshot]}
  ]};
  const graph=graphControl({snapshot:async()=>state,workspace:()=>root,valid:()=>true,
    artifact:async()=>({text:'saved snapshot',clipped:true})});
  t.after(async()=>{await graph.close();await fs.rm(root,{recursive:true,force:true});});
  const editor=(params={})=>graph({action:'editor',sessionId:'s',key:'a',...params});
  return {root,file,state,graph,editor};
}

test('editor resolves only the current owner and revision; never trusts a client path',async t=>{
  const {root,file,state,graph,editor}=await setup(t);
  const view=await graph({action:'state'});
  assert.equal(view.editor,true);
  assert.ok(!JSON.stringify(view).includes(root));
  const workspace=await editor({kind:'workspace',path:'/untrusted'});
  assert.equal(workspace.path,root);
  const target=view.nodes[0].artifacts.find(item=>item.onDisk);
  const request={kind:'file',file:target.key,revision:target.revision};
  assert.equal((await editor({...request,path:'/untrusted'})).path,file);
  await assert.rejects(editor({...request,sessionId:'wrong'}));
  await assert.rejects(editor({...request,key:'wrong'}));
  await assert.rejects(editor({...request,revision:'old'}));
  await assert.rejects(editor({...request,file:'../../etc/passwd'}));
  await fs.unlink(file);
  await fs.symlink(path.join(root,'unrelated'),file);
  await assert.rejects(editor(request));
  state.connected=false;
  await assert.rejects(editor({kind:'workspace'}));
  await assert.rejects(editor({kind:'copy',file:'history',revision:'r1'}));
});

test('a child reasoning summary is exposed per step while raw thinking deltas stay private',async()=>{
  const {parseEvents}=require('../src/board/data');
  const run={runId:'demo',startedAt:1};
  const base={subagentRunId:'demo',subagentStepIndex:0,subagentSource:'child'};
  const update=(part)=>({...base,type:'message_update',assistantMessageEvent:part});
  let history=parseEvents(run,{body:[
    update({type:'thinking_delta',delta:'hidden chain'}),
    update({type:'thinking_delta',delta:'more hidden'}),
    {type:'thinking_start'},
    update({type:'text_delta',delta:'Draft'}),
    update({type:'thinking_delta',delta:'x',redacted:true})
  ].map(e=>JSON.stringify(e)).join('\n'),start:true});
  assert.equal(history.nodes,undefined);
  assert.deepEqual([...history.writing.values()],['Draft']);
  assert.deepEqual([...history.reasoning.values()],[]);
  history=parseEvents(run,{body:[
    update({type:'response.reasoning_summary_text.delta',delta:'Public '}),
    update({type:'response.reasoning_summary_text.delta',delta:'summary',redacted:true}),
    update({type:'response.reasoning_summary_part.done'}),
    update({type:'response.reasoning_summary_text.delta',delta:'kept'})
  ].map(e=>JSON.stringify(e)).join('\n'),start:false},history);
  assert.deepEqual([...history.reasoning.values()],['Public \n\nkept']);
  history=parseEvents(run,{body:[{...base,type:'message_end',message:{role:'assistant',content:'Done'}}]
    .map(e=>JSON.stringify(e)).join('\n'),start:false},history);
  assert.equal(history.reasoning.size,0);
});

test('successful writes can open project sources but failed calls, symlinks and private files cannot',async t=>{
  const {root}=await setup(t);
  const {boardLibrary}=require('../src/board/data');
  const lib=boardLibrary();
  const start=Date.now()-1000;
  await fs.mkdir(path.join(root,'code'));
  for(const name of ['demo.py','failed.py','private.py'])await fs.writeFile(path.join(root,'code',name),'print(1)');
  await fs.symlink(path.join(root,'code/demo.py'),path.join(root,'code/link.py'));
  const messages=['demo','failed','private','link'].flatMap(id=>[
    {role:'assistant',timestamp:start,content:[{type:'toolCall',id,name:'write',arguments:{path:`code/${id}.py`,content:'print(1)'}}]},
    {role:'toolResult',toolCallId:id,isError:id==='failed',timestamp:Date.now()+10}
  ]);
  const control=graphControl({valid:()=>true,workspace:()=>root,artifact:k=>lib.read(k,()=>null),
    snapshot:async()=>({id:'s',connected:true,main:{key:'main'},nodes:[],contributions:lib.project(messages)})});
  t.after(()=>control.close());
  const view=await control({action:'state'});
  const files=view.contributions.flatMap(g=>g.artifacts.filter(a=>a.onDisk));
  assert.deepEqual(files.map(f=>f.name),['code/demo.py']);
  const ref={key:'main-tools',file:files[0].key,revision:files[0].revision};
  const result=await control({action:'editor',sessionId:'s',kind:'file',...ref});
  assert.equal(result.path,path.join(root,'code/demo.py'));
  assert.equal((await control({action:'artifact',...ref})).text,'print(1)');
});

test('virtual artifacts open as private preview copies, not fabricated workspace files',async t=>{
  const {root,graph,editor}=await setup(t);
  const params={file:'history',revision:'r1'};
  await assert.rejects(editor({...params,kind:'file'}));
  const result=await editor({...params,kind:'copy',path:'overwrite',text:'not the preview'});
  assert.equal(result.kind,'copy');
  assert.equal(result.clipped,true);
  assert.equal(result.path.startsWith(`${root}/`),false);
  assert.equal(await fs.readFile(result.path,'utf8'),'saved snapshot');
  assert.equal((await fs.stat(result.path)).mode & 0o777,0o400);
  assert.equal((await fs.stat(path.dirname(result.path))).mode & 0o077,0);
  await graph.close();
  await assert.rejects(fs.stat(result.path),{code:'ENOENT'});
});
