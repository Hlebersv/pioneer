'use strict';

// Both terminal entry points share one authenticated Web workspace. No
// editor integration is needed and the URL never contains the access key.
function registerWorkspace(pi,observe?) {
  let page:{address:string;key:string;showArtifacts():void;close():Promise<void>} | undefined;
  let opening=false,generation=0;
  async function stop(){
    ++generation;
    const current=page;
    page=undefined;
    await current?.close();
  }
  async function open(args:string,ctx,artifacts:boolean){
    if(ctx.mode!=='tui' || opening)return;
    const port=Number(args.trim() || 8319);
    if(!Number.isInteger(port) || port<8300 || port>65535)return ctx.ui.notify('Choose a port from 8300 to 65535.','warning');
    const current=generation;
    opening=true;
    try {
      const ok=await ctx.ui.confirm('Enable interactive web workspace?',
        'Anyone with the key and loopback access can view your Pi sessions and this terminal’s live replies, create chats, run Pi tools and answer prompts. Only use a trusted browser. For VM access use an SSH tunnel.');
      if(!ok || current!==generation)return;
      if(!page){
        const {startWorkspace}=require('./server');
        const started=await startWorkspace({port,cwd:ctx.cwd,observe,preferredSession:ctx.sessionManager?.getSessionId(),onClose:()=>{if(page===started)page=undefined;}});
        if(current!==generation)return started.close();
        page=started;
      }
      if(artifacts)page.showArtifacts();
      const url=page.address+(artifacts?'#artifacts':'');
      ctx.ui.notify(`Pioneer · Interactive workspace\nURL: ${url}\nKey: ${page.key}\nUse /pioneer close to revoke access.`,'info');
    }catch(error){ctx.ui.notify(`Pioneer: ${error.message}`,'error');}
    finally{opening=false;}
  }
  pi.on('session_shutdown',stop);
  pi.registerCommand('pioneer',{
    description:'Open the full Pioneer web workspace: /pioneer [port] or /pioneer close',
    async handler(args,ctx){
      if(ctx.mode!=='tui')return;
      if(args.trim()!=='close')return open(args,ctx,false);
      if(page && !await ctx.ui.confirm('Close Pioneer?','This also ends Pi processes started by the workspace. Attached terminal sessions remain open.'))return;
      await stop();
      ctx.ui.notify('Pioneer closed.','info');
    }
  });
  pi.registerCommand('artifacts',{
    description:'Show the artifact tree in Pioneer Web: /artifacts [port]',
    handler:(args,ctx)=>open(args,ctx,true)
  });
  return ()=>Boolean(page || opening);
}
module.exports={registerWorkspace};
