#!/usr/bin/env node
'use strict';

// Standalone observer. No Pi instance, agent API, RPC connection or editor.
const os=require('node:os');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {runIndex}=require('./src/board/run-index');
const {collect}=require('./src/board/data');
const {clean}=require('./src/shared/tool-display');
const {serveGraph}=require('./src/board/browser');

function sessionKey(name) {
  return createHash('sha256').update(name).digest('hex').slice(0,24);
}
function groupsFor(records) {
  const groups=new Map();
  for(const record of records) {
    const id=sessionKey(record.session);
    if(!groups.has(id)) {
      const name=clean(path.basename(record.session,'.jsonl')).slice(-42);
      groups.set(id,{id,name,updated:0,runs:[],active:new Set(),running:new Set()});
    }
    const group=groups.get(id);
    group.runs.push(record);
    group.updated=Math.max(group.updated,record.updated);
    for (const n of record.nodes) {
      if(n.active) group.active.add(n.key);
      if(n.status==='running') group.running.add(n.key);
    }
  }
  return [...groups.values()].sort((a,b)=>Number(!!b.active.size)-Number(!!a.active.size) || b.updated-a.updated);
}

function observer(root?:string,host=os.hostname()) {
  const scan=runIndex(root);
  let snapshot,updated=0,pending;
  async function refresh() {
    if (pending) return pending;
    if (snapshot && Date.now()-updated<1200) return snapshot;
    pending=scan().then(records=>{
      snapshot=groupsFor(records);
      updated=Date.now();
      return snapshot;
    }).finally(()=>{pending=undefined;});
    return pending;
  }
  return async message=>{
    // Enforce the boundary here, not in the page. No fallback to graphControl.
    if (!['state','artifact'].includes(message?.action)) throw new Error('Read-only monitor.');
    const groups=await refresh();
    const group=message.session?groups.find(g=>g.id===message.session):groups[0];
    const sessions=groups.map(g=>({id:g.id,title:g.name,running:g.running.size,active:g.active.size,updated:g.updated}));
    const data=group?await collect(group.runs):{nodes:[],feed:[]};
    if(message.action==='artifact') {
      const node=data.nodes.find(n=>n.key===message.key);
      if(!group || group.id!==message.session || !node?.artifacts.some(a=>a.key===message.file)) throw new Error('Artifact unavailable.');
      return data.catalog.get(message.file)();
    }
    const missing=message.session && !group;
    return {id:group?.id || '',sessions,host,title:`${host} · Read only`,connected:false,canStop:false,
      main:{key:'main',title:group?.name || 'No session',source:'main',status:'Observed',active:false},
      empty:missing?'Session no longer available. Select another session.':'No pi-subagents runs found for this user.',
      nodes:data.nodes,feed:data.feed};
  };
}

async function start(args) {
  if(args.includes('--help')) {
    console.log('Usage: node observe.js [--port 8317]\nRead-only Pi monitor on 127.0.0.1. Use SSH local forwarding with the same port.');
    return;
  }
  if (!['linux','darwin'].includes(process.platform) || parseInt(process.versions.node,10)<22) throw new Error('Requires Linux or macOS and Node.js 22+.');
  const port=args.length===0?8317:Number(args[1]);
  if((args.length && (args.length!==2 || args[0]!=='--port')) || !Number.isInteger(port) || port<8300 || port>65535) throw new Error('Expected --port 8300..65535.');
  const page=await serveGraph(observer(),()=>console.error('Monitor expired after 10 minutes without requests.'),{port,monitor:true});
  console.log(`Pioneer · ${os.hostname()} · read only\nURL: ${page.address}\nKey: ${page.key}\nCtrl+C closes the monitor. Do not share the key.`);
  for(const signal of ['SIGINT','SIGTERM','SIGHUP']) process.once(signal,()=>page.close());
}
if(require.main===module || (process.argv[1] && path.resolve(process.argv[1])===__filename)) start(process.argv.slice(2)).catch(error=>{
  console.error(`Pioneer: ${error.message}`);process.exitCode=1;
});
module.exports={observer,groupsFor,start};
