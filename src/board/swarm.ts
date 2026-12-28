'use strict';
const {clean} = require('../shared/tool-display');
const metric = n=>Number.isFinite(n) && n>=0 ? n : undefined;
function metrics(step,run,single) {
  const tokens=step.tokens ?? (single ? run.totalTokens : undefined);
  const scope=step.usageBudget ?? run.usageBudget;
  return {
    used:metric(tokens?.window),limit:metric(step.contextLimit),
    tokens:metric(tokens?.total ?? tokens),cost:metric(step.totalCost?.costUsd),
    toolLimit:metric(step.toolBudget?.hard),thinking:label(step.thinking || run.thinking),
    tokenBudget:metric(scope?.tokens?.hard),tokenSpend:metric(scope?.tokens?.used),
    costBudget:metric(scope?.costUsd?.hard),costSpend:metric(scope?.costUsd?.used),
    timeout:metric(run.timeoutMs),deadline:metric(run.deadlineAt),
    assignment:label(step.description || step.goalTaskId || run.goalTaskId || step.phase),
    activity:metric(step.lastActivityAt),stopRequested:!!(step.stopRequested || run.stopRequested)
  };
}

const active = new Set(['queued','pending','running']);
const label = value => clean(value).replace(/\s+/g,' ').slice(0,200);

// Use the package-owned run id, never an opaque FleetView display key.
// A missing childId in a multi-step run must NOT fall back to a whole-run stop.
function projectRun(run,alive) {
  const id = run?.runId || run?.id;
  if (typeof id !== 'string' || !id || /[\r\n]/.test(id)) return [];
  const steps = Array.isArray(run.steps) && run.steps.length ? run.steps : [run];
  const single = run.mode === 'single' && steps.length === 1;
  return steps.flatMap((step,i)=>{
    if (!step || typeof step !== 'object') return [];
    const childId = typeof step.childId === 'string' ? step.childId : '';
    let status = label(step.status || run.state) || 'unknown';
    if (active.has(status) && !active.has(run.state)) status = label(run.state) || 'unknown';
    if (step.stopped || (run.stopped && active.has(status))) status='stopped';
    if (active.has(status) && (!alive || run.endedAt || step.endedAt)) status = 'unknown';
    const index = Number.isSafeInteger(step.index) && step.index >= 0 ? step.index : i;
    const key = `async:${id}:${childId || index}`;
    // The inspect API uses snapshot step IDs, not the stop API's childId.
    const inspectId = run.steps?.length ? `step:${i}` : undefined;
    const attention = step.activityState==='needs_attention' || step.currentTool==='ask_user_question' ||
      step.currentTool==='contact_supervisor' || status==='paused';
    const resolved = step.resolvedModel;
    const model = resolved?.provider && resolved?.model ? `${resolved.provider}/${resolved.model}` : '';
    // Workflow steps are summaries, not extra agents. Keep the link until all
    // status files from this session are available (in either scan order).
    const linked = run.mode==='workflow' && typeof step.runId==='string' && step.runId!==id
      ? {workflowChildId:step.runId} : {};
    return [{...metrics(step,run,single),...linked,callId:label(run.toolCallId),key,id,childId,index,single,inspectId,status,active:active.has(status),
      attention,ended:Number(step.endedAt || run.endedAt)||0,
      turns:metric(step.turnCount),toolCount:metric(step.toolCount),
      revision:Number(run.lastUpdate || step.lastActivityAt || run.endedAt || run.startedAt) || 0,
      title:label(step.sessionName || step.label || step.agent || run.agent || run.mode) || 'Subagent',
      agent:label(step.agent || run.agent),model:label(model || step.model || step.requestedModel || run.model || run.requestedModel),
      tool:label(step.currentTool || run.currentTool),started:Number(step.startedAt || run.startedAt)||0,
      progress:label(step.error || step.progressText || run.error)}];
  });
}

// Never group by model, title or step position. A missing child record
// leaves its summary visible; the real child keeps its own RPC and log IDs.
function mergeWorkflowSteps(nodes: Array<{
  key:string; id:string; workflowChildId?:string; callId?:string; model?:string; assignment?:string;
}>) {
  const links=new Map(nodes.filter(n=>n.workflowChildId).map(n=>[n.workflowChildId,n] as const));
  if(!links.size)return nodes;
  const present=new Set(nodes.map(n=>n.id));
  return nodes.filter(n=>!present.has(n.workflowChildId)).map(n=>{
    const summary=links.get(n.id);
    if(!summary)return n;
    return {...n,model:n.model || summary.model,assignment:n.assignment || summary.assignment,
      workflowId:summary.id,workflowCallId:summary.callId,workflowStepKey:summary.key};
  });
}

function recentNodes(nodes) {
  const ordered = [...nodes].sort((a,b)=>b.started-a.started);
  return [...ordered.filter(n=>n.active),...ordered.filter(n=>!n.active).slice(0,20)];
}

module.exports={projectRun,recentNodes,metrics,mergeWorkflowSteps};
