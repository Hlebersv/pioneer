'use strict';

// Keep each disclosure mounted while a child streams; fetch only open bodies.
function createLibraryComponent({ $, el, ask, lab }) {
  const files = $('files'),
    calls = $('calls'),
    search = $('artifact-search'),
    viewer = $('lab');
  const mounted = new Map<string, HTMLDetailsElement>();
  const explorer = window.piExplorer.create({$,el,ask});
  const openArtifact=(item:ExplorerFile)=>window.piExplorer.open(item);
  let editor=false;
  let session: string | undefined,
    agent = '',
    entries = [],
    stamp = '',
    tokens = false,
    filtered = 0;
  function reset() {
    explorer.reset();
    mounted.clear();
    stamp = '';
    agent = '';
    entries = [];
    search.value = '';
    files.replaceChildren();
    calls.replaceChildren();
  }
  function report(target: HTMLElement, text: string) {
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.includes('|') && /^\s*\|?\s*:?-{2,}:?\s*\|/.test(lines[i + 1] || '')) {
        const grid = el('table');
        const append = (row: string, tag: string) => {
          const tr = el('tr');
          for (const cell of row
            .trim()
            .replace(/^\||\|$/g, '')
            .split('|')
            .slice(0, 32))
            tr.append(el(tag, '', cell.trim()));
          grid.append(tr);
        };
        append(line, 'th');
        i++;
        while (lines[i + 1]?.includes('|')) append(lines[++i], 'td');
        target.append(grid);
      } else if (/^#{1,6} /.test(line)) target.append(el('h3', '', line.replace(/^#+ /, '')));
      else target.append(document.createTextNode(`${line}\n`));
    }
  }
  function disclosure(item) {
    // One click previews; the explicit action opens the verified target.
    const open=document.createElement('button');
    open.type='button';
    open.className='file-open';
    open.textContent='Open in VS Code';
    open.hidden=!editor;
    open.setAttribute('aria-label',`Open ${item.name.split('/').pop()} in VS Code`);
    open.onclick=()=>openArtifact(item);
    const row = document.createElement('details');
    const summary = el('summary'),
      body = el('pre');
    row.className = item.type === 'Command' ? 'call' : 'file-entry';
    row.dataset.key = item.key;
    summary.append(open);
    row.append(summary, body);
    let seq = 0,
      loaded = '';
    const group = item.group || lab.category(item);
    async function read() {
      if (!row.open || group || loaded === row.dataset.rev) return;
      loaded = row.dataset.rev;
      const ticket = ++seq;
      if (!body.textContent) body.textContent = 'Loading…';
      try {
        const data = await ask('artifact', { key: item.owner, file: item.key });
        if (ticket !== seq || mounted.get(item.key) !== row) return;
        const follow = body.scrollTop + body.clientHeight >= body.scrollHeight - 20;
        const scroll = body.scrollTop;
        body.replaceChildren();
        if (item.type === 'Report' || /\.(md|markdown)$/i.test(item.name) || item.type === 'Final output') {
          report(body, data.text);
        } else if (item.type === 'Diff') {
          for (const line of data.text.split('\n')) {
            const span = el('span', 'diff-line', `${line}\n`);
            if (/^\s*\+/.test(line)) span.classList.add('addition');
            if (/^\s*-/.test(line)) span.classList.add('deletion');
            body.append(span);
          }
        } else body.textContent = data.text || 'Empty output.';
        if (data.clipped) body.append(el('small', '', '\nPartial preview'));
        body.scrollTop = follow && (ticket > 1 || item.type==='Command') ? body.scrollHeight : scroll;
      } catch (e) {
        if (ticket === seq) {
          body.textContent = e.message;
          loaded = '';
        }
      }
    }
    row.ontoggle = () => {
      if (mounted.get(item.key) !== row) return;
      if (!row.open) {
        seq++;
        loaded = '';
        body.replaceChildren();
        if (viewer.parentElement === row) lab.close();
      } else if (group) {
        const previous = viewer.parentElement;
        if (previous?.tagName === 'DETAILS' && previous !== row) previous.open = false;
        row.append(viewer);
        body.hidden = true;
        lab.open(group, agent, item.key);
      } else void read();
    };
    Object.assign(row, { refresh: read });
    return row;
  }
  // Artifact rows share the same identity as long as their path is stable.
  function identity(item) {
    return item.owner ? JSON.stringify([item.owner,item.name]) : '';
  }
  function elapsed(at: number, ended: number, status: string) {
    const until = ended || (status === 'running' ? Date.now() : 0);
    if (!at || until < at) return '';
    const seconds = Math.floor((until - at) / 1000);
    return seconds >= 60 ? `${Math.floor(seconds / 60)}m ${seconds % 60}s` : `${seconds}s`;
  }
  function draw() {
    // A replacement on disk gets a new identity. Reopen its preview only
    // under the original agent, never another agent with a matching name.
    const opened=new Set<string>();
    for(const row of mounted.values())if(row.open && row.dataset.source)opened.add(row.dataset.source);
    const query = (search.value || '').trim().toLowerCase();
    const visible = entries.filter(
      item =>
        (!agent || agent === item.owner) &&
        (item.type === 'Command' ||
          !query ||
          [item.name, item.title, item.owner ? '' : item.type].some(v => v?.toLowerCase().includes(query)))
    );
    const datasets = visible.filter(item => ['tables', 'charts'].includes(lab.category(item)));
    lab.compare(datasets.map(item => item.key));
    if (datasets.length > 1)
      visible.unshift({
        key: 'compare',
        name: 'Compare datasets',
        group: 'charts',
        type: `${datasets.length} datasets`,
      });
    if (!agent && tokens && (!query || 'tokens by agent'.includes(query)))
      visible.unshift({ key: 'usage', name: 'Tokens by agent', group: 'charts', type: 'Chart' });
    const tree:{item:ExplorerFile; row:HTMLDetailsElement}[]=[];
    const keep = new Set<string>(),
      positions = new Map([
        [calls, 0],
        [files, 0],
      ]);
    for (const item of visible) {
      const code = item.type === 'Command';
      const parent = code ? calls : files;
      const row = mounted.get(item.key) || disclosure(item);
      mounted.set(item.key, row);
      if(item.onDisk && opened.has(row.dataset.source=identity(item)))row.open=true;
      // Synthetic comparison rows own no file and carry no action.
      const open=row.querySelector('.file-open') as HTMLButtonElement | null;
      if(open){
        open.hidden=!editor || !item.owner || code || !!item.group;
        open.textContent=item.onDisk?'Open in VS Code':'Open copy in VS Code';
      }
      keep.add(item.key);
      const rev = JSON.stringify([
        item.revision, editor, item.onDisk,
        item.status,
        item.title,
        item.name,
        item.type,
        item.pid,
        item.exitCode,
        item.ended,
      ]);
      if (row.dataset.rev !== rev) {
        row.dataset.rev = rev;
        const time = item.at ? new Date(item.at).toLocaleTimeString() : '';
        const label = [
          code && !agent && item.title,
          item.tool,
          item.taskId,
          item.status || item.type,
          item.pid && `PID ${item.pid}`,
          Number.isInteger(item.exitCode) ? `exit ${item.exitCode}` : '',
          time,
        ]
          .filter(Boolean)
          .join(' · ');
        const title=row.firstElementChild;
        title.replaceChildren(el('strong', '', code ? item.name : item.name.split('/').pop()), el('small', '', label));
        // The label is rebuilt above; keep the row action mounted with it.
        if (code) title.lastElementChild.append(el('span', 'run-time'));
        else {
          title.append(open);
          explorer.actions(row,item);
        }
        if (row.open) void (row as HTMLDetailsElement & { refresh(): void }).refresh();
      }
      if (code) {
        const clock = row.querySelector('.run-time');
        const duration = elapsed(item.at, item.ended, item.status);
        if (clock) clock.textContent = duration ? ` · ${duration}` : '';
      }
      const i = positions.get(parent);
      // Main's commands stay in Runs. Everything a child or tool saved,
      // including a Main run, is a file in the agent tree.
      if (!code) tree.push({item,row});
      else if (parent.children[i] !== row) parent.insertBefore(row, parent.children[i] || null);
      positions.set(parent, i + 1);
    }
    explorer.organize(tree,Boolean(query));
    for (const [key, row] of mounted)
      if (!keep.has(key)) {
        if (viewer.parentElement === row) lab.close();
        row.remove();
        mounted.delete(key);
      }
    for (const [parent, count] of positions) {
      parent.querySelector('.no-results')?.remove();
      parent.querySelector('.filtered-count')?.remove();
      if (!count)
        parent.append(
          el('small', 'no-results', parent === calls ? 'No recorded tool calls.' : 'No matching artifacts.')
        );
      if (parent === files && !agent && filtered)
        parent.append(
          el(
            'small',
            'filtered-count',
            `Workspace scan: ${filtered} file or directory names excluded by filter.`
          )
        );
    }
  }
  function update(state) {
    if (session !== state.id) {
      reset();
      session = state.id;
    }
    const nodes = [state.main, ...state.nodes, ...(state.contributions || [])].filter(Boolean);
    const next = nodes.flatMap(n => (n.artifacts || []).map(f => ({
      ...f, owner:n.key, title:n.title, order:f.at || f.ended || n.ended || n.started || 0,
    })));
    tokens = state.nodes.some(n => Number.isFinite(n.tokens));
    filtered = state.filteredOutputs || 0;
    editor=Boolean(state.editor);
    explorer.update(state.id,editor,Boolean(state.canConnect));
    const signature = JSON.stringify([next, tokens, filtered, editor]);
    if (stamp === signature) {
      for (const item of entries) {
        if (item.status !== 'running') continue;
        const clock = mounted.get(item.key)?.querySelector('.run-time');
        if (clock && item.at) clock.textContent = ` · ${elapsed(item.at, item.ended, item.status)}`;
      }
      return;
    }
    stamp = signature;
    entries = next.sort((a,b)=>a.order-b.order);
    draw();
  }
  search.oninput = draw;
  function focus(key: string) {
    const next = key === 'main' ? '' : key;
    if (next === agent) return;
    // Main shows every agent's results. A child shows only its own artifacts.
    agent = next;
    search.value = '';
    for (const row of mounted.values()) row.open = false;
    lab.close();
    draw();
  }
  return { update, focus, reset };
}
Object.assign(window, { piLibrary: createLibraryComponent });
