'use strict';

const {WorkspaceResources}=require('./files');
const {Board}=require('./board');
const {randomUUID} = require('node:crypto');
const {Store} = require('./store');
const {owners,ownerFor,identity}=require('../bridge/terminal');
const {prepareResume} = require('./session');
const {tree, combineWorkers} = require('./model');
const {Pi} = require('./rpc');
const {BridgeClient} = require('./bridge-client');


const {forWeb}=require('../shared/tool-display');
const {activityFeed} = require('./activity');
const {selectedUsage} = require('./usage');
const {handleFleet} = require('./fleet');
const {Coordination}=require('./coordination');
const {RESULTS}=require('./subagent-results');
const {snapshot}=require('../shared/interactions');
const {catalog,execute,navigate,parseInput} = require('./commands');
const {commandHost,pickModel} = require('./command-host');
const {NewSession} = require('./new-session');

async function dialog(ui,e,cwd,id) {
  const title = `Pi · ${(id || "").slice(-6)} · ${cwd} — ${e.title || e.method}`;
  let value:string;
  switch (e.method) {
    case 'confirm': {
      const result = await ui.showWarningMessage(title,{modal:true,detail:e.message},'Confirm');
      return {confirmed:result === 'Confirm'};
    }
    case 'select':
      value = await ui.showQuickPick(e.options || [],{title,ignoreFocusOut:true});
      break;
    case 'input':
    case 'editor':
      value = await ui.showInputBox({title,placeHolder:e.placeholder,value:e.prefill,ignoreFocusOut:true});
      break;
    case 'notify':
      void ui.showInformationMessage(`${title}: ${e.message}`);
      return;
    default: return;
  }
  return value == null ? {cancelled:true} : {value};
}

export class Dashboard {
  private readonly coordination=new Coordination();
  declare context:WorkspaceContext;
  declare ui:import('./ui').WorkspaceUI;
  declare board:import('./board').Board;
  declare clients:Map<string,SessionClient>;
  declare starting:Set<SessionClient>;
  declare disk:Map<string,SessionRow>;
  declare activity:Map<string,SessionActivity>;
  declare terminals:Map<string,Owner[]>;
  declare store:import('./store').Store;
  declare views:Set<ViewChannel>;
  declare drafts:Map<ViewChannel,Set<string>>;
  declare resources:import('./files').WorkspaceResources;
  declare toolToggles:Set<string>;
  declare expandAll:boolean;
  declare limit:number;
  declare newSession:import('./new-session').NewSession;
  declare disposed:boolean;
  declare authorized:boolean;
  declare permission?:Promise<unknown>;
  declare interval?:NodeJS.Timeout;
  declare last?:string;
  declare scanning:boolean;
  declare scanAgain:boolean;
  declare issue:string;
  declare refreshTimer?:NodeJS.Timeout;
  declare selected?:string;
  declare timer?:NodeJS.Timeout;
  declare sentOffset:number;
  declare sentSession?:string;
  declare toolSession?:string;
  declare shutdown?:Promise<PromiseSettledResult<unknown>[]>;
  constructor(context) {
    this.context = context;
    this.ui=context.ui;
    this.board=new Board(this);
    this.clients = new Map();
    this.starting = new Set();
    this.disk = new Map();
    this.activity = new Map();
    this.terminals = new Map();
    this.store = new Store();
    this.views = new Set();
    this.drafts = new Map();
    this.resources=new WorkspaceResources(context.ui);
    this.toolToggles = new Set();
    this.expandAll = false;
    this.limit = 80;
    this.newSession = new NewSession({
      valid:web=>this.views.has(web) && !this.disposed && this.context.active() && this.authorized,
      workspaces:()=>[{scheme:'file',fsPath:context.cwd}],
      pick:cwd=>this.ui.pickFolder(cwd || context.cwd),
      confirm:async cwd=>await this.ui.showWarningMessage('Start a new chat outside the workspace?',{
        modal:true,detail:`Pi can run commands and load project extensions in this folder. Only continue if you trust it.\n\n${cwd}`
      },'Start chat')==='Start chat',
      launch:options=>this.launch(options)
    });
  }

  async authorize() {
    if(!this.authorized) {
      this.permission ??= this.ui.showInformationMessage('Open Pioneer on this host?',{
        access:true,detail:'View Pi session history, tasks and subagent runs across all projects. This workspace can start Pi processes, send prompts and run tools. Only continue on a trusted host.'
      },'Open workspace');
      const permission=this.permission;
      const decision=await permission;
      if(permission!==this.permission || this.disposed) return;
      this.authorized=Boolean(decision);
      this.permission=undefined;
    }
    if (!this.views.size) return;
    if (!this.authorized) { this.broadcast({locked:true}); return; }
    this.interval ??= setInterval(() => void this.refresh(),2000);
    this.last = undefined;
    if (this.scanning) return;
    await this.refresh();
  }

  broadcast(message) {
    for (const web of this.views) void web.postMessage(message);
  }

  error(e) { void this.ui.showErrorMessage(`Pi: ${e.message}`); }

  async refresh() {
    if (!this.views.size || !this.authorized || this.disposed) return;
    if (this.scanning) { this.scanAgain = true; return; }
    this.scanning = true;
    try {
      this.disk = await this.store.scan(() => !this.views.size);
      this.terminals = await owners();
      const cwds = new Map([...this.disk].map(([id,row])=>[id,row.cwd]));
      const files = new Map([...this.disk].map(([id,row])=>[id,row.file]));
      for (const [id,pi] of this.clients) {
        cwds.set(id,pi.cwd);
        if (pi.file) files.set(id,pi.file);
      }
      this.activity = await this.store.activity(cwds.keys(),cwds,files);
      this.issue = '';
    } catch (e) { this.issue = e.message; }
    finally {
      this.scanning = false;
      this.render();
      if (this.scanAgain) {
        this.scanAgain=false;
        this.queueRefresh();
      }
    }
  }

  queueRefresh() {
    if (this.refreshTimer || this.disposed) return;
    this.refreshTimer = setTimeout(()=>{
      this.refreshTimer = undefined;
      void this.refresh();
    },25);
  }

  private origin?:{id:string;partial:string;thinking:boolean;summary:string};
  private research=new Map<string,Map<string,{label:string;text:string}>>();

  observe(frame:Wire) {
    const id=String(frame.id);
    const client=this.clients.get(id);
    if(frame.research){
      if(!client || client.closed)this.researchUpdate(frame);
      return;
    }
    const last=this.origin;
    const partial=String(frame.partial || '');
    this.origin={id,partial,thinking:!!frame.thinking,summary:String(frame.summary || '')};
    if(client && !client.closed)return;
    if(last && last.partial===partial && last.thinking===this.origin.thinking && last.summary===this.origin.summary)return;
    if(!this.authorized || this.disposed || this.selected!==id)return;
    if(last?.partial && !partial)this.queueRefresh();
    if(last && last.thinking===this.origin.thinking && last.summary===this.origin.summary &&
       partial.startsWith(last.partial) && this.delta(id,last.partial.length,partial.slice(last.partial.length)))return;
    this.changed({urgent:true});
  }

  private researchUpdate(frame) {
    const {id,key,label,text}=frame;
    const drafts=this.research.get(id) || new Map();
    if(typeof key!=='string' || typeof label!=='string' || typeof text!=='string')return;
    if(!text)drafts.delete(key);
    else drafts.set(key,{label,text});
    if(drafts.size)this.research.set(id,drafts);
    else this.research.delete(id);
    if(this.authorized && this.selected===id && this.sentSession===id)
      this.broadcast({researchStream:true,id,research:[...drafts.values()]});
  }

  private delta(id:string,offset:number,delta:string) {
    if(!this.last || this.sentSession!==id || this.sentOffset!==offset)return false;
    this.sentOffset+=delta.length;
    this.broadcast({stream:true,id,offset,delta});
    return true;
  }

  changed(event) {
    if (this.disposed || !this.views.size || !this.authorized) return;
    if (event?.fleet) { this.queueRefresh(); return; }
    if (event?.research) {
      if(this.clients.get(event.frame.id)===event.research)this.researchUpdate(event.frame);
      return;
    }
    if (event?.stream) {
      const client = event.stream;
      if (this.selected!==client.id || this.clients.get(client.id)!==client) return;
      if (this.delta(client.id,event.offset,event.delta)) return;
      this.render();
      return;
    }
    if (event?.urgent) { this.render(); return; }
    this.timer ??= setTimeout(()=>{
      this.timer = undefined;
      this.render();
    },8);
  }

  local(id) {
    return this.context.plans.get(`plan:${id}`,{tasks:[],bindings:{}});
  }

  row(id,pi) {
    const row = this.disk.get(id);
    return pi?.bridge && !pi.closed ? this.store.branch(row,pi.leaf) : row;
  }

  summary(id) {
    const pi = this.clients.get(id);
    const row = this.row(id,pi);
    const local = this.local(id), activity = this.activity.get(id);
    const tools = pi ? [...pi.tools.values()] : [];
    const workers = combineWorkers(activity?.workers || [],tools.flatMap(t => t.workers));
    const {tasks, agents} = tree(pi?.branchTasks || row?.tasks || [],local.tasks,workers,local.bindings);
    return {
      id, title:pi?.title || row?.title || (pi && !pi.closed && !pi.chat.length ? 'New session' : `Session ${id.slice(-6)}`), cwd:pi?.cwd || row?.cwd,
      shell:!!pi?.shell,compacting:!!pi?.compacting,
      bgRunning:activity?.jobs.filter(job => job.status === "running").length || 0,
      mtime:Math.max(row?.mtime || 0,pi?.mtime || 0), model:pi?.model, thinking:pi?.thinking,
      terminal:!!row && this.terminals.has(identity(id,row.file)),
      bridge:!!pi?.bridge && !pi.closed, waiting:!!pi?.waiting,queued:!!pi?.queued,
      questionCount:(pi?.questions?.length || 0)+(pi?.permission?1:0),
      managed:!!pi && !pi.closed && !pi.yielding, busy:!!pi?.busy, closed:pi?.closed,
      readOnly:!!pi?.handedOff,transferring:!!pi?.yielding,
      tools:tools.map(t => t.name), tasks, agents, canFork:!!row && !pi?.yielding && (!pi || !!pi.closed)
    };
  }

  render() {
    if (!this.views.size || !this.authorized) return;
    const ids = new Set([...this.disk.keys(),...this.clients.keys()]);
    const sessions = [...ids].map(id => this.summary(id)).sort((a,b) => b.mtime-a.mtime);
    if (!ids.has(this.selected)) this.selected = sessions.find(s=>s.agents.length)?.id ?? sessions[0]?.id;
    const selected = this.selected;
    const pi = this.clients.get(selected);
    const row = this.row(selected,pi);
    for(const id of this.research.keys()){
      if(id!==this.origin?.id && (!this.clients.has(id) || this.clients.get(id).closed))this.research.delete(id);
    }
    let messages = pi?.chat || row?.chat || [];
    if (pi?.bridge || (pi?.closed && row && (pi.handedOff || row.mtime >= pi.mtime))) {
      messages = row?.chat || [];
    }
    this.resources.index(selected,messages,pi?.cwd || row?.cwd);
    if (this.toolSession !== selected) {
      this.toolSession = selected;
      this.toolToggles.clear();
    }
    const display = msg => forWeb(msg,this.expandAll !== this.toolToggles.has(msg.callId));
    const {jobs,reports} = activityFeed(messages,this.activity.get(selected)?.jobs || []);
    const visible = messages.slice(-this.limit).filter(msg=>
      !(pi?.bridge && msg.unconfirmed && pi.tools.has(msg.callId)));
    const bindings = selected ? this.local(selected).bindings : {};
    const fleet = (this.activity.get(selected)?.nodes || []).map(item=>{
      const task = bindings[item.key] ?? bindings[`run:${item.id}`];
      return task===undefined ? item : {...item,task};
    });
    this.board.update(selected,messages);
    const chat=visible.map(msg=>{
      const result=msg[RESULTS];
      const shown=display(msg);
      if(!result?.length) return shown;
      const at=messages.lastIndexOf(msg);
      return {...shown,outputs:result.map((item,index)=>({key:`result:${at}:${index}`,title:item.title,kind:item.kind}))};
    });
    const origin=(!pi || pi.closed) && this.origin?.id===selected ? this.origin : undefined;
    const activity=origin ? (origin.thinking || origin.summary ?
      [{role:'thinking',running:origin.thinking,text:origin.summary}] : []) : (pi?.liveActivity() || []).map(display);
    const view = {sessions,selected,issue:this.issue,chat,watching:!!origin,
      research:[...(this.research.get(selected)?.values() || [])],
      ...snapshot(pi),
      attaching:[...this.starting].find(client=>client.bridge)?.id,
      links:this.resources.links.length,hasFiles:this.resources.candidates.length > 0,
      reviewer:pi?.reviewer.view(),usage:selectedUsage(row,pi),
      commands:catalog(pi?.commands,pi?.bridge && !pi.closed),mcp:pi?.mcp || {},catalogError:pi?.catalogError,
      resourceVersion:this.resources.version,activity,
      more:messages.length > this.limit,offset:Math.max(0,messages.length-this.limit),partial:origin?.partial ?? pi?.partial,
      fleet,
      jobs,reports,bgStatus:pi?.bgStatus,lensStatus:pi?.lensStatus,starting:this.starting.size > 0};
    const json = JSON.stringify(view);
    if (json === this.last && this.sentOffset===(view.partial?.length || 0)) return;
    this.sentSession=selected;
    this.sentOffset=view.partial?.length || 0;
    this.last = json;
    this.broadcast(view);
  }

  async connectTerminal(source,owner) {
    if (this.starting.size || this.selected!==source.id || !this.summary(source.id).canFork) return;
    const client = new BridgeClient(source,event=>{
      // The terminal connection outlives a browser tab. Hand new requests
      // back to Pi while there is no event stream to receive them.
      if(event?.urgent && client.permission && this.context.viewerOnline?.()===false) client.reviewUnavailable();
      this.changed(event);
    },()=>this.queueRefresh());
    this.starting.add(client);
    this.render();
    try {
      await client.connect(owner);
      if (client.closed || this.disposed || !this.views.size || !this.context.active() ||
          this.selected!==source.id || this.disk.get(source.id)?.file!==source.file) {
        client.close();
        return;
      }
      this.clients.set(client.id,client);
      this.broadcast({started:client.id});
      return client;
    } catch (error) {
      client.close();
      throw new Error(`Bridge: ${error.message} No RPC copy was started.`);
    } finally {
      this.starting.delete(client);
      this.render();
    }
  }

  async start(source:SessionRow,resume = false,forkEntry?:string) {
    if (this.starting.size || !this.context.active()) return;
    let cwd = source?.cwd;
    if (!resume) {
      const folder=await this.ui.pickFolder(cwd || this.context.cwd);
      if(!folder) return;
      cwd=folder.fsPath;
    }
    if (this.starting.size || !this.views.size) return;
    const owner = resume ? ownerFor(await owners(),source) : undefined;
    if (owner) return this.connectTerminal(source,owner);
    let title = 'Start Pi?', action = 'Start';
    let warning = source ? 'This creates a copy of the conversation with a new ID.' : '';
    if (resume) {
      title = 'Resume this Pi session?';
      action = 'CLI closed, resume';
      warning = 'No terminal bridge detected. Close all other copies first to avoid losing messages.';
    }
    const ok = await this.ui.showWarningMessage(title,{
      modal:true,detail:`${warning}\nPi can run commands and load extensions from ${JSON.stringify(cwd)}`
    },action);
    if (!ok || this.starting.size || !this.views.size || this.disposed) return;
    if (source && (this.selected !== source.id || !this.disk.has(source.id))) return;
    if (resume && !this.summary(source.id).canFork) return;
    return this.launch({cwd,source,resume,owner,forkEntry});
  }

  openNew(web) {
    if (this.starting.size) return;
    const cwd = this.selected ? this.summary(this.selected).cwd : undefined;
    return this.newSession.open(web,cwd);
  }

  async launch({cwd,source,resume=false,owner,forkEntry,name}:LaunchOptions) {
    if (this.starting.size || !this.views.size || this.disposed || !this.context.active()) return;
    const locks=this.context.locks;
    const pi = new Pi(cwd,event=>this.changed(event),dialog.bind(null,this.ui),source,resume,locks);
    this.starting.add(pi);
    this.render();
    try {
      const valid = () => !this.disposed && this.views.size > 0 && this.context.active() &&
        this.selected === source?.id && this.disk.get(source.id)?.file === source.file;
      await pi.start(undefined,true,row=>prepareResume(row,owner,valid));
      if (this.disposed || !this.views.size || (resume && this.selected !== source.id)) { await pi.close(); return; }
      if (!source && name) {
        try {
          await pi.request('set_session_name',{name});
          pi.title = name;
        } catch (error) {
          await pi.close();
          throw error;
        }
      }
      if (forkEntry) {
        try {
          if (!await navigate(pi,forkEntry)) { await pi.close(); return; }
        } catch (error) { await pi.close(); throw error; }
      }
      this.clients.set(pi.id,pi);
      void pi.loadRuntime();
      try {
        await pi.offerHandoff({
          valid:()=>!this.disposed && this.context.active() && this.clients.get(pi.id) === pi,
          hasDraft:()=>[...this.drafts.values()].some(ids=>ids.has(pi.id)),
          onRelease:()=>{
            void this.ui.showInformationMessage(`Pi · Session ${pi.id.slice(-6)} was taken over in the terminal. History stays open here.`);
            void this.refresh();
          }
        });
      } catch (error) {
        void this.ui.showWarningMessage(`Pi: terminal takeover is unavailable: ${error.message}`);
      }
      this.selected = pi.id;
      this.limit = 80;
      this.broadcast({started:pi.id});
      return pi;
    } finally { this.starting.delete(pi); this.render(); }
  }

  async editPlan(m, summary) {
    const local = this.local(m.id);
    const known = id => !id || summary.tasks.some(t => t.id === id);
    if (m.type === 'add' && known(m.parent) && local.tasks.length < 100) {
      const title = await this.ui.showInputBox({title:m.parent ? 'New subtask' : 'New task',
        prompt:'Local dashboard plan only. This does not change Pi goals.'});
      if (!title?.trim()) return;
      local.tasks.push({id:`local:${randomUUID()}`,title:title.trim().slice(0,160),parent:m.parent||'',status:'pending'});
    } else if (m.type === 'cycle') {
      const task = local.tasks.find(t => t.id === m.task);
      if (!task) return;
      task.status = {pending:'start',start:'complete',complete:'pending'}[task.status];
    } else if (m.type === 'assign' && known(m.task) && summary.agents.some(w => w.id === m.agent)) {
      local.bindings[m.agent] = m.task;
    } else return;
    await this.context.plans.update(`plan:${m.id}`,local);
    this.render();
  }

  async submit(m,web) {
    let accepted = false;
    try {
      if (m.id !== this.selected || typeof m.message !== 'string' || !m.message.trim()) return;
      const input = parseInput(m.message);
      if (input.type==='slash' && input.name==='new') {
        accepted = !!await this.openNew(web);
        return;
      }
      if (input.type==='slash' && input.name==='resume') {
        const choices = [...new Set([...this.disk.keys(),...this.clients.keys()])].map(id=>{
          const row = this.summary(id);
          return {id,label:row.title,description:row.cwd,detail:id,mtime:row.mtime};
        }).sort((a,b)=>b.mtime-a.mtime);
        const choice = input.arg ? choices.find(c=>c.id===input.arg) :
          await this.ui.showQuickPick(choices,{title:'Resume session',matchOnDescription:true,matchOnDetail:true});
        if (input.arg && !choice) throw new Error('Session ID not found.');
        if (choice && this.views.has(web) && this.selected===m.id) {
          this.selected = choice.id;
          this.limit = 80;
          this.render();
          accepted = true;
        }
        return;
      }
      let pi = this.clients.get(m.id);
      if (pi?.yielding || pi?.handedOff) return;
      if (!pi || pi.closed) {
        const saved = this.disk.get(m.id);
        if (!saved) throw new Error('The session file is not available yet. Refresh your history.');
        if (this.starting.size) throw new Error('Wait for Pi to start and send your message again.');
        pi = await this.start(saved,true);
      }
      if (!pi || pi.closed || pi.id !== m.id || this.selected !== m.id ||
          !this.views.has(web) || this.disposed || !this.context.active()) return;
      pi.controlOps = (pi.controlOps || 0)+1;
      try {
        accepted = await execute(pi,m.message,commandHost(this,pi,web));
      } finally { pi.controlOps--; }
    } finally {
      void web.postMessage(accepted ? {sent:m.id,message:m.message} : {failed:m.id});
    }
  }

  async rememberFleetTask(id,taskId,reply) {
    if (!reply?.runIds?.length || !taskId || !this.summary(id).tasks.some(t=>t.id===taskId)) return;
    const local = this.local(id);
    for (const runId of reply.runIds) local.bindings[`run:${runId}`] = taskId;
    try { await this.context.plans.update(`plan:${id}`,local); }
    catch { reply.text += '\nAgents submitted, but task assignment could not be saved.'; }
  }

  async handle(m,web) {
    if (!this.views.has(web) || !this.context.active() || !m) return;
    if (m.type === 'ready') return this.authorize();
    if (!this.authorized) return;
    if (m.type === 'draft' && typeof m.id === 'string') {
      const drafts = this.drafts.get(web);
      if (m.present) drafts.add(m.id);
      else drafts.delete(m.id);
      return;
    }
    if (m.type === 'sync') { this.last = undefined; return this.render(); }
    if(m.type==='reviewShown' && m.id===this.selected) return this.clients.get(m.id)?.reviewShown?.(m);
    if (m.type === 'answer' || m.type==='reviewDecision') {
      const owner = this.clients.get(m.id);
      try {
        if (m.id!==this.selected || !owner || owner.closed || owner.yielding) throw new Error('The active session changed.');
        if (m.type==='reviewDecision') await owner.decide(m);
        else await owner.answer(m);
        void web.postMessage({answerResult:true,id:m.id,nonce:m.nonce});
      } catch (error) {
        void web.postMessage({answerResult:true,id:m.id,nonce:m.nonce,error:error.message});
      }
      return;
    }
    if (m.type === 'new') return this.openNew(web);
    if (m.type === 'newSession') return this.newSession.handle(web,m);
    if (m.type === 'send') return this.submit(m,web);
    if (!this.clients.has(m.id) && !this.disk.has(m.id)) return;
    if (m.type === 'select') {
      this.selected = m.id;
      this.limit = 80;
      return this.render();
    }
    if (m.id !== this.selected) return;
    const pi = this.clients.get(m.id);
    if (pi?.yielding) return;
    if (m.type === 'graph') return web.postMessage({openBoard:true});
    if (m.type==='openOutput') return this.board.output(m.id,m.key);
    if (m.type==='outputs') return this.board.outputs();
    if (m.type === 'disconnect' && pi?.bridge) { pi.close(); return; }
    if (m.type === 'runtime' && pi && !pi.closed) return pi.loadRuntime();
    if (m.type === 'reviewer' && pi && !pi.closed) {
      const valid = ()=>this.views.has(web) && !this.disposed && this.context.active() &&
        this.selected===m.id && this.clients.get(m.id)===pi;
      pi.controlOps = (pi.controlOps || 0)+1;
      try { await pi.reviewer.change(m.enabled,valid); }
      finally { pi.controlOps--; this.last = undefined; this.render(); }
      return;
    }
    if(m.type==='team'){
      const valid=()=>this.views.has(web) && !this.disposed && this.context.active() && this.authorized &&
        this.selected===m.id && this.clients.get(m.id)===pi && !pi?.closed && !pi?.yielding;
      const response:{teamReply:true;id:string;request:number;error?:string;result?:unknown}={teamReply:true,id:m.id,request:m.request};
      if(pi) pi.controlOps=(pi.controlOps || 0)+1;
      try {
        if(!pi?.fleet || pi.closed) throw new Error('Connect or resume to use the team board.');
        response.result=await this.coordination.handle({id:m.id,file:pi.file || this.disk.get(m.id)?.file,pi,ui:this.ui,valid},m);
        if(m.action==='launch') this.queueRefresh();
      } catch(error){response.error=error.message;}
      finally {if(pi) pi.controlOps--;}
      if(this.views.has(web)) void web.postMessage(response);
      return;
    }
    if (m.type === 'fleet') {
      const valid = () => this.views.has(web) && !this.disposed && this.context.active() &&
        this.selected === m.id && this.clients.get(m.id) === pi && !pi?.closed;
      const nodes = () => this.activity.get(m.id)?.nodes || [];
      let reply:{submitted?:boolean;runIds?:string[];text?:string;error?:string};
      if (pi) pi.controlOps = (pi.controlOps || 0)+1;
      try {
        reply = await handleFleet({pi,m,nodes,valid,ui:this.ui});
        if (reply?.submitted) await this.rememberFleetTask(m.id,m.taskId,reply);
        if (reply?.submitted || m.action === 'stop') void this.refresh();
      } catch (error) { reply = {error:error.message}; }
      finally { if (pi) pi.controlOps--; }
      if (this.views.has(web)) void web.postMessage({fleetReply:true,id:m.id,request:m.request,...reply});
      return;
    }
    if (m.type === 'more') { this.limit += 80; return this.render(); }
    if (m.type === 'jobLog' && typeof m.jobId === 'string') {
      const file = await this.store.taskLog(m.id,m.jobId);
      if (!file) return this.ui.showInformationMessage('This task log is no longer available.');
      return this.resources.log(file);
    }
    if (m.type === 'expandTools') {
      if (typeof m.callId === 'string') {
        if (!this.toolToggles.delete(m.callId)) this.toolToggles.add(m.callId);
      } else {
        this.toolToggles.clear();
        this.expandAll = !this.expandAll;
      }
      return this.render();
    }
    if (['fork','resume'].includes(m.type) && this.summary(m.id).canFork) {
      return this.start(this.disk.get(m.id),m.type === 'resume');
    }
    if (this.resources.id === m.id && m.type === 'open') return this.resources.open(m.target);
    if (this.resources.id === m.id && ['links','files'].includes(m.type)) {
      const version = this.resources.version;
      const items = await this.resources.list(m.type);
      if (this.selected === m.id && this.resources.version === version) {
        void web.postMessage({resourceList:m.type,id:m.id,items,version});
      }
      return;
    }
    if (['add','assign','cycle'].includes(m.type)) return this.editPlan(m,this.summary(m.id));
    if (!pi || pi.closed) return;
    if (['model','thinking'].includes(m.type) && !pi.busy) {
      pi.controlOps = (pi.controlOps || 0)+1;
      try { return await pickModel(this.ui,pi,m.type); }
      finally { pi.controlOps--; }
    }
    if (m.type === 'stop' && pi.shell) return pi.request('abort_bash');
    if (m.type === 'stop' && pi.busy) return pi.request('abort');
    if (m.type === 'close' && !pi.bridge && !pi.busy && !pi.shell && !pi.compacting) {
      pi.close();
      pi.finish('Session closed');
      return;
    }
  }

  dispose() {
    if (this.disposed) return this.shutdown;
    this.disposed = true;
    this.board.dispose();
    this.ui.close();
    clearInterval(this.interval);
    clearTimeout(this.timer);
    clearTimeout(this.refreshTimer);
    this.shutdown = Promise.allSettled([...this.clients.values(),...this.starting].map(pi => pi.close()));
    return this.shutdown;
  }
}

module.exports={Dashboard};
