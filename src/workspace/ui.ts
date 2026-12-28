'use strict';
const path=require('node:path');
const fs=require('node:fs/promises');
const os=require('node:os');
const {randomUUID}=require('node:crypto');

// Resolve the original options server-side, never accept a synthetic model,
// command, or confirmation label from the page.
export class WorkspaceUI {
  declare send:(frame:Wire)=>void;
  pending=new Map();
  constructor(send){this.send=send;}
  prompt<T>(form:Wire,decode:(value:unknown)=>T):Promise<T>{
    const requestId=randomUUID();
    return new Promise<T>(resolve=>{
      const finish=(value?:T)=>{
        this.pending.delete(requestId);
        clearTimeout(timer);
        this.send({dismiss:requestId});
        resolve(value);
      };
      // Runtime prompts stay open until answered or the workspace closes.
      const timer=form.access ? setTimeout(()=>finish(),120000) : undefined;
      timer?.unref();
      const payload={dialog:{requestId,...form}};
      this.pending.set(requestId,{payload,finish,decode});
      this.send(payload);
    });
  }
  answer({requestId,value}) {
    const prompt=this.pending.get(requestId);
    if(!prompt) throw new Error('Dialog closed or expired.');
    prompt.finish(value==null?undefined:prompt.decode(value));
  }
  replay(){for(const item of this.pending.values()) this.send(item.payload);}
  close(){for(const item of this.pending.values()) item.finish();}
  showQuickPick<T>(options:T[],{title}:{title:string;matchOnDescription?:boolean;matchOnDetail?:boolean}) {
    const items=options.map(item=>typeof item==='string'?item:[(item as Wire).label,(item as Wire).description,(item as Wire).detail].filter(Boolean).join(' · '));
    return this.prompt({kind:'pick',title,items},index=>typeof index==='number' && Number.isSafeInteger(index)?options[index]:undefined);
  }
  showInputBox({title,prompt,placeHolder,value}:{title:string;prompt?:string;placeHolder?:string;value?:string;ignoreFocusOut?:boolean}) {
    return this.prompt({kind:'input',title,description:prompt,placeholder:placeHolder,value},v=>typeof v==='string' && v.length<=64000?v:undefined);
  }
  showWarningMessage(title:string,options:DialogOptions={},action?:string) {
    if(!action) return this.showInformationMessage(title,options);
    return this.prompt({kind:'confirm',title,description:options.detail,action,access:options.access===true},v=>v===true?action:undefined);
  }
  showInformationMessage(title:string,options:DialogOptions={},action?:string){
    if(action) return this.showWarningMessage(title,options,action);
    if(options.detail) this.preview(title,options.detail);
    else this.send({notice:title});
  }
  showErrorMessage(message){this.send({notice:message,error:true});}
  async pickFolder(cwd){
    const selected=await this.showInputBox({title:'Working folder on the Pi host',value:cwd,prompt:'Absolute path to a trusted directory'});
    if(!selected) return;
    if(!path.isAbsolute(selected)) throw new Error('Provide an absolute path.');
    const folder=await fs.realpath(selected);
    if(!(await fs.stat(folder)).isDirectory()) throw new Error('Choose a directory.');
    return {scheme:'file',fsPath:folder};
  }
  preview(title,text){this.send({preview:{title,text}});}
  link(url){this.send({link:url});}
  copy(text){this.send({clipboard:text});}
  async export(pi,name){
    const dir=await fs.mkdtemp(path.join(os.tmpdir(),'pioneer-export-'));
    try {
      const outputPath=path.join(dir,'session.html');
      await pi.request('export_html',{outputPath});
      const stat=await fs.lstat(outputPath);
      if(!stat.isFile() || stat.size>8*1024*1024) throw new Error('Export unavailable or larger than 8 MiB.');
      this.send({download:{name:name.endsWith('.html')?name:'session.html',text:await fs.readFile(outputPath,'utf8')}});
    } finally {await fs.rm(dir,{recursive:true,force:true});}
  }
}
module.exports={WorkspaceUI};
