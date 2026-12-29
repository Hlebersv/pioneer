'use strict';

interface EditorLocation {
  kind: 'file' | 'copy' | 'workspace';
  path: string;
  host: string;
  remote: boolean;
  clipped?: boolean;
}

// Remote aliases belong to the computer running the browser, not the VM.
// A real anchor keeps the external protocol handoff behind a user gesture.
function codeLink(destination: EditorLocation, alias: string | null) {
  if (alias !== null && !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,159}$/.test(alias)) return '';
  const parts = destination.path.split('/');
  if (parts.shift() !== '' || !parts.length || parts.some(p => !p || p==='.' || p==='..' || /[\p{Cc}\p{Cf}\\]/u.test(p))) return '';
  const authority = alias === null ? 'file' : `vscode-remote/ssh-remote+${alias}`;
  const path = parts.map(encodeURIComponent).join('/');
  return `vscode://${authority}/${path}${destination.kind==='workspace'?'/':''}`;
}

function editorDialog($: DeskLookup) {
  const dialog = $('editor-dialog') as HTMLDialogElement;
  const mode = $('editor-mode') as HTMLSelectElement;
  const alias = $('editor-alias') as HTMLInputElement;
  const link = $('editor-open') as HTMLAnchorElement;
  const note = $('editor-note');
  let destination: EditorLocation | undefined;
  const storageKey = (host: string) => `pioneer.editor.${host}`;
  function update() {
    if (!destination) return;
    const ssh = mode.value === 'ssh';
    $('editor-ssh').hidden = !ssh;
    const href = codeLink(destination,ssh ? alias.value.trim() : null);
    if (href) link.setAttribute('href',href);
    else link.removeAttribute('href');
    const messages = [];
    if (ssh) messages.push('Use the SSH alias configured on this computer. Requires VS Code Remote SSH.');
    if (destination.kind==='copy') messages.push('Temporary read-only preview. Save As to keep a copy.');
    if (destination.clipped) messages.push('This preview is partial.');
    note.textContent = messages.join(' ');
  }
  mode.onchange=update;
  alias.oninput=update;
  link.onclick=event=>{
    if (!destination || !link.hasAttribute('href')) {event.preventDefault();return;}
    try {sessionStorage.setItem(storageKey(destination.host),mode.value==='ssh'?alias.value.trim():'');}
    catch { /* Optional, tab-local preference. */ }
  };
  $('editor-cancel').onclick=()=>dialog.close();
  $('editor-copy').onclick=async()=>{
    if (!destination) return;
    try {await navigator.clipboard.writeText(destination.path);note.textContent='Path copied.';}
    catch {note.textContent='Select the path and copy it manually.';}
  };
  function close(){
    if(dialog.open)dialog.close();
    destination=undefined;
    link.removeAttribute('href');
    $('editor-path').textContent='';
  }
  function show(value:EditorLocation){
    destination=value;
    let saved:string|null=null;
    try {saved=sessionStorage.getItem(storageKey(value.host));}catch { /* Storage is optional. */ }
    const remote=saved===null ? value.remote : Boolean(saved);
    mode.value=remote?'ssh':'local';
    alias.value=saved || '';
    $('editor-host').textContent=`Pi host: ${value.host}`;
    $('editor-title').textContent=value.kind==='workspace'?'Open workspace':'Open in VS Code';
    $('editor-path').textContent=value.path;
    update();
    dialog.showModal();
    if(remote && !saved)alias.focus();
  }
  return {show,close};
}

// Download only an authorized preview. Never give markup executable MIME
// types, spread a file path into the download name, or put a key in a URL.
function downloadPreview(name:string, data:{text?:string;png?:string;jpeg?:string}) {
  const bytes=data.png || data.jpeg;
  const suffix=data.png?'png':'jpg';
  const blob=bytes ? new Blob([Uint8Array.from(atob(bytes),c=>c.charCodeAt(0))],{type:'application/octet-stream'}) :
    new Blob([data.text ?? ''],{type:'text/plain;charset=utf-8'});
  const anchor=document.createElement('a');
  anchor.href=URL.createObjectURL(blob);
  const base=name.split('/').pop()?.replace(/[^\p{L}\d_.-]+/gu,'-').slice(0,100) || 'preview';
  anchor.download=`${base}.preview.${bytes?suffix:'txt'}`;
  anchor.click();
  setTimeout(()=>URL.revokeObjectURL(anchor.href),1000);
}

function createExplorer({$,el,ask}) {
  const dialog=editorDialog($);
  const files=$('files');
  const notice=$('artifact-status');
  const workspace=$('editor-folder');
  const groups=new Map<string,HTMLElement>();
  const collapsed=new Set<string>();
  let session:string,editor=false,request=0;
  function reset(){
    request++;
    dialog.close();
    collapsed.clear();groups.clear();
    notice.textContent='';
  }
  const connect=$('editor-connect');
  connect.onclick=()=>{
    if(connect.hidden || document.body.dataset.mode!=='workspace')return;
    notice.textContent='Approve the connection in your Pi terminal.';
    window.parent.postMessage({connectArtifacts:true,id:session},location.origin);
  };
  function update(id:string,enabled:boolean,canConnect:boolean){
    if(id!==session || editor!==enabled)reset();
    session=id;editor=enabled;
    workspace.hidden=!enabled;
    connect.hidden=enabled || !canConnect || document.body.dataset.mode!=='workspace';
  }
  async function open(kind:string,item?:ExplorerFile){
    const ticket=++request;
    notice.textContent='';
    const ref=item && {key:item.owner,file:item.key,revision:item.revision};
    try {
      if(kind==='download' && item){
        const data=await ask('artifact',ref);
        if(ticket===request)downloadPreview(item.name,data);
        return;
      }
      if(!editor)return;
      const target=await ask('editor',{sessionId:session,kind,...ref});
      if(ticket===request)dialog.show(target);
    } catch(error){if(ticket===request)notice.textContent=error.message;}
  }
  workspace.onclick=()=>open('workspace');
  function actions(row:HTMLDetailsElement,item:ExplorerFile){
    if(!item.owner)return;
    const bar=el('div','file-actions');
    const add=(name:string,kind:string)=>{
      const button=el('button','',name);
      button.onclick=()=>open(kind,item);
      bar.append(button);
    };
    if(editor)add(item.onDisk?'Open in VS Code':'Open copy in VS Code',item.onDisk?'file':'copy');
    add('Download preview','download');
    row.querySelector('.file-actions')?.remove();
    row.insertBefore(bar,row.children[1] || null);
  }
  function folder(id:string,label:string,filtering:boolean){
    let box=groups.get(id);
    if(!box){
      box=el('div','artifact-folder');
      const toggle=el('button','folder-row');
      const children=el('div','folder-children');
      children.setAttribute('role','group');
      toggle.append(el('span','ell',label),el('small'));
      toggle.onclick=()=>{
        children.hidden=!children.hidden;
        if(children.hidden)collapsed.add(id);else collapsed.delete(id);
        toggle.setAttribute('aria-expanded',String(!children.hidden));
      };
      box.append(toggle,children);
      groups.set(id,box);
    }
    const toggle=box.firstElementChild;
    const children=box.lastElementChild as HTMLElement;
    children.hidden=!filtering && collapsed.has(id);
    toggle.firstElementChild.textContent=label;
    toggle.lastElementChild.textContent='0';
    toggle.setAttribute('aria-expanded',String(!children.hidden));
    return box;
  }
  const openItem=(item:ExplorerFile)=>item.owner && editor ? open(item.onDisk?'file':'copy',item) : Promise.resolve();
  function organize(rows:{item:ExplorerFile;row:HTMLDetailsElement}[],filtering:boolean){
    const used=new Set<string>();
    const positions=new Map<HTMLElement,number>();
    const place=(parent:HTMLElement,node:HTMLElement)=>{
      const index=positions.get(parent) ?? 0;
      if(parent.children[index]!==node)parent.insertBefore(node,parent.children[index] || null);
      positions.set(parent,index+1);
    };
    for(const {item,row} of rows){
      const parts=item.name.split('/').filter(Boolean);
      const leaf=parts.pop() || item.name;
      let parent=files;
      if(item.owner){
        const path=[item.owner];
        const labels=[item.title || 'Main',...parts.slice(-8)];
        for(const [i,label] of labels.entries()){
          if(i)path.push(label);
          const id=JSON.stringify(path);
          if(!used.has(id)){
            place(parent,folder(id,label,filtering));
            used.add(id);
          }
          const group=groups.get(id);
          const badge=group.firstElementChild.lastElementChild;
          badge.textContent=String(Number(badge.textContent)+1);
          parent=group.lastElementChild as HTMLElement;
        }
      }
      row.firstElementChild.firstElementChild.textContent=leaf;
      row.title=item.name;
      // An unowned file is Main's own result. It sits beside the agents.
      if(!item.owner){
        const id=JSON.stringify(['main']);
        if(!used.has(id)){place(parent,folder(id,'Main',filtering));used.add(id);}
        parent=groups.get(id).lastElementChild as HTMLElement;
        const badge=groups.get(id).firstElementChild.lastElementChild;
        badge.textContent=String(Number(badge.textContent)+1);
      }
      place(parent,row);
    }
    for(const [id,box] of groups)if(!used.has(id)){box.remove();groups.delete(id);}
  }
  return {actions,organize,open:openItem,update,reset};
}
// The library owns one explorer per graph. Its row buttons reach the live
// instance without a second global registry.
const instances:{open:(item:ExplorerFile)=>Promise<void>}[]=[];
Object.assign(window,{piExplorer:{
  create(options){const api=createExplorer(options);instances.push(api);return api;},
  open:(item:ExplorerFile)=>instances.length ? instances[instances.length-1].open(item) : Promise.resolve()
}});
