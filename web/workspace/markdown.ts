/* global markdownit */
'use strict';

// Translate a closed set of Markdown tokens to DOM. No HTML injection,
// embedded media, command: URIs, automatic navigation or network requests.
const createMarkdownComponent = (() => {
  const md = window.markdownit({html:false,linkify:true,breaks:true});
  md.linkify.set({fuzzyLink:false,fuzzyEmail:false});
  const tags = new Set(['p','h1','h2','h3','h4','h5','h6','blockquote','strong','em','s','ol','ul','li',
    'table','thead','tbody','tr','th','td']);

  function add(parent:HTMLElement,tag:string,text?:string) {
    const el = document.createElement(tag);
    if (text !== undefined) el.textContent = text;
    parent.append(el);
    return el;
  }

  function codeBlock(parent,token,open) {
    const group = add(parent,'div');
    group.className = 'code';
    const bar = add(group,'div');
    bar.className = 'codebar';
    add(bar,'span',token.info?.split(/\s/)[0] || 'text');
    const copy = add(bar,'button','Copy');
    copy.className = 'quiet';
    copy.onclick = async () => {
      try { await navigator.clipboard.writeText(token.content); copy.textContent = 'Copied'; }
      catch { copy.textContent = 'Select code manually'; }
    };
    const code = add(add(group,'pre'),'code');
    const urls = md.linkify.match(token.content) || [];
    let start = 0;
    for (const url of urls) {
      if (!/^https?:$/i.test(url.schema)) continue;
      code.append(document.createTextNode(token.content.slice(start,url.index)));
      target(code,url.url,open).textContent = url.raw;
      start = url.lastIndex;
    }
    code.append(document.createTextNode(token.content.slice(start)));
  }

  function target(parent,href,open) {
    if (open === 'external') {
      // Graph viewers have no workspace file or command access.
      if (!/^https?:\/\//i.test(href) || !URL.canParse(href)) return add(parent,'span');
      const link = document.createElement('a');
      link.className = 'inline-link';
      link.href = href;
      link.title = href;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      parent.append(link);
      return link;
    }
    if (!open || !href || /^(?!(?:https?|file):)[a-z][\w+.-]*:|^\/\//i.test(href)) return add(parent,'span');
    const link = add(parent,'button');
    link.className = 'inline-link';
    link.title = href;
    link.onclick = () => open(href);
    return link;
  }

  function tokens(parent,items,open) {
    const stack = [parent];
    for (const token of items) {
      const current = stack.at(-1);
      if (token.hidden) continue;
      if (token.nesting === -1) { if (stack.length > 1) stack.pop(); continue; }
      if (token.nesting === 1) {
        if (token.type === 'link_open') {
          stack.push(target(current,token.attrGet('href'),open));
        } else {
          const el = add(current,tags.has(token.tag) ? token.tag : 'span');
          if (token.tag === 'ol') (el as HTMLOListElement).start = Number(token.attrGet('start')) || 1;
          stack.push(el);
        }
        continue;
      }
      switch (token.type) {
        case 'inline': tokens(current,token.children,open); break;
        case 'hardbreak': case 'softbreak': add(current,'br'); break;
        case 'hr': add(current,'hr'); break;
        case 'code_inline': {
          const pathLike = /^(?:~\/|\/|\.\.?\/|[\w.-]+\/[\w./-]+|[\w.-]+\.\w+$)/.test(token.content);
          const outer = (pathLike || /^https?:\/\/\S+$/i.test(token.content)) && !['BUTTON','A'].includes(current.tagName) ? target(current,token.content,open) : current;
          add(outer,'code',token.content);
          break;
        }
        case 'fence': case 'code_block': codeBlock(current,token,open); break;
        default: current.append(document.createTextNode(token.content || ''));
      }
    }
  }

  return (parent:HTMLElement,text:string,open?:'external' | ((target:string)=>void)) => {
    try { tokens(parent,md.parse(text,{}),open); }
    catch { parent.textContent = text; }
  };
})();
Object.assign(window,{piMarkdown:createMarkdownComponent});
