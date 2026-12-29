'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {randomBytes}=require('node:crypto');

function graphHtml(mode='editor',instance='') {
  const nonce=randomBytes(18).toString('base64');
  const asset=(name:string)=>fs.readFileSync(path.join(__dirname,name),'utf8');
  const code=asset('../dist/web.js');
  const connect=['browser','monitor','review'].includes(mode)?"'self'":"'none'";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src ${connect}; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Pioneer · Fleet</title>
<style nonce="${nonce}">${asset('graph.css')}
${asset('experiments.css')}
${asset('pending.css')}</style></head>
<body data-mode="${mode}" data-instance="${instance}">${graphBody()}
<script nonce="${nonce}">${code.replace(/<\/script/gi,'<\\/script')}</script></body></html>`;
}
// The VS Code tab mounts the same static DOM in an isolated shadow root.
function graphBody() {
  const logo=fs.readFileSync(path.join(__dirname,'pi.svg'),'utf8');
  return `<header><strong class="logo">${logo}<span>oneer</span></strong><h1>Fleet</h1><div id="session">Connecting…</div><div id="connection">Connecting</div><button id="panel" aria-expanded="true" aria-controls="side">Inspector</button><button id="stop" disabled>Stop all</button><button id="logout" hidden>Sign out</button></header>
<div id="access" hidden>
  <form id="login" autocomplete="off">
    <h2>Connect to Pioneer</h2>
    <p id="access-scope"></p>
    <label for="key">Access key</label>
    <input id="key" type="password" placeholder="Paste the key from your terminal" autocomplete="off" spellcheck="false" autocapitalize="off" required maxlength="128">
    <button id="connect" type="submit">Connect</button>
    <div role="alert" id="login-error"></div>
  </form>
</div>
<main><section><div id="monitor" hidden><label for="sessions">Session</label><select id="sessions"></select><span id="seen"></span></div><div id="overview"><div id="summary"></div></div><div id="questions" hidden></div><div id="canvas" aria-label="Swarm Graph">
<div id="tree"><svg id="edges" aria-hidden="true"></svg><div id="root"></div><div id="agents"></div></div>
<div id="empty" hidden>No subagents yet. New runs will appear here.</div>
<div class="zoom"><button id="zoom-in" aria-label="Zoom in">+</button><button id="scale" title="Reset zoom">100%</button><button id="zoom-out" aria-label="Zoom out">−</button><button id="fit" title="Fit graph" aria-label="Fit graph">⛶</button></div>
<svg id="map" aria-label="Graph overview"></svg></div>
<div id="message-queue" hidden aria-live="polite" aria-label="Pending messages"></div>
<div id="compose"><label for="draft">Message Main</label><small class="command-hint" id="command-hint" role="status" hidden></small><div class="compose-row"><textarea rows="2" id="draft" aria-describedby="command-hint" maxlength="4000" placeholder="Send an instruction to the main agent…"></textarea><button id="send" disabled>Send</button></div><div id="notice" role="status"></div></div></section>
<aside id="side">
  <div id="agent-heading"><strong id="agent-name">Main</strong><span id="agent-state"></span></div>
  <div id="agent-tabs" role="group" aria-label="Agent inspector">
    <button id="tab-thoughts" aria-controls="thoughts" aria-pressed="true">Thoughts</button>
    <button id="tab-runs" aria-controls="runs" aria-pressed="false">Runs (Code)</button>
    <button id="tab-artifacts" aria-controls="artifacts" aria-pressed="false">Artifacts</button>
  </div>
  <div id="thoughts">
    <details id="context"><summary id="agent-meta">Agent details</summary><div id="inspector"></div></details>
    <div id="feed" role="log" aria-label="Live messages" aria-live="polite"></div>
    <div id="result-preview"></div>
    <div id="stream-preview" hidden aria-label="Live generation"></div>
  </div>
  <div id="runs" hidden>
    <div id="calls"></div>
    <details id="log" hidden><summary>Pi transcript</summary><pre id="transcript"></pre></details>
  </div>
  <div id="artifacts" hidden>
    <div id="artifact-toolbar">
      <input id="artifact-search" type="search" aria-label="Search artifacts" placeholder="Search files or agents">
      <button id="editor-connect" hidden title="Approve in the original Pi terminal to browse project files">Connect</button>
      <button id="editor-folder" hidden>Open workspace</button>
    </div>
    <div id="artifact-status" role="status"></div>
    <div id="files"></div>
    <div id="lab" hidden>
      <div class="library-tools"><select id="lab-style" aria-label="View"><option value="line">Lines</option><option value="dots">Scatter</option><option value="bars">Bars</option><option value="table">Table</option></select><select id="lab-metric" aria-label="Metric"></select><select id="lab-zoom" aria-label="Zoom"><option value="1">Full range</option><option value="2">Last 50%</option><option value="4">Last 25%</option><option value="10">Last 10%</option></select></div>
      <div id="lab-body"><div id="lab-chart"></div><div id="lab-legend"></div><div id="lab-note" role="status"></div></div>
    </div>
  </div>
</aside></main>
<dialog id="editor-dialog" aria-labelledby="editor-title">
  <h2 id="editor-title">Open in VS Code</h2>
  <div id="editor-host"></div><pre id="editor-path"></pre>
  <label for="editor-mode">Open on</label>
  <select id="editor-mode"><option value="local">This computer</option><option value="ssh">Remote SSH</option></select>
  <label id="editor-ssh" hidden>SSH host alias<input id="editor-alias" placeholder="my-vm" spellcheck="false" maxlength="160" autocomplete="off"></label>
  <p id="editor-note"></p>
  <div class="actions"><button id="editor-cancel">Cancel</button><button id="editor-copy">Copy path</button><a id="editor-open" target="_top" rel="noreferrer">Open in VS Code</a></div>
</dialog>
<dialog aria-labelledby="confirm-title"><h2 id="confirm-title">Stop all?</h2><p id="description"></p><div class="actions"><button id="cancel" autofocus>Cancel</button><button id="confirm">Stop all</button></div></dialog>`;
}
module.exports={graphHtml,graphBody};
