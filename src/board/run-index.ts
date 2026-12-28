'use strict';

const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {hierarchy,readFile}=require('./data');
const {mergeWorkflowSteps}=require('./swarm');

function defaultRoot(){
  return path.join(os.tmpdir(),`pi-subagents-uid-${process.getuid()}`,'async-subagent-runs');
}

// Read one user's status snapshots. Never accept a path or PID from a client.
// Cache compact projections, not the often very large raw workflow records.
function runIndex(root=defaultRoot(),include:(session:string)=>boolean=()=>true) {
  const cache=new Map();
  let pending:Promise<RunEntry[]>;
  async function scan() {
    const records=[],seen=new Set();
    let dirs:import('node:fs').Dirent[];
    try {
      const folder=await fs.lstat(root);
      if (!folder.isDirectory() || folder.uid!==process.getuid()) throw new Error('Expected a user-owned run directory.');
      dirs=await fs.readdir(root,{withFileTypes:true});
    } catch (e) {
      if(e.code!=='ENOENT') throw e;
      cache.clear();return [];
    }
    for (const dir of dirs) {
      if (!dir.isDirectory()) continue;
      const folder=path.join(root,dir.name);
      try {
        const info=await fs.lstat(path.join(folder,'status.json'));
        if (!info.isFile() || info.uid!==process.getuid() || info.nlink!==1 || info.size>4*1024*1024) continue;
        seen.add(folder);
        const revision=`${info.ino}:${info.mtimeMs}:${info.size}`;
        let entry=cache.get(folder);
        if (entry?.revision!==revision) {
          const status=await readFile(folder,'status.json',4*1024*1024);
          if (!status) continue;
          const run=JSON.parse(status.body);
          const id=run?.runId || run?.id;
          const session=run?.sessionId;
          const previous=entry;
          entry={revision};
          if (typeof session==='string' && session && session.length<=4096 && include(session) &&
              typeof id==='string' && id && id.length<=512 && !/[\r\n]/.test(id)) {
            if(previous?.session===session && previous.run?.runId===id && previous.run.startedAt===run.startedAt) {
              entry.history=previous.history;
            }
            entry.run={runId:id,startedAt:run.startedAt,lastUpdate:run.lastUpdate};
            entry.session=session;
            entry.pid=run.pid;
            entry.nodes=hierarchy(run,true);
          }
          cache.set(folder,entry);
        }
        if (!entry.run) continue;
        const {pid,run,session}=entry;
        let alive=false;
        if (Number.isSafeInteger(pid) && pid>0) {
          try {process.kill(pid,0);alive=true;} catch { /* not confirmed */ }
        }
        const nodes=alive?entry.nodes:entry.nodes.map(n=>n.active?{...n,active:false,status:'unknown'}:n);
        records.push({id:run.runId,session,started:Number(run.startedAt)||0,updated:Number(run.lastUpdate)||info.mtimeMs,
          nodes,entry,dir:folder});
      } catch (e) {
        if (!['ENOENT','EACCES','EPERM','ELOOP'].includes(e.code) && !(e instanceof SyntaxError)) throw e;
      }
    }
    for(const dir of cache.keys()) if(!seen.has(dir)) cache.delete(dir);
    // The global observer scans many sessions. Only join records within one.
    const groups=new Map<string,typeof records>();
    for(const record of records){
      if(!groups.has(record.session))groups.set(record.session,[]);
      groups.get(record.session).push(record);
    }
    for(const group of groups.values()){
      const nodes=group.flatMap(r=>r.nodes);
      const merged=mergeWorkflowSteps(nodes);
      if(merged===nodes)continue;
      const byKey=new Map(merged.map(n=>[n.key,n]));
      for(const r of group)r.nodes=r.nodes.map(n=>byKey.get(n.key)).filter(Boolean);
    }
    return records.filter(r=>r.nodes.length);
  }
  return ()=>pending??=scan().finally(()=>{pending=undefined;});
}
module.exports={runIndex,defaultRoot};
