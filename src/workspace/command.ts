'use strict';

// Only interactive Pi may start a workspace inside its process. Never expose
// this lifecycle command to an attached client or invoke it on session start.
function registerWorkspace(pi,observe?) {
  let page:{address:string;key:string;close():Promise<void>} | undefined;
  let opening=false,generation=0;
  async function stop(){
    ++generation;
    const current=page;
    page=undefined;
    await current?.close();
  }
  pi.on('session_shutdown',stop);
  pi.registerCommand('pioneer',{
    description:'Open the full Pioneer web workspace: /pioneer [port] or /pioneer close',
    async handler(args,ctx){
      if(ctx.mode!=='tui') return;
      if(args.trim()==='close') {
        if(page && !await ctx.ui.confirm('Close Pioneer?','This also ends Pi processes started by the workspace. Attached terminal sessions remain open.')) return;
        await stop();
        ctx.ui.notify('Pioneer closed.','info');
        return;
      }
      if(opening) return;
      const port=Number(args.trim() || 8319);
      if(!Number.isInteger(port) || port<8300 || port>65535) return ctx.ui.notify('Use /pioneer [8300..65535] or /pioneer close.','warning');
      const current=generation;
      opening=true;
      try {
        const ok=await ctx.ui.confirm('Enable interactive web workspace?',
          'Anyone with the key and loopback access can view your Pi sessions and this terminal’s live replies, create chats, run Pi tools and answer prompts. Only use a trusted browser. For VM access use an SSH tunnel.');
        if(!ok || current!==generation) return;
        if(!page){
          const {startWorkspace}=require('./server');
          const started=await startWorkspace({port,cwd:ctx.cwd,observe,preferredSession:ctx.sessionManager?.getSessionId(),onClose:()=>{if(page===started) page=undefined;}});
          if(current!==generation) return started.close();
          page=started;
        }
        ctx.ui.notify(`Pioneer · Interactive workspace\nURL: ${page.address}\nKey: ${page.key}\nUse /pioneer close to revoke access.`,'info');
      } catch(e) {ctx.ui.notify(`Pioneer: ${e.message}`,'error');}
      finally {opening=false;}
    }
  });
  return ()=>!!page || opening;
}
module.exports={registerWorkspace};
