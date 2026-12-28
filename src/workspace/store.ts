'use strict';

const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs/promises');
const {compact, project, workersFromRun} = require('./model');
const {taskInfo} = require('./activity');
const {addUsage} = require('./usage');
const {projectRun,recentNodes,mergeWorkflowSteps} = require('../board/swarm');

async function entries(dir) {
  try {
    if (!(await fs.lstat(dir)).isDirectory()) return [];
    return await fs.readdir(dir, {withFileTypes:true});
  } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw e;
  }
}

function alive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return true;
  try { process.kill(pid, 0); return true; }
  catch (e) { return e.code !== 'ESRCH'; }
}

function consume(state, line) {
  let obj;
  try {
    const entry = JSON.parse(line);
    obj = compact(entry);
    if (obj && !obj.header && !state.nodes.has(obj.id)) addUsage(state.usage,entry);
  } catch { return; }
  if (!obj) return;
  if (obj.header) { state.header = obj; return; }
  state.nodes.set(obj.id, obj);
  state.leaf = obj.id;
}

// Pi appends JSONL. Only commit complete lines so split UTF-8 and a partial
// last entry can be retried on the next refresh without data loss.
async function updateFile(file:string,old?) {
  const stat = await fs.lstat(file);
  if (!stat.isFile()) return;
  const same = old && stat.ino === old.ino;
  if (same && stat.size === old.size && stat.mtimeMs === old.mtime) return old;
  const state = same && stat.size > old.size ? old : {nodes:new Map(), offset:0, usage:{}};
  if (state.offset < stat.size) {
    const handle = await fs.open(file, 'r');
    try {
      let tail = '';
      for await (const chunk of handle.createReadStream({
        start:state.offset, end:stat.size-1, encoding:'utf8', autoClose:false
      })) {
        const lines = (tail+chunk).split('\n');
        tail = lines.pop();
        for (const line of lines) consume(state, line);
      }
      state.offset = stat.size - Buffer.byteLength(tail);
      // A stream ending inside a multibyte character may decode U+FFFD.
      // Seek to the last LF by bytes instead when the final line is incomplete.
      if (tail) state.offset = await afterLastLF(handle, stat.size);
    } finally { await handle.close(); }
  }
  Object.assign(state, {size:stat.size, ino:stat.ino, mtime:stat.mtimeMs});
  if (state.header) state.row = {...state.header, ...project(state.nodes, state.leaf), usage:{...state.usage}, file, mtime:state.mtime, size:stat.size, ino:stat.ino};
  return state;
}

async function afterLastLF(file, length) {
  let end = length;
  const buf = Buffer.alloc(65536);
  while (end) {
    const size = Math.min(end,buf.length);
    end -= size;
    const {bytesRead} = await file.read(buf,0,size,end);
    const pos = buf.subarray(0,bytesRead).lastIndexOf(10);
    if (pos >= 0) return end+pos+1;
  }
  return 0;
}

export class Store {
  declare files:Map<string,FileIndex>;
  declare status:Map<string,CacheEntry>;
  declare sessions:string;
  declare logs?:Map<string,string>;
  declare runs:string;
  declare tasks:string;
  constructor({
    sessions = path.join(process.env.PI_CODING_AGENT_DIR || path.join(os.homedir(),'.pi','agent'),'sessions'),
    tasks = path.join(os.homedir(),'.pi','tasks'),
    runs = path.join(os.tmpdir(),`pi-subagents-uid-${process.getuid?.()}`,'async-subagent-runs')
  } = {}) {
    Object.assign(this,{sessions,tasks,runs});
    this.files = new Map();
    this.status = new Map();
  }

  async scan(cancelled = () => false) {
    const present = new Set(), rows = new Map();
    for (const dir of await entries(this.sessions)) {
      if (!dir.isDirectory() || !dir.name.startsWith('--')) continue;
      const folder = path.join(this.sessions,dir.name);
      for (const item of await entries(folder)) {
        if (cancelled()) return rows;
        if (!item.isFile() || !item.name.endsWith('.jsonl')) continue;
        const file = path.join(folder,item.name);
        present.add(file);
        try {
          const state = await updateFile(file,this.files.get(file));
          if (state) this.files.set(file,state);
          if (state?.row) rows.set(state.row.id,state.row);
        } catch (e) { if (e.code !== 'ENOENT') throw e; }
      }
    }
    for (const file of this.files.keys()) if (!present.has(file)) this.files.delete(file);
    return rows;
  }

  // The terminal can navigate to an earlier branch without appending an
  // entry. Reuse the disk index rather than copying the transcript over IPC.
  branch(row,leaf) {
    const state = this.files.get(row?.file);
    if (!state || leaf===undefined || leaf===state.leaf) return row;
    if (leaf!==null && !state.nodes.has(leaf)) return row;
    if (state.selected?.leaf===leaf && state.selected.row===row) return state.selected.view;
    const view = {...row,...project(state.nodes,leaf)};
    state.selected = {leaf,row,view};
    return view;
  }

  async readStatus(file, seen) {
    try {
      const stat = await fs.lstat(file);
      if (!stat.isFile() || stat.size > 4*1024*1024) return;
      seen.add(file);
      const old = this.status.get(file);
      if (old?.mtime === stat.mtimeMs && old.size === stat.size) return old.value;
      const value = JSON.parse(await fs.readFile(file,'utf8'));
      this.status.set(file,{mtime:stat.mtimeMs, size:stat.size, value});
      return value;
    } catch (e) {
      if (e.code !== 'ENOENT' && !(e instanceof SyntaxError)) throw e;
    }
  }

  async collectJobs(root,owners,seen,logs) {
    let folders;
    try { folders = await entries(root); }
    catch (e) {
      if (['EACCES','EPERM','ENOTDIR'].includes(e.code)) return;
      throw e;
    }
    for (const dir of folders) {
      if (!dir.isDirectory() || !/-\d+$/.test(dir.name)) continue;
      const owner = owners.get(dir.name.replace(/-\d+$/,''));
      if (!owner) continue;
      const folder = path.join(root,dir.name);
      const files = await entries(folder);
      const outputs = new Set(files.filter(f=>f.isFile() && f.name.endsWith('.output')).map(f=>f.name));
      for (const item of files) {
        if (!item.isFile() || !item.name.endsWith('.json')) continue;
        const job = taskInfo(await this.readStatus(path.join(folder,item.name),seen));
        if (!job || item.name !== `${job.id}.json`) continue;
        if (job.status === 'running' && !alive(job.pid)) job.status = 'unknown';
        if (job.agent && job.status === 'running') {
          owner.dest.workers.push({id:`bg:${job.id}`,title:job.title,source:'bg',runId:job.id});
        }
        // Never open a path taken from a message or the JSON record.
        const output = `${job.id}.output`;
        job.hasLog = outputs.has(output);
        if (job.hasLog) logs.set(JSON.stringify([owner.id,job.id]),path.join(folder,output));
        owner.dest.jobs.push(job);
      }
    }
  }

  async taskLog(sessionId,jobId) {
    const file = this.logs?.get(JSON.stringify([sessionId,jobId]));
    if (!file) return;
    try {
      if ((await fs.lstat(file)).isFile() && await fs.realpath(file) === file) return file;
    } catch { return; }
  }

  async activity(sessionIds,cwds = new Map(),sessionFiles = new Map()) {
    const seen = new Set(), activity = new Map(), byFile = new Map();
    for (const id of sessionIds) {
      const session = {workers:[],jobs:[]};
      activity.set(id,session);
      const file = sessionFiles.get(id);
      if (file) byFile.set(file,session);
    }
    for (const dir of await entries(this.runs)) {
      if (!dir.isDirectory()) continue;
      const run = await this.readStatus(path.join(this.runs,dir.name,'status.json'),seen);
      // pi-subagents uses the session file for persisted parents, ID for ephemeral ones.
      const dest = byFile.get(run?.sessionId) || activity.get(run?.sessionId);
      if (dest) {
        const online = alive(run.pid);
        if (online) dest.workers.push(...workersFromRun(run));
        dest.nodes ??= [];
        dest.nodes.push(...projectRun(run,online));
      }
    }
    const roots = new Map(), logs = new Map();
    for (const [id,dest] of activity) {
      const cwd = cwds.get(id);
      const root = typeof cwd === 'string' && path.isAbsolute(cwd) && !cwd.includes('\0') ?
        path.join(cwd,'.pi','tasks') : this.tasks;
      if (!roots.has(root)) roots.set(root,new Map());
      const key = id.replace(/[^a-zA-Z0-9_.-]+/g,'-').replace(/^-+|-+$/g,'') || 'session';
      const owners = roots.get(root);
      owners.set(key,owners.has(key) ? null : {id,dest});
    }
    for (const [root,owners] of roots) await this.collectJobs(root,owners,seen,logs);
    this.logs = logs;
    for (const file of this.status.keys()) if (!seen.has(file)) this.status.delete(file);
    for (const a of activity.values()) {
      a.jobs.sort((a,b) => b.startTime-a.startTime);
      if (!a.nodes) continue;
      const merged=mergeWorkflowSteps(a.nodes);
      if(merged!==a.nodes){
        const byKey=new Map<string,{model?:string;workflowId?:string;workflowCallId?:string}>(merged.map(n=>[n.key,n]));
        a.workers=a.workers.filter(w=>w.source!=='async' || byKey.has(w.id)).map(w=>{
          const node=byKey.get(w.id);
          return node?{...w,model:node.model || w.model,workflowId:node.workflowId,workflowCallId:node.workflowCallId}:w;
        });
      }
      a.nodes=recentNodes(merged);
    }
    return activity;
  }
}

async function reloadSession(source) {
  const snapshot = await updateFile(source.file);
  const row = snapshot?.row;
  if (!row || row.id !== source.id || row.cwd !== source.cwd || snapshot.offset !== snapshot.size) {
    throw new Error('The saved session changed identity or contains an incomplete record. Reopen it from history.');
  }
  return row;
}

module.exports = {Store,reloadSession};
