'use strict';

const methods = new Set(['ping','spawn','steer','stop','status']);

function fleetBus(pi,send,research?) {
  const pending = new Map();
  function handle(request,ctx) {
    const {method,requestId,sessionId,params} = request || {};
    if (typeof requestId !== 'string' || pending.has(requestId)) return;
    if (ctx.sessionManager.getSessionId() !== sessionId) {
      send({requestId,error:'Session changed. Reopen Fleet.'});
      return;
    }
    if (research && ['research-plan','research-launch','research-cancel'].includes(method)) {
      void research(method,params,ctx).then(data=>send({requestId,data}),error=>send({requestId,error:error.message}));
      return;
    }
    if (!methods.has(method)) return;
    const topic = `subagents:rpc:v1:reply:${requestId}`;
    function finish(record) {
      pending.get(requestId)?.();
      pending.delete(requestId);
      send({requestId,...record});
    }
    const unsubscribe = pi.events.on(topic,reply=>{
      if (reply?.requestId !== requestId || reply.version !== 1) return;
      if (!reply.success) return finish({error:reply.error?.message || 'Subagent request failed'});
      const data = reply.data || {};
      // Keep package-internal details, paths and transcript records off the wire.
      finish({data:{sessionId:data.session?.sessionId,methods:data.methods,
        runId:data.details?.runId || data.details?.asyncId || data.runId,
        state:data.state,delivery:data.details?.deliveryStatus,
        text:typeof data.text === 'string' ? data.text.slice(-24000) : undefined}});
    });
    const timer = setTimeout(()=>finish({error:method === 'ping' ?
      'pi-subagents is not responding. Check that the extension is enabled.' :
      'No acknowledgement. Check the run before retrying.'}),method === 'ping' ? 3500 : 45000);
    pending.set(requestId,()=>{clearTimeout(timer);unsubscribe?.();});
    try {
      pi.events.emit('subagents:rpc:v1:request',{version:1,requestId,method,params});
    } catch (error) { finish({error:error.message}); }
  }

  function close() {
    for (const dispose of pending.values()) dispose();
    pending.clear();
  }
  return {handle,close};
}

export = {fleetBus};
