'use strict';

const path = require('node:path');
const fs = require('node:fs/promises');

function folderOptions(current,workspaces) {
  const choices = new Map();
  function add(cwd,source) {
    if (typeof cwd!=='string' || !path.isAbsolute(cwd) || /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(cwd)) return;
    if (!choices.has(cwd)) choices.set(cwd,{cwd,source});
  }
  add(current,'Current session');
  for (const uri of workspaces) if (uri.scheme==='file') add(uri.fsPath,'Workspace');
  return [...choices.values()];
}

// A draft belongs to one webview. Only host-provided folders or a native
// picker result are valid. Never use a webview-supplied path as a launch cwd.
export class NewSession {
  declare forms:WeakMap<object,{folders:{cwd:string;source:string}[];pending?:boolean}>;
  declare valid:(web:ViewChannel)=>boolean;
  declare workspaces:()=>Folder[];
  declare pick:(cwd?:string)=>Promise<Folder|undefined>;
  declare confirm:(cwd:string)=>Promise<boolean>;
  declare launch:(options:LaunchOptions)=>Promise<Wire>;
  constructor({workspaces,pick,confirm,launch,valid}) {
    Object.assign(this,{workspaces,pick,confirm,launch,valid});
    this.forms = new WeakMap();
  }

  open(web,current) {
    if (!this.valid(web) || this.forms.get(web)?.pending) return;
    const folders = folderOptions(current,this.workspaces());
    this.forms.set(web,{folders});
    return web.postMessage({newSession:'open',folders});
  }

  async handle(web,m) {
    const form = this.forms.get(web);
    if (!form || form.pending || !this.valid(web)) return;
    if (m.action==='cancel') {
      this.forms.delete(web);
      return;
    }
    const selected = form.folders.find(f=>f.cwd===m.folder);
    const valid = ()=>this.valid(web) && this.forms.get(web)===form;
    if (m.action==='browse') {
      const picked = await this.pick(selected?.cwd);
      if (!valid() || form.pending) return;
      const choice = picked?.scheme==='file' && folderOptions(picked.fsPath,[])[0];
      if (choice && !form.folders.some(f=>f.cwd===choice.cwd)) {
        form.folders.push({cwd:choice.cwd,source:'Selected folder'});
      }
      return web.postMessage({newSession:'folders',folders:form.folders,folder:choice?.cwd || selected?.cwd});
    }
    if (m.action!=='start') return;
    form.pending = true;
    try {
      if (!selected) throw new Error('Choose a local working folder.');
      const {cwd} = selected;
      const name = typeof m.name==='string' ? m.name.trim() : '';
      if (name.length>100 || /\p{Cc}/u.test(name)) throw new Error('Use a name of up to 100 characters.');
      const stat = await fs.stat(cwd).catch(()=>undefined);
      if (!stat?.isDirectory()) throw new Error('Folder unavailable. Choose another working folder.');
      if (!valid()) return;
      const trustedRoot = this.workspaces().some(uri=>uri.scheme==='file' && uri.fsPath===cwd);
      if (!trustedRoot && !await this.confirm(cwd)) return;
      if (!valid()) return;
      const pi = await this.launch({cwd,name});
      if (!pi) throw new Error('Session did not start. Try again.');
      this.forms.delete(web);
      return web.postMessage({newSession:'created',id:pi.id});
    } catch (error) {
      if (valid()) return web.postMessage({newSession:'error',message:error.message});
    } finally {
      form.pending = false;
      if (valid()) void web.postMessage({newSession:'idle'});
    }
  }
}

module.exports = {folderOptions,NewSession};
