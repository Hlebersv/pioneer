// Loaded explicitly by the Pioneer-owned Pi process, never installed globally.
// fd 3 is a private socketpair. No chat prompts, shell commands or TCP server.
import {Socket} from 'node:net';

import bus from '../shared/fleet-bus.js';
import {createResearch} from './research-command.js';
import protocol from '../bridge/protocol.js';
import permissions from '../bridge/permission-link.js';
import live from '../shared/live.js';
import mcp from '../shared/mcp-status.js';
export default function activate(pi) {
  if (process.env.PIONEER_PARENT_PID !== String(process.ppid)) return;
  let socket;
  // Share the same one-shot authorizer as the terminal. It only receives
  // checks that Pi's policy explicitly routes to the pi-desk link.
  const reviews = permissions.permissionLink(pi, undefined, 'rpc');
  const fleet = bus.fleetBus(pi,send,createResearch(pi));
  pi.events.on('pioneer:research-live',frame=>send({event:'research',frame}));
  pi.on('provider_stream_event',event=>{
    if (!socket?.writable) return;
    const delta=live.summaryDelta(event);
    if (delta) send({event:'summary',delta:delta.slice(0,12000)});
  });
  for (const name of protocol.FLEET_EVENTS) pi.events.on(name,()=>send({event:'fleet-changed'}));
  const snapshot = mcp.observeMcp(pi,servers=>send({event:'mcp',servers}));
  function publishMcp() {
    const servers = snapshot();
    if (servers) send({event:'mcp',servers});
  }
  pi.registerCommand('dashboard-navigate',{
    description:'Internal dashboard tree navigation',
    handler:async(args,ctx)=>{
      const [id,entryId] = args.trim().split(/\s+/);
      if (ctx.mode !== 'rpc' || !socket || !/^[a-f0-9-]{36}$/.test(id) || !entryId) return;
      try {
        const result = await ctx.navigateTree(entryId,{summarize:false});
        send({requestId:id,data:{cancelled:!!result.cancelled}});
      } catch (error) { send({requestId:id,error:error.message}); }
    }
  });
  function send(record) {
    if (socket?.writable) socket.write(`${JSON.stringify(record)}\n`);
  }
  pi.on('session_start',(_event,ctx)=>{
    if (ctx.mode !== 'rpc' || socket) return;
    const peer = socket = new Socket({fd:3,readable:true,writable:true});
    const sessionId=ctx.sessionManager.getSessionId();
    peer.on('error',()=>peer.destroy());
    peer.on('close',()=>reviews.leave(peer));
    reviews.subscribe(peer,review=>send({event:'review',sessionId,review}),true);
    socket.unref();
    publishMcp();
    socket.setEncoding('utf8');
    let buffer = '';
    socket.on('data',chunk=>{
      const lines = (buffer+chunk).split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        if (!line) continue;
        try {
          const request = JSON.parse(line);
          if (request?.method==='review_decide') {
            const {requestId}=request;
            try {
              if (socket!==peer || request.sessionId!==sessionId || ctx.sessionManager.getSessionId()!==sessionId)
                throw new Error('Session changed.');
              send({requestId,data:reviews.answer(peer,request.params)});
            } catch(error) { send({requestId,error:error.message}); }
          } else if (request?.method==='mcp-status' && request.sessionId===ctx.sessionManager.getSessionId()) publishMcp();
          else fleet.handle(request,ctx);
        } catch { continue; }
      }
    });
  });
  pi.on('session_shutdown',()=>{
    fleet.close();
    socket?.destroy();
    socket = undefined;
  });
}
