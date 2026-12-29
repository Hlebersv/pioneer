import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {registerResearch, researchFlow} from '../src/workspace/research-command';
const {execute}=require('../src/workspace/commands');
const {commandHost}=require('../src/workspace/command-host');

const lane={agent:'reviewer',model:'test/local',topic:'auto',focus:'Compare loss across checkpoints'};
const plan={criterion:'Use the same evaluation split',lanes:[lane,{...lane,agent:'researcher',focus:'Check literature'}]};
function fixture(proposal=plan){
  const events=new EventEmitter(), hooks=new EventEmitter();
  const spawns=[],messages=[],prompts=[],previews=[];
  let handler,session='s';
  const pi={on:hooks.on.bind(hooks),events:{
    on(name,listener){events.on(name,listener);return ()=>events.off(name,listener);},
    emit:events.emit.bind(events)},
    registerCommand(name,command){assert.equal(name,'research');handler=command.handler;},
    sendMessage(message,options){assert.equal(options.triggerTurn,false);messages.push(message.content);}
  };
  const ctx={mode:'tui',cwd:'/demo',isIdle:()=>true,sessionManager:{getSessionId:()=>session},
    model:{provider:'test',id:'local'},modelRegistry:{getAvailable:()=>[],streamSimple(_model,input){
      prompts.push(input);
      const text=prompts.length===1?JSON.stringify(proposal):'Use run-1 as baseline';
      return {async *[Symbol.asyncIterator](){
        yield {type:'thinking_delta',delta:'private'};
        yield {type:'text_delta',delta:'hidden',redacted:true};
        yield {type:'text_delta',delta:text};
      },result:async()=>({stopReason:'stop',content:[{type:'text',text}]})};
    }},ui:{notify(){},confirm(_title,detail){previews.push(detail);return true;}}};
  const rpc=registerResearch(pi);
  events.on('subagents:rpc:v1:request',({method,requestId,params})=>{
    const reply=data=>events.emit(`subagents:rpc:v1:reply:${requestId}`,{requestId,version:1,success:true,data});
    if(method==='ping')return reply({session:{sessionId:'s'},methods:['spawn']});
    assert.equal(method,'spawn');
    spawns.push(params);
    if(spawns.length===1)events.emit('subagent:async-complete',{runId:'run-1',summary:'Early result'});
    reply({details:{runId:`run-${spawns.length}`}});
  });
  return {run:()=>handler('Test recall',ctx),request:(method,params)=>rpc(method,params,ctx),
    ctx,spawns,messages,prompts,previews,events,switchSession:()=>{session='new';hooks.emit('session_shutdown');}};
}

test('terminal /research previews the actual assignments, collects early results and synthesizes exactly once',async()=>{
  const f=fixture();
  const progress=[];
  f.events.on('pioneer:research-live',event=>progress.push(event.text));
  await f.run();
  assert.ok(progress.some(text=>text.includes('Compare loss')));
  assert.equal(progress.at(-1),'');
  assert.doesNotMatch(progress.join(''),/private|hidden|"lanes"/);
  assert.equal(f.spawns.length,2);
  assert.equal(f.previews.length,1);
  for(const p of f.spawns)assert.ok(f.previews[0].includes(p.task));
  assert.match(f.spawns[0].task,/# Experiment runs/);
  assert.match(f.spawns[1].task,/# Literature review/);
  const finish=event=>f.events.emit('subagent:async-complete',event);
  finish({runId:'run-2',sessionId:'other',summary:'Foreign'});
  finish({runId:'run-3',summary:'Unrelated'});
  assert.equal(f.prompts.length,1);
  finish({runId:'run-2',success:false,summary:'Failed check'});
  finish({runId:'run-2',summary:'Duplicate'});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(f.prompts.length,2);
  assert.ok(progress.includes('Use run-1 as baseline'));
  const synthesis=f.prompts[1];
  assert.match(synthesis.systemPrompt,/# Swarm Director/);
  assert.match(synthesis.messages[0].content,/Early result/);
  assert.match(synthesis.messages[0].content,/Failed check/);
  assert.doesNotMatch(synthesis.messages[0].content,/Foreign|Unrelated|Duplicate/);
  assert.match(f.messages.at(-1),/Research Director.*run-1/s);
});

test('a rejected, stale or invalid plan never spawns, and a launch token cannot be reused',async()=>{
  const f=fixture();
  await researchFlow('Check',f.request,()=>false,()=>true);
  assert.equal(f.spawns.length,0);
  const stale=fixture();
  const draft=await stale.request('research-plan',{brief:'Check'});
  stale.switchSession();
  await assert.rejects(stale.request('research-launch',draft),/expired/);
  assert.equal(stale.spawns.length,0);
  const changed=fixture();
  const proposal=await changed.request('research-plan',{brief:'Check'});
  changed.ctx.model={provider:'another',id:'local'};
  await assert.rejects(changed.request('research-launch',proposal),/model changed/);
  assert.equal(changed.spawns.length,0);
  const invalid=fixture({...plan,lanes:[{...lane,model:'foreign/unknown'}]});
  await assert.rejects(invalid.request('research-plan',{brief:'Check'}),/available/);
  assert.equal(invalid.spawns.length,0);
  const g=fixture();
  const approved=await g.request('research-plan',{brief:'Check'});
  await g.request('research-launch',approved);
  await assert.rejects(g.request('research-launch',approved),/expired/);
  assert.equal(g.spawns.length,2);
});

test('Chat routes /research to a confirmation and opens Fleet only after submission',async()=>{
  const f=fixture(),posted=[];
  const web={postMessage:m=>posted.push(m)};
  const client={id:'s',fleet:{request:(_id,method,params)=>f.request(method,params)}};
  const dashboard={views:new Set([web]),selected:'s',context:{active:()=>true},clients:new Map([['s',client]]),ui:{
    showInformationMessage(){},showWarningMessage(_title,{detail}){
      assert.match(detail,/Compare loss/);assert.equal(f.spawns.length,0);return 'Launch';
    }
  }};
  assert.equal(await execute(client,'/research Explain the change',commandHost(dashboard,client,web)),true);
  assert.deepEqual(posted,[{openBoard:true}]);
  assert.equal(f.spawns.length,2);
});
