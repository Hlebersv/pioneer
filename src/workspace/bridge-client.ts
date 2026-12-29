'use strict';

const net = require('node:net');
const fs = require('node:fs/promises');
const {Pi} = require('./rpc');
const {identity,ownerFor,owners} = require('../bridge/terminal');
const {BODY} = require('../shared/tool-display');
const {mcpRows} = require('./commands');
const interactions=require('../shared/interactions');
const {measurements} = require('./usage');

// Same view contract as Pi, but with no child process, session lease,
// filesystem writes or RPC handoff endpoint. The TUI owns the session.
class BridgeClient extends Pi {
  constructor(row,onChange,onHistory) {
    super(row.cwd,onChange,undefined,row);
    this.bridge = true;
    this.questions = [];
    this.capabilities = new Set();
    this.id = row.id;
    this.file = row.file;
    this.mtime = row.mtime;
    this.onHistory = onHistory;
    this.chat = []; // Only the canonical history in Store supplies finalized messages.
    this.fleet = {request:(sessionId,method,params)=>{
      if (sessionId!==this.id) throw new Error('Pi session changed.');
      return this.request('fleet',{method,params});
    }};
  }

  async start() { throw new Error('Pi Bridge never starts a second writer. Use connect().'); }

  async connect(owner,home) {
    const current = ownerFor(await owners(home),this.source);
    if (!current || current.file!==owner.file || current.pid!==owner.pid) throw new Error('Terminal owner changed. Reconnect.');
    const stat = await fs.lstat(current.file);
    if (!stat.isSocket() || stat.uid!==process.getuid()) throw new Error('Invalid terminal socket.');
    if (this.closed) throw new Error('Connection cancelled.');
    return new Promise((resolve,reject)=>{
      const socket = net.createConnection(current.file);
      this.socket = socket;
      const timer = setTimeout(()=>fail('Timed out waiting for terminal approval.'),65000);
      let buffer = '', ready = false;
      const fail = reason=>{
        clearTimeout(timer);
        const message = !ready && reason==='Pi session changed.' ?
          'This terminal may still be running the old handoff-only plugin. After background work finishes, quit terminal Pi and reopen the same session with pi --session <id>. A reload may reuse the old plugin.' :
          reason;
        this.finish(message);
        socket.destroy();
        if (!ready) reject(new Error(message));
      };
      socket.setEncoding('utf8');
      socket.once('error',error=>fail(error.message));
      socket.once('close',()=>fail(buffer.trim().slice(0,200) || 'Terminal disconnected. Check history before resending.'));
      socket.once('connect',()=>{
        socket.write(`bridge ${identity(this.id,this.file)}\n`);
      });
      socket.on('data',chunk=>{
        buffer += chunk;
        if (buffer.length>2*1024*1024) return fail('Oversized Pi Bridge response.');
        const lines = buffer.split('\n');
        buffer = lines.pop();
        for (const line of lines) {
          if (this.closed) return;
          let record:Wire;
          try { record = JSON.parse(line); }
          catch { return fail(line.slice(0,180) || 'Invalid Pi Bridge response.'); }
          if (ready) {
            try { this.receive(record); }
            catch { return fail('Invalid message from terminal Pi.'); }
          } else {
            if (record?.type!=='connected' || record.version!==1 || record.pid!==owner.pid ||
                record.file!==this.file || record.sessionId!==this.id) return fail('Unexpected terminal identity.');
            clearTimeout(timer);
            this.commands = Array.isArray(record.commands) ? record.commands : [];
            if (record.servers) this.mcp.adapter = mcpRows(record.servers);
            this.usage = measurements(record.metrics);
            this.reviewer.update(record.reviewer);
            this.capabilities = new Set(Array.isArray(record.capabilities) ? record.capabilities : []);
            this.questions = Array.isArray(record.questions) ? record.questions : [];
            ready = true;
            if (this.capabilities.has('stream.v1')) {
              void interactions.subscribe(this).catch(()=>this.close());
            }
            resolve(this);
          }
        }
      });
    });
  }

  receive(record) {
    if (record?.type==='research') return this.researchProgress(record);
    if (record?.type==='text') {
      if (!this.capabilities.has('stream.v1') || record.offset!==this.partial.length ||
          typeof record.delta!=='string' || record.offset+record.delta.length>64000) {
        throw new Error('Invalid text stream. Reconnect for a snapshot.');
      }
      this.partial += record.delta;
      this.onChange({stream:this,delta:record.delta,offset:record.offset});
      return;
    }
    if (record?.type==='review') {
      this.permission=record.review;
      this.onChange({urgent:true});
      return;
    }
    if (record?.type==='questions') {
      this.questions = Array.isArray(record.items) ? record.items : [];
      this.onChange({urgent:true});
      return;
    }
    if (record?.type==='fleet-changed') {
      this.onHistory?.();
      return;
    }
    if (record?.type==='usage') {
      this.usage = measurements(record.metrics);
      this.onChange();
      return;
    }
    if (record?.type==='reviewer') return this.reviewer.update(record.status);
    if (record?.type==='response') return this.event(record);
    if (record?.requestId) {
      this.event({type:'response',id:record.requestId,success:!record.error,error:record.error,data:record.data});
      return;
    }
    if (record?.type==='mcp') {
      this.mcp.adapter = mcpRows(record.servers);
      this.onChange();
      return;
    }
    if (record?.type!=='snapshot') return;
    const changed = this.leaf!==record.leaf;
    this.leaf = record.leaf;
    this.busy = !!record.busy;
    this.waiting = !!record.waiting;
    interactions.setQueue(this,record.queue,record.queued);
    this.title = record.title;
    this.model = record.model;
    this.thinking = record.thinkingLevel;
    this.partial = record.partial || '';
    this.thinkingSince = record.thinking ? (this.thinkingSince || Date.now()) : undefined;
    this.summaryText=record.summary || '';
    this.compaction=record.compaction;
    this.compacting=!!record.compaction?.running;
    this.drafts.clear();
    for (const draft of record.drafts || []) this.drafts.set(draft.id,draft);
    this.tools.clear();
    for (const tool of record.tools || []) {
      this.tools.set(tool.id,{name:tool.name,started:tool.started,target:tool.target,
        workers:tool.workers || [],[BODY]:tool.display || {}});
    }
    if (changed) this.onHistory?.();
    this.onChange();
  }

  write(record) {
    if (!this.socket?.writable || this.closed) throw new Error('Pi Bridge disconnected.');
    const line = JSON.stringify({...record,sessionId:this.id});
    if (line.length>500000) throw new Error('Message too large for Pi Bridge.');
    this.socket.write(`${line}\n`);
  }

  async send(message) {
    // No optimistic append or automatic retry. Only the terminal persists
    // messages, including edits made by its input handlers.
    return this.request('prompt',{message});
  }

  async answer({nonce,toolCallId,answers}) {
    if (!this.capabilities.has('questions.v1') ||
        !this.questions.some(q=>q.nonce===nonce && q.toolCallId===toolCallId)) {
      throw new Error('This question is no longer open.');
    }
    const result = await this.request('answer',{nonce,toolCallId,answers});
    if (result?.accepted!==true) throw new Error('Pi did not confirm the answer.');
  }

  reviewShown(message) {return interactions.reviewShown(this,message);}
  reviewUnavailable() {interactions.reviewUnavailable(this);}
  decide(message) {return interactions.decide(this,message);}

  finish(reason) {
    this.permission=undefined;
    this.questions=[];
    this.waiting=this.queued=false;
    super.finish(reason);
  }

  close() {
    this.finish('Disconnected from terminal');
    this.socket?.destroy();
  }
}

module.exports = {BridgeClient};
