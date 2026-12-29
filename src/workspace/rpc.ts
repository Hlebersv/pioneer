'use strict';

const {spawn} = require('node:child_process');
const {randomUUID} = require('node:crypto');
const {existsSync} = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {chatMessage, workersFromRun, short, thinkingItem, toolTarget, toolSummary} = require('./model');
const {BODY,callBody,resultBody,clean} = require('../shared/tool-display');
const {displayDraft,updateDraft,compaction}=require('../shared/live');
import {RpcQuestions} from './rpc-questions';
const {rpcArgs, verifySource, lease, assertNoBackgroundWork} = require('./session');
const {listenEditor} = require('../bridge/terminal');
const {FleetChannel} = require('./fleet-channel');
const {ChildChat} = require('./child-chat');
const {SessionReviewer,statusKey} = require('./reviewer');
const {projectQueue,setQueue}=require('../shared/interactions');
const {mcpRows,nativeMcp} = require('./commands');
const {measurements} = require('./usage');

export class Pi {
  declare childChat:import('./child-chat').ChildChat;
  declare reviewer:import('./reviewer').SessionReviewer;
  declare commands:CommandInfo[];
  declare mcp:{builtin?:Wire[];adapter?:Wire[]};
  declare source?:SessionRow;
  declare resume:boolean;
  declare release?:()=>Promise<void>;
  declare locks?:string;
  declare chat:ChatRow[];
  declare cwd:string;
  declare child?:import('node:child_process').ChildProcessWithoutNullStreams;
  declare fleet?:import('./fleet-channel').FleetChannel;
  declare onChange:(event?:Wire)=>void;
  declare closed?:string;
  declare busy:boolean;
  declare compacting:boolean;
  declare summaryText:string;
  declare done?:Promise<void>;
  declare unpublish?:()=>void;
  declare id:string;
  declare file?:string;
  declare thinking:string;
  declare title:string;
  declare model:string;
  declare closing:boolean;
  declare running:boolean;
  declare shell?:{id:string; command:string; excluded:boolean; output:string; started:number};
  declare tools:Map<string,{name:string;target?:string;path?:string;started:number;workers:AgentRow[];[key:symbol]:Wire}>;
  declare pending:Map<string,RpcCall>;
  declare interactions:number;
  declare controlOps:number;
  declare yielding:boolean;
  declare handedOff:boolean;
  declare catalogError:string;
  declare bridge:boolean;
  declare statsPending:boolean;
  declare statsDirty:boolean;
  declare usage?:Metrics;
  declare readingMcp:boolean;
  declare mtime:number;
  declare branchTasks?:TaskRow[];
  declare dialog:(event:Wire,cwd:string,id:string)=>Promise<Wire>;
  declare drafts:Map<number,{id:string;name:string;display?:Wire;target?:string}>;
  declare thinkingSince?:number;
  declare compaction?:ChatRow;
  declare partial:string;
  declare calls:Map<string,{name:string;arguments:Wire}>;
  declare mcpChanged:boolean;
  declare lensStatus:string;
  declare bgStatus:string;
  declare queue?:QueueSnapshot;
  declare queued:boolean;
  declare waiting?:boolean;
  declare questions:Questionnaire[];
  declare permission?:Review;
  private readonly rpcQuestions=new RpcQuestions(
    (id,value)=>this.write({type:'extension_ui_response',id,value}),
    items=>{this.questions=items;this.onChange({urgent:true});}
  );
  constructor(cwd, onChange, dialog, source, resume = false, locks) {
    this.childChat = new ChildChat(this);
    this.reviewer = new SessionReviewer(this);
    this.commands = [];
    this.mcp = {};
    Object.assign(this,{cwd,onChange,dialog, source, resume, locks, chat:source?.chat.slice() || [],
      drafts:new Map(), calls:new Map(), tools:new Map(), pending:new Map(), busy:false, partial:'', title:'', mtime:Date.now()});
  }

  async start(launch = spawn,enableFleet = false,prepare) {
    const local = path.join(os.homedir(),'.pi','agent','bin','pi');
    const args = rpcArgs(this.source,this.resume);
    if (this.resume) this.release = await lease(this.locks,this.source.id);
    let child:import('node:child_process').ChildProcessWithoutNullStreams;
    try {
      if (this.source) await verifySource(this.source);
      if (this.resume && prepare) {
        this.source = await prepare(this.source);
        await verifySource(this.source);
        this.chat = this.source.chat.slice();
      }
      const opts:import('node:child_process').SpawnOptions = {cwd:this.cwd,shell:false};
      if (enableFleet) {
        args.push('--extension',path.join(__dirname,'fleet-bridge.mts'));
        opts.stdio = ['pipe','pipe','pipe','pipe'];
        opts.env = {...process.env,PIONEER_PARENT_PID:String(process.pid)};
      }
      child = this.child = launch(existsSync(local) ? local : 'pi',args,opts);
      if (enableFleet) this.fleet = new FleetChannel(child.stdio[3],servers=>{
        this.mcp.adapter = mcpRows(servers);
        this.onChange();
      },()=>this.onChange({fleet:true}),delta=>{
        if (this.closed || !this.busy || this.compacting || typeof delta!=='string') return;
        this.summaryText=((this.summaryText || '')+delta).slice(-12000);
        this.onChange();
      },(sessionId,review)=>{
        if(this.closed || (sessionId && sessionId!==this.id))return;
        this.permission=review;
        this.onChange({urgent:true});
      },frame=>this.researchProgress(frame));
    } catch (e) {
      await this.release?.();
      throw e;
    }
    this.done = new Promise(resolve => {
      child.once('close',()=>{
        this.unpublish?.();
        resolve(this.release?.());
      });
    });
    child.on('error', e => this.finish(e.message));
    child.on('close', code => this.finish(`Pi exited (${code})`));
    child.stdin.on('error', e => this.finish(e.message));
    child.stderr.resume(); // Never put raw stderr (potentially containing secrets) in the dashboard.
    let buffer = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      const records = (buffer+chunk).split('\n');
      buffer = records.pop();
      for (const record of records) {
        if (!record.trim()) continue;
        let event:Wire;
        try { event = JSON.parse(record); } catch { continue; }
        this.event(event);
      }
    });
    try {
      const state = await this.request('get_state');
      if (!state?.sessionId) throw new Error('Pi did not return a session ID');
      if (this.resume && (state.sessionId !== this.source.id ||
          (state.sessionFile && path.resolve(state.sessionFile) !== path.resolve(this.source.file)))) {
        throw new Error('Pi opened a different session. No message sent.');
      }
      if (!this.resume && this.locks) this.release = await lease(this.locks,state.sessionId);
      if (this.closed) { await this.release?.(); throw new Error(this.closed); }
      this.id = state.sessionId;
      this.file = state.sessionFile || (this.resume ? this.source.file : undefined);
      this.thinking = short(state.thinkingLevel);
      this.title = short(state.sessionName);
      this.model = short(state.model?.id);
      return this;
    } catch (error) {
      this.close();
      throw error;
    }
  }

  async offerHandoff(options) {
    if (!this.file || this.closed || this.closing) return;
    const row = {id:this.id,file:this.file,cwd:this.cwd};
    const stop = await listenEditor(row,connected=>this.transfer(row,connected,options),options.home);
    if (this.closed || this.closing) stop?.();
    else this.unpublish = stop;
  }

  assertTransferable(connected,options) {
    if (!connected() || !options.valid() || this.closing || this.closed) throw new Error('Session ownership changed.');
    if (options.hasDraft()) throw new Error('Save or clear the Pioneer draft before taking over.');
    if (this.busy || this.running || this.shell || this.compacting || this.tools.size || this.pending.size || this.interactions || this.questions?.length || this.permission ||
        this.controlOps || this.fleet?.pending.size) throw new Error('Pi is busy in Pioneer. Retry when idle.');
  }

  async transfer(row,connected,options) {
    this.assertTransferable(connected,options);
    this.yielding = true;
    this.onChange();
    try {
      await assertNoBackgroundWork(row,options.store);
      this.assertTransferable(connected,options);
      const state = await this.request('get_state');
      if (state.sessionId !== row.id || !state.sessionFile ||
          path.resolve(state.sessionFile) !== path.resolve(row.file)) throw new Error('Pioneer session changed.');
      if (state.isStreaming || state.isCompacting || state.pendingMessageCount) {
        throw new Error('Pi has pending work in Pioneer. Retry when idle.');
      }
      this.assertTransferable(connected,options);
      // EOF is Pi's graceful shutdown path. Never abort a turn, signal the
      // process, or acknowledge before both the writer and the lease are gone.
      this.closing = true;
      this.fleet?.close();
      this.child.stdin.end();
      await this.done;
      if (this.child.exitCode !== 0) throw new Error('Pi did not exit cleanly. Verify the session before retrying.');
      this.handedOff = true;
      this.closed = 'Session taken over by the terminal';
      options.onRelease?.();
    } finally {
      this.yielding = false;
      this.onChange();
    }
  }

  write(record) {
    if (!this.child.stdin.writable) throw new Error('Pi disconnected');
    this.child.stdin.write(`${JSON.stringify(record)}\n`);
  }

  request(type, params = {},id = randomUUID()) {
    if (this.closing || this.closed || (this.yielding && type !== 'get_state')) {
      return Promise.reject(new Error('Pi is transferring or closed.'));
    }
    return new Promise<RpcData>((resolve,reject) => {
      const longRunning = type==='bash' || type==='compact';
      const timer = longRunning ? undefined : setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Pi: ${type} timed out`));
      }, 60000);
      this.pending.set(id,{resolve,reject,timer});
      try { this.write({id,type,...params}); }
      catch (err) { clearTimeout(timer); this.pending.delete(id); reject(err); }
    });
  }

  async loadCommands() {
    const {commands} = await this.request('get_commands');
    this.commands = Array.isArray(commands) ? commands : [];
    this.catalogError = '';
    this.onChange();
    return this.commands;
  }

  async refreshUsage() {
    if (this.bridge || !this.id || this.closed || this.closing || this.yielding) return;
    if (this.statsPending) { this.statsDirty = true; return; }
    this.statsPending = true;
    try {
      const stats = await this.request('get_session_stats');
      if (stats?.sessionId !== this.id || this.closed) return;
      this.usage = measurements({...stats.tokens,contextWindow:stats.contextUsage?.contextWindow,
        contextPercent:stats.contextUsage?.percent});
    } catch {
      this.usage = undefined; // Persisted counters remain available.
    } finally {
      this.statsPending = false;
      this.onChange();
      if (this.statsDirty) {
        this.statsDirty = false;
        void this.refreshUsage();
      }
    }
  }

  async loadRuntime() {
    try {
      void this.refreshUsage();
      const commands = await this.loadCommands();
      this.fleet?.refreshMcp?.(this.id);
      // Only invoke the known built-in status command. Do not execute a
      // project extension or a template just because its name is "mcp".
      const builtin = commands.find(c=>c.name==='mcp' && c.source==='extension');
      if (builtin?.sourceInfo?.path==='builtin:mcp' && builtin.sourceInfo.source==='builtin' &&
          !this.busy && !this.closed && !this.readingMcp) {
        this.readingMcp = true;
        try { await this.request('prompt',{message:'/mcp'}); }
        finally { this.readingMcp = false; }
      }
    } catch (error) {
      this.catalogError = short(error.message);
    } finally { this.onChange(); }
  }

  async runShell(command,excluded) {
    if (this.shell) throw new Error('A shell command is already running.');
    const id = randomUUID();
    this.shell = {id,command,excluded,output:'',started:Date.now()};
    this.mtime = Date.now();
    this.onChange();
    try {
      const result = await this.request('bash',{command,excludeFromContext:excluded},id);
      const row = chatMessage({...result,role:'bashExecution',command,excludeFromContext:excluded});
      this.chat.push({...row,callId:id,started:this.shell.started,timestamp:Date.now(),durationMs:Date.now()-this.shell.started});
    } finally {
      this.shell = undefined;
      this.mtime = Date.now();
      this.onChange();
    }
  }

  researchProgress(frame) {
    if(!this.closed && frame?.id===this.id)this.onChange({research:this,frame});
  }

  async send(message) {
    if (this.branchTasks) this.branchTasks = undefined;
    const wasBusy = this.busy;
    this.busy = true;
    this.mtime = Date.now();
    this.onChange();
    try {
      const answer = await this.request('prompt',{message,streamingBehavior:'steer'});
      if (!wasBusy && answer?.disposition === 'handled') this.busy = false;
    } catch (e) {
      if (!wasBusy && !this.running) this.busy = false;
      throw e;
    } finally { this.onChange(); }
  }

  async answer(message) {
    if(this.closed || this.closing)throw new Error('Session closed.');
    this.rpcQuestions.answer(message);
  }

  async decide({nonce,requestId,verdict}) {
    if(this.closed || this.closing || !this.fleet || !this.permission ||
        this.permission.nonce!==nonce || this.permission.requestId!==requestId ||
        !['allow','deny'].includes(verdict))throw new Error('Review changed. Check Pi.');
    return this.fleet.request(this.id,'review_decide',{nonce,requestId,verdict});
  }

  async interaction(event) {
    if(this.rpcQuestions.handle(event))return;
    this.interactions = (this.interactions || 0)+1;
    let reply:Wire;
    try { reply = await this.dialog(event,this.cwd,this.id); }
    catch { reply = {cancelled:true}; }
    finally { this.interactions--; }
    if (reply && !this.closed) {
      try { this.write({type:'extension_ui_response',id:event.id,...reply}); }
      catch (e) { this.finish(e.message); }
    }
  }

  liveActivity() {
    const rows:ChatRow[] = [...this.tools].map(([callId,tool]) => ({role:'tool',text:tool.name,
      target:tool.target,callId,running:true,started:tool.started,[BODY]:tool[BODY]}));
    for (const draft of this.drafts.values()) {
      if (this.tools.has(draft.id)) continue;
      const {id,name,target,display}=draft.display ? draft : displayDraft(draft);
      rows.push({role:'tool',callId:id,text:name,preparing:true,target,[BODY]:display});
    }
    if (this.shell) {
      const {id,command,output,excluded,started} = this.shell;
      const row = chatMessage({role:'bashExecution',command,output,excludeFromContext:excluded});
      rows.push({...row,callId:id,started,running:true});
    }
    if (this.thinkingSince || this.summaryText) rows.unshift({role:'thinking',text:clean(this.summaryText),
      running:!!this.thinkingSince,started:this.thinkingSince,level:this.thinking});
    if (this.compaction) rows.push(this.compaction);
    return rows;
  }

  updateMessage(event) {
    if (!event) return;
    if (event.type === 'thinking_start' || event.type === 'thinking_delta') {
      // Only the separate public summary channel carries live display text.
      this.thinkingSince ??= Date.now();
    } else if (event.type === 'text_delta' && typeof event.delta==='string') {
      this.partial += event.delta;
    } else if (event.type==='thinking_end') {
      this.thinkingSince=undefined;
    } else if (event.type?.startsWith('toolcall_')) {
      this.thinkingSince=undefined;
      updateDraft(this.drafts,event);
    }
  }

  updateTool(e) {
    const previous = this.tools.get(e.toolCallId);
    const call = this.calls.get(e.toolCallId);
    const args = e.args ?? call?.arguments;
    const name = short(e.toolName) || previous?.name || short(call?.name) || 'tool';
    const data = e.partialResult?.details;
    let workers = previous?.workers || [];
    if (name === 'subagent' && data?.progress) workers = workersFromRun({
      state:'running',runId:data.runId || e.toolCallId,toolCallId:e.toolCallId,steps:data.progress
    },'live');
    const display = previous?.[BODY] || callBody(name,args);
    this.tools.set(e.toolCallId,{name,workers,path:args?.path || previous?.path,
      started:previous?.started || Date.now(),target:toolTarget(name,args) || previous?.target,
      [BODY]:{...display,...resultBody(name,e.partialResult)}});
  }

  endTool(e) {
    const tool = this.tools.get(e.toolCallId);
    const call = this.calls.get(e.toolCallId);
    const name = e.toolName || tool?.name || call?.name;
    const summary = toolSummary(name,{...e.result,isError:e.isError || e.result?.isError},call?.arguments);
    if (summary) {
      summary.callId = e.toolCallId;
      summary.started=tool?.started;summary.timestamp=Date.now();
      summary.target = tool?.target || summary.target;
      summary.durationMs = e.durationMs ?? (tool ? Date.now()-tool.started : undefined);
      summary[BODY] = {...tool?.[BODY],...summary[BODY]};
      if (!summary.failed && tool?.path && ['write','edit'].includes(name) && !summary.files.includes(tool.path)) {
        summary.files.push(tool.path);
      }
      this.chat.push(summary);
    }
    this.calls.delete(e.toolCallId);
    this.tools.delete(e.toolCallId);
    if (name==='mcp' || name?.startsWith('mcp__')) this.mcpChanged = true;
  }

  event(e) {
    if (!e || this.closed) return;
    switch (e.type) {
      case 'response': {
        const call = this.pending.get(e.id);
        if (!call) return;
        this.pending.delete(e.id);
        clearTimeout(call.timer);
        if (e.success) call.resolve(e.data);
        else call.reject(new Error(e.error || 'Pi request failed'));
        return;
      }
      case 'bash_execution_update':
        if (!this.shell || e.id!==this.shell.id || typeof e.delta!=='string') return;
        this.shell.output = (this.shell.output+e.delta).slice(-65536);
        break;
      case 'extension_ui_request': {
        if (e.method==='setStatus' && e.statusKey===statusKey) {
          this.reviewer.update(e.statusText);
          return;
        }
        if (this.childChat.widget(e)) return;
        if (this.readingMcp && e.method==='notify') {
          const servers = nativeMcp(e.message);
          if (servers) {
            this.mcp.builtin = servers;
            this.onChange();
            return;
          }
        }
        const key = e.statusKey || e.widgetKey;
        if (['setStatus','setWidget'].includes(e.method) && ['pi-lens-issues','background-tasks'].includes(key)) {
          const value = clean(e.statusText ?? e.widgetLines?.join?.(' ')).trim().slice(0,200);
          if (key === 'pi-lens-issues') this.lensStatus = value;
          else if (e.method === 'setStatus') this.bgStatus = value;
          this.onChange();
        } else void this.interaction(e);
        return;
      }
      case 'compaction_start':
        this.compacting=true;
        this.compaction=compaction(e);
        break;
      case 'compaction_end':
        this.compacting=false;
        this.chat.push(compaction(e,this.compaction));
        this.compaction=undefined;
        break;
      case 'queue_update':
        setQueue(this,projectQueue(e,clean));
        this.onChange({urgent:true});
        return;
      case 'agent_start': this.busy = this.running = true; break;
      case 'agent_settled':
        this.rpcQuestions.clear();
        setQueue(this);
        if (!this.mcpChanged) void this.refreshUsage();
        this.busy = this.running = false;
        this.tools.clear();
        this.calls.clear();
        this.drafts.clear();
        this.partial = '';
        this.thinkingSince = undefined;
        this.summaryText='';
        if (this.mcpChanged) {
          this.mcpChanged = false;
          void this.loadRuntime();
        }
        break;
      case 'message_update': {
        const part=e.assistantMessageEvent;
        const offset=this.partial.length;
        this.updateMessage(part);
        if(part?.type==='text_delta' && typeof part.delta==='string') {
          this.mtime=Date.now();
          this.onChange({stream:this,delta:part.delta,offset});
          return;
        }
        break;
      }
      case 'message_end': {
        const chat = chatMessage(e.message);
        if (e.message?.role === 'assistant') {
          this.drafts.clear();
          if (Array.isArray(e.message.content)) for (const block of e.message.content) {
            if (block?.type === 'toolCall') this.calls.set(block.id,block);
          }
          const item = thinkingItem(e.message);
          if (item) {
            if (this.thinkingSince) item.durationMs = Date.now()-this.thinkingSince;
            this.chat.push(item);
          }
          this.thinkingSince = undefined;
          this.summaryText='';
          this.partial = '';
        }
        if (chat) {
          this.chat.push(chat);
          if (!this.title && chat.role === 'user') this.title = short(chat.text);
        }
        break;
      }
      case 'tool_execution_start':
        if(e.toolName==='ask_user_question')this.rpcQuestions.start(e.toolCallId,e.args?.questions);
        this.updateTool(e); break;
      case 'tool_execution_update': this.updateTool(e); break;
      case 'tool_execution_end':
        this.rpcQuestions.end(e.toolCallId);
        this.endTool(e); break;
      default: return;
    }
    this.mtime = Date.now();
    this.onChange();
  }

  finish(reason) {
    if (this.closed) return;
    this.closed = reason;
    this.permission=undefined;
    this.rpcQuestions.clear();
    setQueue(this);
    this.usage = undefined;
    this.reviewer.update(undefined);
    this.childChat.close();
    this.lensStatus = this.bgStatus = '';
    this.mcp = {};
    this.commands = [];
    this.thinkingSince = undefined;
    this.summaryText='';
    this.compacting=false;
    this.compaction=undefined;
    this.partial = '';
    this.busy = false;
    this.tools.clear();
    this.calls.clear();
    this.drafts.clear();
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(new Error(reason));
    }
    this.pending.clear();
    this.onChange();
  }

  close() {
    if (this.closing || !this.child || this.child.exitCode !== null || this.child.signalCode) return this.done;
    this.closing = true;
    if (this.shell && this.child.stdin.writable) this.write({type:'abort_bash',id:randomUUID()});
    if (this.busy && this.child.stdin.writable) this.write({type:'abort',id:randomUUID()});
    this.fleet?.close();
    this.child.stdin.end();
    const child = this.child;
    setTimeout(() => {
      if (child.exitCode === null && !child.signalCode) child.kill('SIGTERM');
    },5000).unref();
    return this.done;
  }
}
module.exports = {Pi};
