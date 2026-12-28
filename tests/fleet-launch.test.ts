import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {once} from 'node:events';
import {observeLaunches,revealFleet} from '../src/bridge/fleet-launch';
const {listenForSwarm,identity}=require('../src/bridge/terminal');

test('only an editor in the matching project can reveal a live session, without a Bridge connection',async t=>{
  const home=await fs.mkdtemp(path.join(os.homedir(),'pd-'));
  const dir=path.join(home,'.pi','vsc');
  const folder=path.join(home,'project');
  const subdir=path.join(folder,'sub');
  const other=path.join(home,'other');
  const key=identity('demo',path.join(home,'demo.jsonl'));
  const calls:string[]=[];
  t.after(()=>fs.rm(home,{recursive:true,force:true}));
  await fs.mkdir(subdir,{recursive:true});await fs.mkdir(other);
  const listener=await listenForSwarm(folder,(value:string)=>{calls.push(value);return true;},home);
  const owner=net.createServer(()=>assert.fail('never connect to the writer'));
  t.after(()=>{listener.dispose();owner.close();});
  assert.equal(await revealFleet(dir,subdir,key),false);
  owner.listen(path.join(dir,`${key}-${process.pid}-12345678.sock`));
  await once(owner,'listening');
  assert.equal(await revealFleet(dir,other,key),false);
  assert.equal(await revealFleet(dir,subdir,'not-a-key'),false);
  assert.equal(await revealFleet(dir,subdir,key),true);
  assert.deepEqual(calls,[key]);
});

function fixture(){
  const hooks=new Map(),notices:string[]=[],opens:string[]=[];
  const on=(key,fn)=>hooks.set(key,fn);
  const ctx={mode:'tui',cwd:'/work',sessionManager:{getSessionId:()=> 'demo',getSessionFile:()=>'/demo.jsonl'},
    ui:{notify:(text:string)=>notices.push(text)}};
  let editor=false,watching=false;
  observeLaunches({on,events:{on}},async context=>{opens.push(context.cwd);return editor;},()=>watching);
  const start=(mode='tui')=>hooks.get('session_start')({},{...ctx,mode});
  const launch=(id:string,sessionId='demo')=>hooks.get('subagent:async-started')({id,sessionId,mode:'workflow'});
  return {start,launch,notices,opens,hooks,ctx,withEditor(){editor=true;},viewing(){watching=true;}};
}

test('launch notices are session-scoped, deduplicated and never start a web server',async()=>{
  const f=fixture();
  f.start('rpc');await f.launch('rpc');
  f.start();await f.launch('other','unrelated');
  assert.equal(f.opens.length,0);
  await f.launch('workflow','/demo.jsonl');
  await f.launch('workflow');await f.launch('another-child');
  assert.deepEqual(f.opens,['/work']);
  assert.equal(f.notices.length,1);
  assert.match(f.notices[0],/\/pioneer-graph/);
  f.hooks.get('session_shutdown')();
  await f.launch('late');
  assert.equal(f.notices.length,1);
});

test('editor and active viewers suppress Web hints, including foreground fanout',async()=>{
  const f=fixture();f.withEditor();f.start();
  await f.hooks.get('tool_execution_update')({toolName:'subagent',toolCallId:'parallel',
    partialResult:{details:{progress:[{},{}]}}},f.ctx);
  assert.equal(f.opens.length,1);
  assert.equal(f.notices.length,0);
  f.start();f.viewing();await f.launch('active');
  assert.equal(f.opens.length,1);
  assert.equal(f.notices.length,0);
});
