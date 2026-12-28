'use strict';


const path = require('node:path');
const {navigate,treeItems} = require('./commands');

const {short} = require('./model');
const {assertNoBackgroundWork} = require('./session');
async function pickModel(ui,pi,kind) {
  if (kind === 'model') {
    const {models} = await pi.request('get_available_models');
    const chosen = await ui.showQuickPick(models.map(m => ({label:m.id,description:m.provider})),
      {title:'Pi · Model',matchOnDescription:true});
    if (!chosen || pi.closed || pi.busy) return false;
    await pi.request('set_model',{modelId:chosen.label,provider:chosen.description});
  } else {
    const {levels} = await pi.request('get_available_thinking_levels');
    const level = await ui.showQuickPick(levels,{title:'Pi · Thinking'});
    if (!level || pi.closed || pi.busy) return false;
    await pi.request('set_thinking_level',{level});
  }
  const state = await pi.request('get_state');
  pi.model = state.model?.id;
  pi.thinking = state.thinkingLevel;
  pi.onChange();
}



async function sessionSettings(ui,pi,valid) {
  const state = await pi.request('get_state');
  const choices = [
    {label:'Auto-compaction',description:state.autoCompactionEnabled?'On':'Off',
      type:'set_auto_compaction',args:{enabled:!state.autoCompactionEnabled}},
    ...['steering','follow_up'].map(key=>{
      const mode = key==='steering' ? state.steeringMode : state.followUpMode;
      return {label:key==='steering'?'Steering delivery':'Follow-up delivery',description:mode,
        type:`set_${key}_mode`,args:{mode:mode==='all'?'one-at-a-time':'all'}};
    })
  ];
  const choice = await ui.showQuickPick(choices,{title:'Pi settings · select to toggle'});
  if (!choice || !valid()) return false;
  await pi.request(choice.type,choice.args);
  return true;
}

async function branch(dashboard,pi,type,arg,valid,prefill) {
  const ui=dashboard.ui;
  let selected;
  if (type !== 'clone') {
    const tree = type==='tree';
    let rows;
    if (tree) {
      rows = treeItems(await pi.request('get_tree')).map(item=>({
        ...item,label:'  '.repeat(Math.min(item.depth,10))+item.label
      }));
    } else {
      const {messages} = await pi.request('get_fork_messages');
      rows = messages.map(m=>({label:short(m.text),text:m.text,description:m.entryId,entryId:m.entryId}));
    }
    if (!rows.length) throw new Error('No message to select yet.');
    selected = arg ? rows.find(r=>r.entryId===arg) : await ui.showQuickPick(rows,{
      title:tree?'Navigate session tree · no summary':'Fork before a user message',matchOnDescription:true
    });
    if (arg && !selected) throw new Error('Unknown entry ID.');
    if (!selected || !valid() || pi.busy) return false;
    if (tree) {
      const ok = await ui.showWarningMessage('Change the active branch?',{
        modal:true,detail:`The current branch remains in history.\n${selected.label}`
      },'Navigate');
      if (ok!=='Navigate' || !valid() || !await navigate(pi,selected.entryId)) return false;
      if (selected.role==='user') prefill(pi.id,selected.text);
      return true;
    }
  }
  await dashboard.refresh();
  const source = dashboard.disk.get(pi.id);
  if (!source || !valid()) throw new Error('Wait for Pi to save this session before forking.');
  const copy = await dashboard.start(source,false,selected?.entryId);
  if (copy && selected) prefill(copy.id,selected.text);
  return !!copy;
}

function commandHost(dashboard,pi,web) {
  const ui=dashboard.ui;
  const valid = ()=>dashboard.views.has(web) && !dashboard.disposed && dashboard.context.active() &&
    dashboard.selected===pi.id && dashboard.clients.get(pi.id)===pi && !pi.closed && !pi.closing && !pi.yielding;
  return {
    valid,pickModel:pickModel.bind(null,ui),
    info:text=>void ui.showInformationMessage('Pi',{modal:true,detail:text}),
    copy:text=>ui.copy(text),
    settings:()=>sessionSettings(ui,pi,valid),
    branch:(type,arg)=>branch(dashboard,pi,type,arg,valid,(id,text)=>{
      if (typeof text==='string' && text) void web.postMessage({prefill:id,text});
    }),
    async research(arg) {
      const brief=arg || await ui.showInputBox({title:'Research question',prompt:'What should the swarm investigate?'});
      if(!brief?.trim() || !valid())return false;
      if(!pi.fleet || pi.busy || pi.waiting || pi.compacting)throw new Error('Use /research in an idle session.');
      const {researchFlow}=require('./research-command');
      void ui.showInformationMessage('Planning research with the current model…');
      const result=await researchFlow(brief,(method,params)=>pi.fleet.request(pi.id,method,params),
        async(title,detail)=>await ui.showWarningMessage(title,{modal:true,detail},'Launch')==='Launch',valid);
      if(valid()){
        if(result.submitted)web.postMessage({openBoard:true});
        void ui.showInformationMessage(result.text);
      }
      return result.submitted;
    },
    async confirmShell({command,excluded}) {
      const context = excluded ? 'Saved in history, excluded from model context.' :
        'Output will be included in the next model prompt.';
      return await ui.showWarningMessage('Run a local shell command?',{
        modal:true,detail:`Folder: ${pi.cwd}\n${context}\n\n${command}`
      },'Run') === 'Run';
    },
    async exportHtml(arg) {
      const filename=path.basename(arg || 'pi-session.html');
      if(!valid() || !await ui.showWarningMessage('Export session HTML?',{detail:'Download a copy of this session. It may contain sensitive text.'},'Download') || !valid()) return false;
      await ui.export(pi,filename);
      return true;
    },
    async quit() {
      if (await ui.showWarningMessage('Close this Pi process?',{modal:true},'Close')!=='Close' || !valid()) return false;
      await assertNoBackgroundWork(pi);
      if (!valid() || pi.busy || pi.shell) return false;
      await pi.close();
      return true;
    }
  };
}

module.exports = {commandHost,pickModel};
