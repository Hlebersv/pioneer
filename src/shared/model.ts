'use strict';

const list = x => Array.isArray(x) ? x : [];
const str = x => typeof x === 'string' ? x : '';
const short = x => str(x).replace(/\s+/g, ' ').trim().slice(0, 120);

function toolTarget(name,args) {
  if (['read','edit','write','read_symbol','module_report'].includes(name)) return short(args?.path);
  if (name === 'mcp' || name === 'mcp__mcp_hub') return short(args?.tool);
  if (name === 'subagent') return short(args?.agent);
  if (name === 'bg_run' || name === 'bg_delegate') return short(args?.name);
  return '';
}

function workersFromRun(run, source = 'async') {
  if (!run || run.state !== 'running' || run.endedAt || run.stopped) return [];
  const id = str(run.runId) || str(run.id);
  if (!id) return [];
  const steps = list(run.steps);
  const fallback = run.mode === 'single' ? [{agent:run.agent,status:'running'}] : [];
  const active = steps.length ? steps : fallback;
  return active.flatMap((step,i) => {
    if (step?.status !== 'running' || step.endedAt || step.stopped) return [];
    return [{
      id:`${source}:${id}:${step.childId ?? step.index ?? i}`,
      title:short(step.sessionName || step.label || step.agent) || 'Subagent',
      tool:short(step.currentTool), runId:id, callId:str(run.toolCallId),
      model:short(step.resolvedModel?.provider && step.resolvedModel?.model
        ? `${step.resolvedModel.provider}/${step.resolvedModel.model}`
        : step.model || step.requestedModel || run.model || run.requestedModel),
      ...(source==='live' ? {turns:step.turnCount,toolCount:step.toolCount,started:step.startedAt,
        tokens:step.tokens?.total ?? step.tokens,used:step.tokens?.window,limit:step.contextLimit} : {}),
      taskId:str(step.goalTaskId || run.goalTaskId), source
    }];
  });
}

module.exports = {toolTarget,workersFromRun};
