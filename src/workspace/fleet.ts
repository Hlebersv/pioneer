'use strict';

const {clean} = require('../shared/tool-display');

import {instructions,profile,researchTopics,Profile} from './research';
const roles = ['reviewer','evidence-auditor','oracle','researcher'];
const {projectRun,recentNodes} = require('../board/swarm');

function buildPlans(brief,lanes,models,mode:Profile={}) {
  if (typeof brief !== 'string' || !brief.trim() || brief.length > 4000) throw new Error('Provide a brief of up to 4,000 characters.');
  if (!Array.isArray(lanes) || !lanes.length || lanes.length > 4) throw new Error('Choose one to four agents.');
  return lanes.map((lane,index)=>{
    if (!roles.includes(lane?.agent) || !models.includes(lane.model)) throw new Error('Choose an available agent and model.');
    if (typeof lane.focus !== 'string' || lane.focus.length > 500) throw new Error('Focus must be at most 500 characters.');
    const focus = lane.focus.trim();
    const selection = {mode:mode.mode,topic:lane.topic === undefined ? mode.topic : lane.topic};
    const guidance = instructions(profile(selection,focus,brief));
    const task = [brief.trim(),focus && `Focus: ${focus}`,guidance,
      'Inspect and report only. Do not edit files, run deployments or delegate further.'].filter(Boolean).join('\n\n');
    const topic = focus.split(/\s+/).slice(0,2).join(' ').slice(0,50);
    const label = `Review ${index+1}${topic ? ' '+topic : ''}`;
    return {agent:lane.agent,model:lane.model,label,task,context:'fresh',async:true};
  });
}

function controlTarget(node,method) {
  if (!node || !['status','steer','stop'].includes(method)) throw new Error('Unknown Fleet target.');
  if (method !== 'status' && !node.active) throw new Error('This child is no longer active.');
  if (method === 'stop' && !node.single && !node.childId) throw new Error('No safe child-level stop target.');
  const params:{id:string;childId?:string;index?:number;message?:string;view?:string;lines?:number} = {id:node.id};
  if (method === 'stop' && !node.single) params.childId = node.childId;
  if (method !== 'stop' && !node.single) params.index = node.index;
  if (method === 'status') Object.assign(params,{view:'transcript',lines:80});
  return params;
}

async function catalog(pi) {
  const ping = await pi.fleet.request(pi.id,'ping');
  if (ping.sessionId !== pi.id || !ping.methods?.includes('spawn')) throw new Error('pi-subagents RPC is not available in this session.');
  const result = await pi.request('get_available_models');
  const models = (result.models || []).filter(m=>m.provider && m.id).map(m=>`${m.provider}/${m.id}`);
  if (!models.length) throw new Error('No configured models available in Pi.');
  return [...new Set(models)];
}

async function launch(pi,plans) {
  const results = await Promise.allSettled(plans.map(plan=>pi.fleet.request(pi.id,'spawn',plan)));
  const runIds = [];
  let accepted = 0;
  const text = results.map((r,i)=>{
    const prefix = `${plans[i].agent} · ${plans[i].model}`;
    if (r.status === 'rejected') return `${prefix}: ${clean(r.reason?.message) || 'No acknowledgement'}`;
    accepted++;
    if (typeof r.value?.runId === 'string') runIds.push(r.value.runId);
    const receipt = r.value?.runId || clean(r.value?.text).slice(0,350) || 'awaiting status';
    return `${prefix}: submitted · ${receipt}`;
  }).join('\n');
  return {text,runIds,submitted:accepted>0};
}

const inFlight = new WeakSet();
async function handleFleet({pi,m,nodes,valid,ui}) {
  if (!pi?.fleet || pi.closed) throw new Error('Resume this session to manage subagents.');
  const action = m.action;
  if (action === 'catalog') return {models:await catalog(pi),roles,researchTopics};
  if (action === 'launch') {
    if (inFlight.has(pi)) throw new Error('A launch is already pending.');
    inFlight.add(pi);
    try {
      const plans = buildPlans(m.brief,m.lanes,await catalog(pi),m);
      if (!valid()) return;
      const preview = plans.map((p,i)=>`${i+1}. ${p.agent} · ${p.model}\n${p.task}`).join('\n\n');
      const detail = `Folder: ${pi.cwd}\nFresh contexts. Selected providers may receive project data and charge for usage. Roles use your Pi configuration; this is not a sandbox.\n\n${preview}`;
      const ok = await ui.showWarningMessage(`Launch ${plans.length} parallel subagent(s)?`,{modal:true,detail},'Launch');
      if (ok !== 'Launch' || !valid()) return {text:'Launch cancelled.'};
      return await launch(pi,plans);
    } finally { inFlight.delete(pi); }
  }
  const node = nodes().find(item=>item.key === m.key);
  if (action === 'chat') {
    if (!node || (!node.single && !node.inspectId)) throw new Error('No individual transcript for this run.');
    // Structured inspection uses an RPC-only widget. In the TUI use the
    // package's session-scoped transcript API instead of reading child files.
    let chat;
    if (pi.bridge) {
      const result = await pi.fleet.request(pi.id,'status',controlTarget(node,'status'));
      chat = {tail:true,messages:[{role:'assistant',text:clean(result.text) || 'No transcript available.'}]};
    } else chat = await pi.childChat.read(node);
    const latest = nodes().find(item=>item.key===m.key);
    if (!valid() || latest?.id!==node.id || latest.inspectId!==node.inspectId ||
        latest.childId!==node.childId || latest.started!==node.started) {
      throw new Error('The selected agent changed. Reopen its chat.');
    }
    return {chat};
  }
  const target = controlTarget(node,action);
  if (action === 'steer') {
    const message = await ui.showInputBox({title:`Steer ${node.title} · ${node.id}`,prompt:'Send an instruction to this child'});
    if (!message?.trim()) return {text:'Instruction cancelled.'};
    target.message = message.trim();
  } else if (action === 'stop') {
    const ok = await ui.showWarningMessage(`Stop ${node.title}?`,{modal:true,detail:`Run ${node.id} · ${node.model}. This action cannot be undone.`},'Stop child');
    if (ok !== 'Stop child') return {text:'Stop cancelled.'};
  }
  if (!valid()) return;
  const current = nodes().find(item=>item.key===m.key);
  if (!current || current.index !== node.index || current.single !== node.single || current.id !== node.id ||
      current.childId !== node.childId || (action !== 'status' && !current.active)) throw new Error('Fleet changed. Select the child again.');
  const response = await pi.fleet.request(pi.id,action,target);
  if (action === 'stop') return {text:'Stop requested. The graph will update when Pi reports the final state.'};
  return {text:clean(response.text) || response.delivery || 'Request acknowledged.'};
}

module.exports = {roles,catalog,launch,projectRun,recentNodes,buildPlans,controlTarget,handleFleet};
