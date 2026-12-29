import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {inspect} from './artifact-tracker';
import {digest} from './run-tracker';

export type EditorFile = {name:string; revision:string; recorded?:boolean};
type Preview = {text?:string; png?:string; jpeg?:string; clipped?:boolean};

// Never accept a path, a URL or bytes from a browser. This map belongs to
// one graph and is rebuilt on every request from host-verified outputs.
export async function resolveFile(root:string, file:EditorFile) {
  const match=await inspect(root,file.name,file.recorded).catch(()=>undefined);
  if(!match || digest(match.rev)!==file.revision)throw new Error('Artifact changed. Refresh and try again.');
  return path.join(root,match.name);
}

export function target(file:string,kind:'file'|'workspace'|'copy',clipped=false) {
  if(!path.isAbsolute(file) || path.normalize(file)!==file || file==='/' ||
     /[\p{Cc}\p{Cf}\\]/u.test(file))throw new Error('Unsupported editor path.');
  return {path:file,kind,clipped,host:os.hostname(),remote:Boolean(process.env.SSH_CONNECTION || process.env.SSH_TTY)};
}

// No Pioneer extension is required in VS Code. For a virtual result we
// materialize only the same bounded preview the user can already see.
export class PreviewCopies {
  private folder?:Promise<string>;
  private closed=false;
  private used=0;
  private count=0;
  async create(value:Preview) {
    const bytes=value.png || value.jpeg;
    const imageType=value.png?'png':'jpg';
    const suffix=bytes ? imageType : 'txt';
    const data=bytes ? Buffer.from(bytes,'base64') : Buffer.from(value.text ?? '','utf8');
    if(this.closed || (!bytes && typeof value.text!=='string') || this.count>=64 ||
       this.used+data.length>32*1024*1024)throw new Error('Cannot create a copy. Download the preview instead.');
    this.used+=data.length;
    this.count++;
    this.folder??=fs.mkdtemp(path.join(os.tmpdir(),'pioneer-preview-'));
    const dir=await this.folder;
    if(this.closed)throw new Error('Session closed.');
    const file=path.join(dir,`preview-${randomUUID()}.${suffix}`);
    await fs.writeFile(file,data,{mode:0o400,flag:'wx'});
    if(this.closed)throw new Error('Session closed.');
    return target(file,'copy',value.clipped);
  }
  async close() {
    this.closed=true;
    if(this.folder){
      const dir=await this.folder;
      await fs.rm(dir,{recursive:true,force:true,maxRetries:3});
    }
  }
}
