'use strict';

const createComposerComponent = function piComposer({node,button,input,menu}) {
  let commands = [], matches = [], selected = 0, selectedId:string, dismissed = false;
  const histories = new Map();
  let cursor = 0, unfinished = '';

  function hide() {
    menu.hidden = true;
    menu.replaceChildren();
    input.setAttribute('aria-expanded','false');
    input.removeAttribute('aria-activedescendant');
  }

  function highlight() {
    const rows = [...menu.querySelectorAll('.command-row')];
    for(const [i,row] of rows.entries()) row.setAttribute('aria-selected',String(i===selected));
    const row = rows[selected];
    if (row) {
      input.setAttribute('aria-activedescendant',row.id);
      row.scrollIntoView?.({block:'nearest'});
    }
  }

  function insert(value) {
    input.value = value;
    input.oninput();
    input.focus();
    input.setSelectionRange?.(value.length,value.length);
  }

  function choose(cmd) {
    if (!cmd) return;
    if (cmd.source==='terminal') {
      const hint = `/${cmd.name} requires the Pi terminal. Nothing was sent.`;
      menu.replaceChildren(node('p','muted',hint));
      matches = [];
      return;
    }
    insert(`/${cmd.name} `);
  }

  function suggest() {
    const text = input.value;
    if (dismissed || !/^\/[^\s]*$/.test(text)) return hide();
    const q = text.slice(1).toLowerCase();
    const score = cmd=>{
      const name = cmd.name.toLowerCase();
      if (name===q) return 0;
      if (name.startsWith(q)) return 1;
      if (name.includes(q)) return 2;
      if (cmd.description?.toLowerCase().includes(q)) return 3;
      return 4;
    };
    matches = commands.filter(c=>score(c)<4).sort((a,b)=>score(a)-score(b));
    selected = 0;
    menu.hidden = false;
    input.setAttribute('aria-expanded','true');
    menu.replaceChildren();
    if (!matches.length) {
      menu.append(node('p','muted','No matching commands. Resume a session for extensions and skills.'));
      return;
    }
    for (const [i,cmd] of matches.entries()) {
      const row = button('',cmd.description || cmd.name,()=>choose(cmd),'command-row');
      row.id = `pi-completion-${i}`;
      row.setAttribute('role','option');
      row.append(node('strong','ell',`/${cmd.name}`),node('span','command-type',cmd.source),
        node('span','meta ell',cmd.description));
      row.onmousedown = e=>e.preventDefault();
      menu.append(row);
    }
    menu.scrollTop = 0;
    highlight();
  }

  function update(id,items,switched) {
    if (switched || id!==selectedId) {
      selectedId = id;
      dismissed = true;
      cursor = 0;
      hide();
    }
    if (!menu.hidden && JSON.stringify(commands)!==JSON.stringify(items)) {
      commands = items;
      suggest();
    } else commands = items;
  }

  function remember(id,text) {
    // In-memory only. Do not retain potentially sensitive shell commands.
    if (!text || text.startsWith('!')) return;
    const history = histories.get(id) || [];
    if (history[0]!==text) history.unshift(text);
    histories.set(id,history.slice(0,40));
    if (selectedId===id) cursor=0;
  }

  function key(e) {
    if (e.isComposing || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return false;
    if (menu.hidden) {
      const history = histories.get(selectedId) || [];
      if (!history.length || !['ArrowUp','ArrowDown'].includes(e.key) || (!cursor && (input.value || e.key==='ArrowDown'))) return false;
      if (!cursor) unfinished = input.value;
      const next = Math.max(0,Math.min(history.length,cursor+(e.key==='ArrowUp'?1:-1)));
      insert(next ? history[next-1] : unfinished);
      cursor = next;
      hide();
    } else {
      if (e.key==='Escape') {
        dismissed = true;
        hide();
      } else if (['ArrowDown','ArrowUp'].includes(e.key) && matches.length) {
        selected = (selected+(e.key==='ArrowDown'?1:-1)+matches.length)%matches.length;
        highlight();
      } else if (e.key==='Tab' || e.key==='Enter') {
        const cmd = matches[selected];
        if (e.key==='Enter' && cmd && input.value===`/${cmd.name}` && cmd.source!=='terminal') {
          hide();
          return false;
        }
        choose(cmd);
      } else return false;
    }
    e.preventDefault();
    return true;
  }
  document.addEventListener('pointerdown',e=>{
    if (e.target!==input && !menu.contains(e.target)) hide();
  });
  return {key,update,insert,hide,remember,change(){
    cursor=0;
    dismissed=false;
    suggest();
  }};
};
Object.assign(window,{piComposer:createComposerComponent});
