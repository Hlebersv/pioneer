// Shared new-session form. The host supplies the set of valid folders.
interface FolderChoice {cwd: string; source: string}
type NewSessionEvent =
  | {newSession: 'open'; folders: FolderChoice[]}
  | {newSession: 'folders'; folders: FolderChoice[]; folder?: string}
  | {newSession: 'created'; id: string}
  | {newSession: 'error'; message: string}
  | {newSession: 'idle'};
type NewSessionCommand =
  | {action: 'cancel'}
  | {action: 'start'; folder: string; name: string}
  | {action: 'browse'; folder: string};

function createSessionForm({node,send}: {
  node: PromptServices['node'];
  send: (type: 'newSession', command: NewSessionCommand) => void;
}) {
  const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const dialog = get<HTMLDialogElement>('new-session');
  const name = get<HTMLInputElement>('new-name');
  const folder = get<HTMLSelectElement>('new-folder');
  const start = get<HTMLButtonElement>('new-start');
  const browse = get<HTMLButtonElement>('new-browse');
  const cancel = get<HTMLButtonElement>('new-cancel');
  const error = get('new-error');
  let chosen = '',pending = false;

  function select(cwd?: string) {
    chosen = cwd || '';
    get('new-path').textContent = chosen || 'No local folder selected.';
    start.disabled = pending || !chosen;
  }

  function options(folders: FolderChoice[], selected?: string) {
    const path = selected || folders[0]?.cwd;
    folder.replaceChildren();
    for (const item of folders) {
      const leaf = item.cwd.split('/').pop() || item.cwd;
      const option = node('option','',`${item.source} · ${leaf}`);
      option.value = item.cwd;
      option.title = item.cwd;
      option.selected = item.cwd===path;
      folder.append(option);
    }
    folder.hidden = !folders.length;
    select(path);
  }

  function loading(active: boolean) {
    pending = active;
    start.textContent = active ? 'Starting…' : 'Start chat';
    start.disabled = active || !chosen;
    name.disabled = folder.disabled = browse.disabled = cancel.disabled = active;
    dialog.setAttribute('aria-busy',String(active));
  }

  function close() {
    if (dialog.close) dialog.close();
    else dialog.removeAttribute('open');
  }

  function dismiss() {
    if (pending) return;
    send('newSession',{action:'cancel'});
    close();
    get('new').focus();
  }

  folder.onchange = ()=>{ error.textContent=''; select(folder.value); };
  browse.onclick = ()=>send('newSession',{action:'browse',folder:chosen});
  cancel.onclick = dismiss;
  dialog.oncancel = e=>{ e.preventDefault(); dismiss(); };
  start.onclick = ()=>{
    if (pending || !chosen) return;
    error.textContent = '';
    loading(true);
    send('newSession',{action:'start',folder:chosen,name:name.value.trim()});
  };
  name.onkeydown = e=>{
    if (e.key==='Enter' && !e.isComposing) { e.preventDefault(); start.click(); }
  };

  function receive(data: NewSessionEvent) {
    switch (data.newSession) {
      case 'open':
        loading(false);
        name.value = '';
        error.textContent = '';
        options(data.folders);
        if (!dialog.hasAttribute('open')) {
          if (dialog.showModal) dialog.showModal();
          else dialog.setAttribute('open','');
        }
        if (chosen) name.focus();
        else browse.focus();
        break;
      case 'folders':
        error.textContent = '';
        options(data.folders,data.folder);
        break;
      case 'created':
        close();
        break;
      case 'idle':
        loading(false);
        break;
      case 'error':
        loading(false);
        error.textContent = data.message;
        break;
    }
  }
  return {receive};
}
Object.assign(window, {piNewSession:createSessionForm});
