'use strict';

// Pi-like inline tool blocks. Treat every value, including tokenized source,
// as inert text. Tool output never goes through the Markdown renderer.
const createToolCardComponent = (() => {
  const icons = {ok:'✓',error:'✗',running:'…',cancelled:'⊘'};
  const duration = ms => ms < 1000 ? `${Math.round(ms)}ms` : `${(ms/1000).toFixed(1)}s`;

  function token(parent,kind,text) {
    const span = document.createElement('span');
    span.className = kind;
    span.textContent = text;
    parent.append(span);
  }

  function javascript(pre,text) {
    // Lightweight coloring only. No evaluation or HTML-based highlighter.
    const re = /\/\/[^\n]*|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\x60(?:\\.|[^\x60\\])*\x60|\b(?:async|await|function|const|let|var|if|else|throw|return|try|catch|finally|for|of|in|new|true|false|null|undefined)\b|\b\d+(?:\.\d+)?\b|[a-zA-Z_$][\w$]*(?=\()/g;
    let end = 0;
    for (const match of text.matchAll(re)) {
      if (pre.childElementCount > 3000) break;
      pre.append(document.createTextNode(text.slice(end,match.index)));
      const part = match[0];
      let kind = 'keyword';
      if (part.startsWith('//')) kind = 'comment';
      else if (/^["'\x60]/.test(part)) kind = 'literal';
      else if (/^\d/.test(part)) kind = 'number';
      else if (text[match.index+part.length] === '(') kind = 'fn';
      token(pre,kind,part);
      end = match.index+part.length;
    }
    pre.append(document.createTextNode(text.slice(end)));
  }

  function code(node,text,kind) {
    const pre = node('pre',`tool-code ${kind}`);
    if (kind === 'diff') {
      for (const line of text.split('\n')) {
        let color = 'context';
        if (line.startsWith('+')) color = 'added';
        if (line.startsWith('-')) color = 'removed';
        token(pre,color,`${line}\n`);
      }
    } else if (kind === 'js' || kind === 'json') javascript(pre,text);
    else pre.textContent = text;
    return pre;
  }

  function nested(node,msg) {
    const box = node('div','nested');
    if (msg.earlier) box.append(node('div','meta',`… ${msg.earlier} earlier calls`));
    for (const call of msg.calls) {
      const row = node('div','nested-call');
      const mark = node('span',`state-${call.status}`,icons[call.status] || '·');
      row.append(mark,node('strong','',call.name));
      if (call.args) row.append(node('span','tool-args',call.args));
      if (Number.isFinite(call.durationMs)) row.append(node('span','meta',duration(call.durationMs)));
      if (call.error) row.append(node('div','error',call.error));
      box.append(row);
    }
    return box;
  }

  function clock(el) {
    el.textContent = `Elapsed ${duration(Math.max(0,Date.now()-Number(el.dataset.start)))}`;
  }
  if (typeof setInterval === 'function') setInterval(() => {
    for (const el of document.querySelectorAll('.tool-clock[data-start]')) clock(el);
  },1000);

  return function renderTool(msg,{node,button,send}) {
    let state = 'ok';
    if (msg.failed) state = 'error';
    else if (msg.running || msg.preparing) state = 'running';
    else if (msg.unconfirmed) state = 'unknown';
    const card = node('div',`tool-line card-${state}`);
    if (!msg.expanded) card.classList.add('tool-preview');
    const head = node('div','tool-head');
    const status = node('span',`state-${state}`,icons[state] || '○');
    if (msg.unconfirmed) status.title = 'Call recorded, no result yet';
    head.append(status,node('strong','tool-name',msg.text));
    if (msg.userShell) {
      head.append(node('span','meta',msg.excluded ? 'Excluded from context' : 'In context'));
      if (msg.cancelled) head.append(node('span','meta','Cancelled'));
      else if (Number.isInteger(msg.exitCode)) head.append(node('span','meta',`Exit ${msg.exitCode}`));
    }
    if (msg.target) {
      const label = `${msg.target}${msg.range || ''}`;
      if (msg.files?.includes(msg.target)) {
        head.append(button(label,msg.target,()=>send('open',{target:msg.target}),'link'));
      } else head.append(node('span','target',label));
    }
    if (msg.timeout) head.append(node('span','meta',`timeout ${msg.timeout}s`));
    if (msg.preparing) head.append(node('span','meta','preparing…'));
    if (msg.running) head.append(node('span','state-running','running…'));
    card.append(head);
    if (msg.source) {
      const copy = button('Copy','Copy displayed code',async()=>{
        try { await navigator.clipboard.writeText(msg.source); copy.textContent = 'Copied'; }
        catch { copy.textContent = 'Select code manually'; }
      },'quiet copy-tool');
      head.append(copy);
      const shell = msg.kind === 'shell';
      card.append(code(node,shell ? `$ ${msg.source}` : msg.source,msg.kind));
    }
    if (msg.inputCut) card.append(node('div','meta','…'));
    for (const output of msg.outputs || []) card.append(button(`Open output · ${output.title}`,output.kind,
      ()=>send('openOutput',{key:output.key}),'link agent-output-link'));
    if (msg.calls?.length) card.append(nested(node,msg));
    if (msg.output) {
      const part = node('pre','tool-output',msg.output);
      if (msg.text === 'codemode' || msg.text === 'bash') part.classList.add('short-output');
      if (msg.text === 'bash') part.classList.add('tail-output');
      if (msg.failed) part.classList.add('error');
      card.append(part);
    }
    if (msg.outputCut && msg.text !== 'read') card.append(node('div','meta','…'));
    for (const file of msg.files || []) {
      if (file === msg.target) continue;
      const title = file === msg.fullOutputPath ? `Full output: ${file}` : file;
      card.append(button(title,file,()=>send('open',{target:file}),'link'));
    }
    if (msg.lens && msg.text !== 'lens_diagnostics' && msg.text !== 'lens_diagnostic_mark') {
      const report = node('details','lens-report');
      report.append(node('summary','','Pi Lens'),node('pre','',msg.lens));
      card.append(report);
    }
    const foot = node('div','tool-foot');
    if (msg.running && msg.started) {
      const timer = node('span','meta tool-clock');
      timer.dataset.start = String(msg.started);
      clock(timer);
      foot.append(timer);
    } else if (Number.isFinite(msg.durationMs)) {
      foot.append(node('span','meta',`Took ${duration(msg.durationMs)}`));
    }
    if (msg.more || msg.source || msg.output) {
      const label = msg.expanded ? 'Collapse' : 'Expand';
      const toggle = button(label,`${label} · Ctrl+O — all tools`,
        ()=>send('expandTools',{callId:msg.callId}),'link expand-tool');
      toggle.setAttribute('aria-expanded',String(msg.expanded));
      foot.append(toggle);
      card.addEventListener('click',event => {
        if (toggle.hidden || event.defaultPrevented || event.target.closest('button,a,input,select,textarea,details')) return;
        const selection = window.getSelection?.();
        if (selection && !selection.isCollapsed && selection.containsNode?.(card,true)) return;
        toggle.click();
      });
      toggle.hidden = !msg.more && !msg.expanded;
      card.classList.toggle('clickable',!toggle.hidden);
      // Logical lines also wrap in narrow sidebars. Measure the actual
      // preview after insertion so even a single long line can expand.
      card.measurePreview = () => {
        if (msg.expanded) return;
        let clipped = Boolean(msg.more);
        for (const part of card.querySelectorAll('pre')) {
          if (part.scrollHeight > part.clientHeight+1) {
            clipped = true;
            if (part.classList.contains('tail-output')) part.scrollTop = part.scrollHeight;
          }
        }
        toggle.hidden = !clipped;
        card.classList.toggle('clickable',clipped);
      };
    }
    if (foot.childElementCount) card.append(foot);
    return card;
  };
})();
Object.assign(window,{piToolCard:createToolCardComponent});
