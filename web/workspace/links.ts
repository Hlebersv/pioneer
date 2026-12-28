'use strict';

// Keep the picker alive when the transcript gains links. Search and keyboard
// navigation are scoped to this session, never sent to a service.
const createLinksComponent = function piLinks(box,items,{node,button,open}) {
  const prior = box.querySelector('.link-search');
  const field = prior || node('input','link-search');
  field.type = 'search';
  field.placeholder = 'Filter titles or URLs';
  field.setAttribute('aria-label',field.placeholder);
  const tabs = node('div','domain-tabs');
  const results = node('div','link-results');
  const hosts = ['',...new Set(items.map(item=>item.group).filter(Boolean).sort())];
  let host = hosts.includes(field.dataset.host) ? field.dataset.host : '';
  let selected = 0;
  let rows = [];
  function highlight() {
    rows.forEach((row,i)=>{row.classList.toggle('picked',i === selected);});
    rows[selected]?.scrollIntoView?.({block:'nearest'});
  }
  function filter() {
    const query = field.value.trim().toLowerCase();
    const visible = items.filter(item=>(!host || item.group === host) &&
      [item.target,item.label].some(value=>value?.toLowerCase().includes(query)));
    rows = visible.map(item=>{
      const row = button('',item.target,()=>open(item.target),'resource-item web-link');
      row.dir = 'ltr';
      row.append(node('strong','ell',item.label || item.target));
      if (item.label && item.label !== item.target) row.append(node('span','meta ell',item.target));
      return row;
    });
    selected = 0;
    results.replaceChildren(...rows);
    if (!rows.length) results.append(node('p','muted',items.length ? 'No matching links.' : 'No links in this session.'));
    if (rows.length) rows[0].classList.add('picked');
    results.scrollTop = 0;
  }
  function select(index,focus) {
    host = hosts[(index+hosts.length)%hosts.length];
    field.dataset.host = host;
    for (const [i,el] of [...tabs.children].entries()) {
      el.setAttribute('aria-pressed',String(hosts[i] === host));
      if (hosts[i] === host) el.scrollIntoView?.({inline:'nearest',block:'nearest'});
    }
    filter();
    if (focus) field.focus();
  }
  hosts.forEach((domain,i)=>{
    const count = domain ? items.filter(x=>x.group===domain).length : items.length;
    const label = domain || 'All';
    const tab = button(`${label} · ${count}`,label,()=>select(i,true),'domain-tab');
    tabs.append(tab);
  });
  field.oninput = filter;
  field.onkeydown = e=>{
    if (e.isComposing || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (e.key === 'Enter') rows[selected]?.click();
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      selected = Math.max(0,Math.min(rows.length-1,selected+(e.key === 'ArrowUp' ? -1 : 1)));
      highlight();
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      if (field.value && !e.altKey) return;
      select(hosts.indexOf(host)+(e.key === 'ArrowLeft' ? -1 : 1),true);
    } else return;
    e.preventDefault();
  };
  if (prior) {
    prior.nextElementSibling.replaceWith(tabs);
    prior.nextElementSibling.nextElementSibling.replaceWith(results);
  } else {
    box.replaceChildren(field,tabs,results);
    field.focus();
  }
  select(hosts.indexOf(host),false);
};
Object.assign(window,{piLinks:createLinksComponent});
