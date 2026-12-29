'use strict';

const {randomUUID} = require('node:crypto');

export class FleetChannel {
  declare pipe:import('node:net').Socket;
  declare pending:Map<string,RpcCall>;
  declare closed:boolean;
  constructor(pipe,onMcp,onFleetChange,onSummary,onReview?,onResearch?) {
    this.pipe = pipe;
    this.pending = new Map();
    pipe.setEncoding('utf8');
    let buffer = '';
    pipe.on('data',chunk=>{
      const lines = (buffer+chunk).split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        let reply;
        try { reply = JSON.parse(line); } catch { continue; }
        if (reply?.event==='research') { onResearch?.(reply.frame); continue; }
        if (reply?.event==='review') { onReview?.(reply.sessionId,reply.review); continue; }
        if (reply?.event==='summary') { onSummary?.(reply.delta); continue; }
        if (reply?.event === 'fleet-changed') { onFleetChange?.(); continue; }
        if (reply?.event === 'mcp') { onMcp?.(reply.servers); continue; }
        const call = this.pending.get(reply?.requestId);
        if (!call) continue;
        clearTimeout(call.timer);
        this.pending.delete(reply.requestId);
        if (reply.error) call.reject(new Error(reply.error));
        else call.resolve(reply.data);
      }
    });
    pipe.on('error',()=>this.close());
    pipe.on('close',()=>{this.close();onReview?.();});
  }

  close() {
    this.closed = true;
    for (const call of this.pending.values()) {
      clearTimeout(call.timer);
      call.reject(new Error('Fleet connection closed. Check active runs before retrying.'));
    }
    this.pending.clear();
  }

  refreshMcp(sessionId) {
    if (this.closed || !this.pipe.writable) return;
    this.pipe.write(`${JSON.stringify({sessionId,method:'mcp-status'})}\n`);
  }

  navigate(entryId,invoke) {
    if (this.closed || !this.pipe.writable) return Promise.reject(new Error('Pi bridge unavailable.'));
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(entryId)) return Promise.reject(new Error('Invalid entry ID.'));
    return new Promise((resolve,reject)=>{
      const id = randomUUID();
      const fail = error=>{
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error);
      };
      const timer = setTimeout(()=>fail(new Error('Tree navigation timed out.')),15000);
      this.pending.set(id,{timer,resolve,reject});
      invoke(`/dashboard-navigate ${id} ${entryId}`).catch(fail);
    });
  }

  request(sessionId,method,params = {}) {
    if (this.closed || !this.pipe.writable) return Promise.reject(new Error('Fleet unavailable. Reconnect this session.'));
    const requestId = randomUUID();
    return new Promise((resolve,reject)=>{
      const timer = setTimeout(()=>{
        this.pending.delete(requestId);
        reject(new Error('Fleet timed out. Check active runs before retrying.'));
      },method==='ping' ? 5000 : 48000);
      this.pending.set(requestId,{timer,resolve,reject});
      this.pipe.write(`${JSON.stringify({sessionId,method,requestId,params})}\n`);
    });
  }
}
module.exports = {FleetChannel};
