'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const {constants}=require('node:fs');
const {collect,localPath,safeUrl}=require('./resources');
const {clean}=require('../shared/tool-display');

// Only recorded outputs under the session working directory are eligible.
// A path in model prose or a browser request is never a read capability.
function allowed(file,cwd){
  if(!file || !path.isAbsolute(cwd || '')) return false;
  const rel=path.relative(cwd,file);
  return !!rel && !path.isAbsolute(rel) && !rel.split(path.sep).some(part=>part.startsWith('.'));
}
async function preview(file) {
  if(await fs.realpath(file)!==file) throw new Error('Links are not available in the browser.');
  const handle=await fs.open(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try {
    const stat=await handle.stat();
    if(!stat.isFile() || stat.nlink!==1 || stat.uid!==process.getuid()) throw new Error('Unavailable file.');
    const data=Buffer.alloc(Math.min(stat.size,65536));
    const {bytesRead}=await handle.read(data,0,data.length,0);
    if(data.includes(0)) throw new Error('Only text previews are available.');
    return clean(data.toString('utf8',0,bytesRead))+(stat.size>bytesRead?'\n… [partial preview]':'');
  } finally {await handle.close();}
}
export class WorkspaceResources {
  declare ui:import('./ui').WorkspaceUI;
  declare version:number;
  declare id:string;
  declare messages:ChatRow[];
  declare size:number;
  declare cwd:string;
  declare links:{label:string;url:string;host:string}[];
  declare candidates:{label:string;raw:string;file:string}[];
  constructor(ui){this.ui=ui;this.version=0;}
  index(id,messages,cwd){
    if(this.id===id && this.messages===messages && this.size===messages.length && this.cwd===cwd) return;
    this.id=id;this.messages=messages;this.size=messages.length;this.cwd=cwd;
    this.links=collect(messages,cwd).links;
    const recorded=messages.filter(m=>m.role==='tool' && !m.failed && ['write','edit'].includes(m.text));
    this.candidates=collect(recorded,cwd).candidates.filter(f=>allowed(f.file,cwd));
    this.version++;
  }
  list(type){
    if(type==='links') return this.links.map(({url,label,host})=>({target:url,label,group:host}));
    return this.candidates.map(({file,label})=>({target:file,label}));
  }
  async open(target){
    if(typeof target!=='string') return;
    const url=safeUrl(target);
    if(url && this.links.some(item=>item.url===url)) return this.ui.link(url);
    const file=localPath(target,this.cwd);
    if(!this.candidates.some(item=>item.file===file)) throw new Error('Only recorded project outputs are available.');
    const id=this.id;
    const text=await preview(file);
    if(id===this.id) this.ui.preview(file,text);
  }
  async log(file){this.ui.preview(path.basename(file),await preview(file));}
}
module.exports={WorkspaceResources};
