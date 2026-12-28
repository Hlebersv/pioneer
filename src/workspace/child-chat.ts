'use strict';

const {randomUUID} = require('node:crypto');
const {clean} = require('../shared/tool-display');

const command = 'subagents-inspect-rpc';
const prefix = 'PI_SUBAGENT_INSPECT_JSON:';
const token = /^(?!-)[A-Za-z0-9._:-]{1,256}$/;
const safe = value => typeof value === 'string' ? clean(value) : '';

function projectChat(reply) {
  const messages = [];
  for (const part of Array.isArray(reply.messages) ? reply.messages.slice(-200) : []) {
    const text = safe(part?.text);
    if (!text) continue;
    if (['toolCall','toolResult'].includes(part.kind) || part.role === 'toolResult') {
      messages.push({role:'tool',name:safe(part.name),text,failed:part.isError===true});
    } else if (part.kind==='text' && ['user','assistant'].includes(part.role)) {
      messages.push({role:part.role,text});
    }
  }
  const task = safe(reply.task);
  if (task && messages[0]?.role==='user' && task.startsWith(messages[0].text)) messages.shift();
  if (task) messages.unshift({role:'task',text:task});
  const final = safe(reply.finalOutput);
  const last = messages.at(-1);
  if (final && last?.role==='assistant' && last.text.trim()===final.trim()) last.role='final';
  else if (final) messages.push({role:'final',text:final});
  const model = reply.resolvedModel;
  return {messages,model:[safe(model?.provider),safe(model?.model)].filter(Boolean).join('/'),
    truncated:!!(reply.truncated?.task || reply.truncated?.messages || reply.truncated?.finalOutput || reply.messages?.length>=200)};
}

export class ChildChat {
  declare rpc:import('./rpc').Pi;
  declare pending:Map<string,{node:Wire;finish:(error?:Error,data?:unknown)=>void}>;
  constructor(rpc) {
    this.rpc = rpc;
    this.pending = new Map();
  }

  async read(node) {
    if (!node || !token.test(node.id) || typeof node.id !== 'string' ||
        (node.inspectId !== undefined && !token.test(node.inspectId))) throw new Error('Invalid child target.');
    const rpc = this.rpc;
    // Never submit an unknown slash command as a prompt to the parent model.
    const {commands} = await rpc.request('get_commands');
    if (!commands?.some(c=>c.name===command && c.source==='extension')) {
      throw new Error('This Pi session does not provide subagent chat inspection. Check pi-subagents.');
    }
    const requestId = randomUUID();
    const message = [`/${command}`,requestId,node.id,node.inspectId,'--lines','200'].filter(Boolean).join(' ');
    return new Promise((resolve,reject)=>{
      const timer = setTimeout(()=>finish(new Error('No chat reply from pi-subagents. Try Refresh.')),12000);
      const finish = (error:Error|undefined,data?:unknown)=>{
        clearTimeout(timer);
        this.pending.delete(requestId);
        if (error) reject(error);
        else resolve(data);
      };
      this.pending.set(requestId,{node,finish});
      rpc.request('prompt',{message}).then(result=>{
        if (result?.disposition && result.disposition!=='handled') finish(new Error('Pi did not handle the inspection command.'));
      },finish);
    });
  }

  widget(event) {
    if (event.method!=='setWidget' || event.widgetKey!=='subagent-inspect') return false;
    const line = event.widgetLines?.[0];
    if (typeof line !== 'string' || !line.startsWith(prefix) || line.length>70000) return true;
    let reply;
    try { reply = JSON.parse(line.slice(prefix.length)); } catch { return true; }
    const pending = this.pending.get(reply?.requestId);
    if (!pending) return true;
    const {node,finish} = pending;
    if (reply.kind!=='pi-subagents.inspect-reply' || reply.version!==1 ||
        reply.asyncId!==node.id || reply.childId!==node.inspectId) {
      finish(new Error('Pi returned a different subagent. Refresh Fleet.'));
    } else if (reply.error) {
      finish(new Error(safe(reply.error.message) || 'Subagent messages are unavailable.'));
    } else finish(null,projectChat(reply));
    return true;
  }

  close() {
    for (const item of this.pending.values()) item.finish(new Error('Pi session closed.'));
  }
}

module.exports = {ChildChat,projectChat};
