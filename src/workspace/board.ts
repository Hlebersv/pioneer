'use strict';
const {graphControl,graphState,conversation}=require('../board/control');
const {boardLibrary}=require('../board/data');
const {runReader}=require('../board/browser');
const {selectedUsage}=require('./usage');
const {resultRows}=require('./subagent-results');

// The board is a second view of the same workspace client, not another
// Bridge connection. An old frame cannot act on a newly selected session.
export class Board {
  declare app: import('./dashboard').Dashboard;
  declare messages:ChatRow[];
  declare current?:{id:string;file?:string;pi?:SessionClient;reader:ReturnType<typeof runReader>;handle?:{(message:Wire):Promise<Wire>;close():void};answer?:(message:Wire)=>Promise<{notice:string}>};
  constructor(app, private readonly active:()=>boolean = ()=>app.context.active()){this.app=app;}

  // Fleet shares the workspace event channel. Send only changed graph fields;
  // token deltas stay on the existing chat stream and never trigger disk I/O.
  private subscription?:{revision:number;previous:Map<string,string>;busy:boolean;dirty:boolean};
  private timer?:NodeJS.Timeout;
  private revision=0;

  unsubscribe(){
    clearTimeout(this.timer);
    this.timer=undefined;
    if(this.subscription)this.current?.reader.watchUpdates();
    this.subscription=undefined;
  }
  dispose(){this.unsubscribe();this.current?.handle?.close();this.current=undefined;}

  private changed(){
    const sub=this.subscription, session=this.current;
    if(!sub || !session)return;
    if(sub.busy){sub.dirty=true;return;}
    if(this.timer)return;
    this.timer=setTimeout(async()=>{
      this.timer=undefined;
      if(sub!==this.subscription || session!==this.current || !this.active())return;
      sub.busy=true;
      try{
        const next=await session.handle({action:'state'});
        if(sub!==this.subscription || session!==this.current || !this.active())return;
        const patch:Wire={};
        for(const [key,value] of Object.entries(next)){
          const stamp=JSON.stringify(value);
          if(stamp===sub.previous.get(key))continue;
          sub.previous.set(key,stamp);
          patch[key]=value ?? null;
        }
        if(!Object.keys(patch).length)return;
        const base=sub.revision;
        sub.revision=++this.revision;
        this.app.broadcast({boardPatch:true,id:session.id,base,revision:sub.revision,patch});
      }catch{
        if(sub===this.subscription && this.active() && this.app.authorized){
          this.unsubscribe();
          this.app.broadcast({boardReset:true,id:session.id});
        }
      }finally{
        sub.busy=false;
        if(sub.dirty && sub===this.subscription){sub.dirty=false;this.changed();}
      }
    },50);
    this.timer.unref();
  }
  update(id,messages){
    const app=this.app;
    const pi=app.clients.get(id);
    const file=pi?.file || app.disk.get(id)?.file;
    this.messages=messages;
    if(this.current && this.current.id===id && this.current.file===file && this.current.pi===pi) {
      this.changed();
      return;
    }
    const reset=this.subscription && id===this.current?.id;
    this.dispose();
    if(!id) return;
    const reader=runReader(id,file),library=boardLibrary();
    const session:Board['current']={id,file,pi,reader};
    this.current=session;
    const valid=()=>!app.disposed && this.active() && app.authorized && this.current===session && app.selected===id && app.clients.get(id)===pi;
    const client=()=>{
      if(!valid() || !pi || pi.closed || pi.yielding) throw new Error('Connect to the session first.');
      return pi;
    };
    session.handle=graphControl({valid,workspace:()=>pi?.cwd,artifact:key=>library.read(key,reader.artifact),
      review:m=>client().decide(m),request:(method,params)=>client().fleet.request(id,method,params),
      send:text=>client().send(text),abort:()=>client().request('abort'),
      snapshot:async()=>{
        const runs=await reader.read();
        if(!valid()) throw new Error('Session changed.');
        const s=app.summary(id);
        return {bridge:!!pi?.bridge,canConnect:s.canFork && s.terminal,...graphState({...s,connected:s.managed,owner:pi,usage:selectedUsage(app.row(id,pi),pi),runs,
          turn:pi?.leaf || pi?.chat?.length}),
          feed:conversation(this.messages,reader.feed()),contributions:library.project(this.messages,pi?.liveActivity?.()),
          questions:pi?.questions || [],review:pi?.permission,queue:pi?.queue};
      }});
    session.answer=async msg=>{await client().answer(msg);return {notice:'Answer accepted.'};};
    if(reset)this.app.broadcast({boardReset:true,id});
  }
  async handle(id,msg){
    const session=this.current;
    if(!session || session.id!==id || id!==this.app.selected) throw new Error('Select a session first.');
    if(msg.action==='state' && msg.watch===true){
      this.unsubscribe();
      const sub={revision:++this.revision,previous:new Map<string,string>(),busy:true,dirty:false};
      this.subscription=sub;
      session.reader.watchUpdates(()=>this.changed());
      try{
        const state=await session.handle(msg);
        if(this.subscription!==sub || this.current!==session)throw new Error('View changed.');
        for(const [key,value] of Object.entries(state))sub.previous.set(key,JSON.stringify(value));
        sub.busy=false;
        if(sub.dirty){sub.dirty=false;this.changed();}
        return {...state,boardRevision:sub.revision};
      }catch(error){
        if(this.subscription===sub)this.unsubscribe();
        throw error;
      }
    }
    if(msg.action==='reviewShown') return session.pi?.reviewShown?.(msg);
    if(msg.action==='answer') return session.answer(msg);
    return session.handle(msg);
  }
  async outputs(){
    const current=this.current;
    if(!current) throw new Error('Select a session first.');
    const nodes=await current.reader.read();
    if(current!==this.current || current.id!==this.app.selected) return;
    const items=[...nodes.map(n=>({key:n.key,label:n.title,description:n.status})),
      ...resultRows(this.messages).map(n=>({key:n.key,label:n.title,description:n.kind}))];
    if(!items.length) return this.app.ui.showInformationMessage('No recorded subagent outputs yet.');
    const chosen=await this.app.ui.showQuickPick(items,{title:'Subagent outputs'});
    if(chosen && current===this.current) await this.output(current.id,chosen.key);
  }
  async output(id,key){
    if(id!==this.current?.id || !key) return;
    const session=this.current;
    const result=resultRows(this.messages).find(r=>r.key===key);
    if(result) return this.app.ui.preview(`${result.title} · ${result.kind}`,result.text);
    const node=(await session.reader.read()).find(n=>n.key===key);
    if(!node || session!==this.current) throw new Error('Output unavailable. Refresh Fleet.');
    const artifact=node.artifacts.find(a=>['Final output','Last assistant message','Recent output','Run output'].includes(a.type));
    const preview=artifact && await session.reader.artifact(artifact.key);
    if(session===this.current) this.app.ui.preview(node.title,preview?.text || node.progress || 'No recorded output yet.');
  }
}
module.exports={Board};
