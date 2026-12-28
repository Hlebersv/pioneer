'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const {EventEmitter}=require('node:events');
const {observeQueue,projectQueue}=require('../src/shared/queue');
const {Pi}=require('../src/workspace/rpc');

test('terminal queue separates steering and follow-up inputs and consumes duplicates one at a time',()=>{
  const pi=new EventEmitter();
  const queue=observeQueue(pi,()=>{});
  let pending=true;
  const ctx={mode:'tui',hasPendingMessages:()=>pending};
  const enter=(text:string,streamingBehavior?:string)=>pi.emit('input',{text,streamingBehavior},ctx);
  enter('not pending');enter('repeat','steer');enter('repeat','steer');enter('later','followUp');
  assert.deepEqual(queue.read(ctx).rows.map(r=>r.kind),['steer','steer','followUp']);
  pi.emit('message_start',{message:{role:'user',content:[{type:'text',text:'repeat'}]}},ctx);
  assert.deepEqual(queue.read(ctx).rows.map(r=>r.text),['repeat','later']);
  pending=false;
  assert.equal(queue.read(ctx).count,0);
  pi.emit('agent_settled');
  assert.equal(queue.read(ctx).rows.length,0);
  pi.emit('session_shutdown');
});
test('RPC snapshots replace the entire queue, including clear, and omit nontext data',()=>{
  const pi=new Pi('/test',()=>{},()=>{});
  pi.event({type:'queue_update',steering:['first'],followUp:['second']});
  assert.equal(pi.queue.count,2);
  pi.event({type:'queue_update',steering:[],followUp:['second']});
  assert.deepEqual(pi.queue.rows.map(row=>row.text),['second']);
  pi.event({type:'queue_update',steering:[],followUp:[]});
  assert.equal(pi.queued,false);
  assert.equal(pi.queue.count,0);
  assert.equal(projectQueue({steering:[{},null,'x'.repeat(3000)]}).rows[0].clipped,true);
});
