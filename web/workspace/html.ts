'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {randomBytes}=require('node:crypto');
const read=(name:string)=>fs.readFileSync(path.join(__dirname,name),'utf8');

function workspaceHtml(instance:string){
  const nonce=randomBytes(18).toString('base64');
  const logo=read('../pi.svg');
  const script=(name:string)=>`<script nonce="${nonce}">${read(`${name}.js`).replace(/<\/script/gi,'<\\/script')}</script>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; frame-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'">
<title>Pioneer · Workspace</title><style nonce="${nonce}">${read('style.css')}\n${read('workspace.css')}\n${read('../pending.css')}\n${read('team.css')}</style></head>
<body class="dashboard locked" data-instance="${instance}">
<div id="bar"><strong>${logo}oneer</strong>${read('tabs.html')}<span id="host"></span><span id="transport" role="status">Offline</span><button class="quiet" id="signout">Sign out</button></div>
<div id="signin"><form id="access-form" autocomplete="off"><h1>${logo}oneer</h1><h2>Connect to workspace</h2><p>Use the key printed by Pioneer on your host. This workspace can read session history and run Pi tools.</p><label for="access-key">Access key</label><input id="access-key" type="password" autocomplete="off" required maxlength="128" autofocus><button>Connect</button><div id="auth-error" role="alert"></div></form></div>
<div id="workspace">${read('chat.html')}<iframe id="board" title="Fleet graph" hidden></iframe></div>
<dialog id="modal"><h2 id="modal-title"></h2><div id="modal-body"></div><div id="modal-actions"></div></dialog>
<dialog id="document"><div class="toolbar"><strong id="doc-title"></strong><button id="doc-copy" class="secondary">Copy</button><button id="doc-close">Close</button></div><div id="doc-body"></div></dialog>
<div id="toast" role="status" hidden></div>${script('../../dist/web')}</body></html>`;
}
module.exports={workspaceHtml};
