'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {EventEmitter} = require('node:events');
const {createQuestions} = require('../src/bridge/questions');
const {VERSION,CAPABILITIES} = require('../src/bridge/protocol');
const {createBridge} = require('../src/bridge/server');

test('Bridge /session projects counters only; /compact requires idle and no open dialog',async()=>{
  const {handleCommand}=require('../src/bridge/server');
  const {catalog}=require('../src/workspace/commands');
  for(const name of ['session','compact'])assert.equal(catalog([],true).find(row=>row.name===name).source,'pi');
  const ctx={
    sessionManager:{getSessionId:()=>'sample',getBranch:()=>[
      {message:{role:'assistant',content:[{type:'toolCall',name:'test'}],usage:{totalTokens:27}}},
      {message:{role:'toolResult',content:'private demo'}}]},
    getContextUsage:()=>({tokens:15,contextWindow:128}),
    isIdle:()=>true,
    compact({customInstructions,onComplete}){
      assert.equal(customInstructions,'keep results');
      onComplete({tokensBefore:15,summary:'private demo'});
    }
  };
  assert.deepEqual(handleCommand({},ctx,{type:'get_session_stats'},false),{
    sessionId:'sample',totalMessages:2,toolCalls:1,tokens:{total:27},contextUsage:{tokens:15,contextWindow:128}
  });
  const req={type:'compact',customInstructions:'keep results'};
  assert.throws(()=>handleCommand({},ctx,req,true),/idle/);
  assert.throws(()=>handleCommand({},{...ctx,hasPendingMessages:()=>true},req,false),/queued/);
  const result=await handleCommand({},ctx,req,false);
  assert.equal(result.tokensBefore,15);
  assert.equal(result.summary,undefined);
});

function fixture() {
  const events = new EventEmitter();
  const pi = {events,on:()=>{},getCommands:()=>[],getThinkingLevel:()=> 'low',getSessionName:()=> 'Example'};
  const changes = [];
  const q = createQuestions(pi,items=>changes.push(items));
  const options = ['X','Y'].map(label=>({label,description:label}));
  events.emit('rpiv:ask-user:prompt',{toolCallId:'a',questions:[
    {header:'Pick',question:'Which?',options},{header:'Scope',question:'Where?',multiSelect:true,options}
  ]});
  return {pi,q,changes,events};
}
const answers = [{questionIndex:0,optionIndexes:[1]},{questionIndex:1,optionIndexes:[0],text:'Extra'}];

test('only a correlated verdict accepts a complete answer, exactly once',async()=>{
  const {events,q}=fixture();
  const entry=q.list()[0];
  const req={...entry,answers};
  let calls=0;
  events.on('rpiv:ask-user:answer',payload=>{
    calls++;
    assert.deepEqual(payload.answers,answers);
    events.emit('rpiv:ask-user:answer-result',{...payload,requestId:'foreign',ok:true});
    assert.equal(q.list().length,1);
    events.emit('rpiv:ask-user:answer-result',{...payload,ok:true});
  });
  assert.throws(()=>q.answer({...req,nonce:'stale'}),/changed/);
  assert.throws(()=>q.answer({...req,answers:[]}),/every/);
  assert.throws(()=>q.answer({...req,answers:[{questionIndex:0,optionIndexes:[1,1]},answers[1]]}));
  assert.deepEqual(await q.answer(req),{accepted:true});
  assert.equal(q.list().length,0);
  assert.throws(()=>q.answer(req),/closed/);
  assert.equal(calls,1);
});

test('terminal dismissal, concurrent submissions and shutdown never retry',async()=>{
  const {events,q}=fixture();
  const req={...q.list()[0],answers};
  const first=q.answer(req);
  assert.throws(()=>q.answer(req),/pending/);
  events.emit('rpiv:ask-user:blocked',{toolCallId:'a',active:false});
  assert.equal(q.list().length,0);
  q.clear();
  await assert.rejects(first,/closed/);
});

test('package exports a standalone Pi entry and negotiates protocol v1',()=>{
  const plugin = require('..');
  assert.equal(typeof plugin,'function');
  assert.equal(typeof createBridge,'function');
  assert.equal(VERSION,1);
  assert.ok(CAPABILITIES.includes('questions.v1'));
  assert.ok(CAPABILITIES.includes('stream.v1'));
});
