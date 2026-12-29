import assert from 'node:assert/strict';
import {test} from 'node:test';
import vm from 'node:vm';
const {parseHTML}=require('linkedom');
const {workspaceHtml}=require('../web/workspace/html');
const {graphHtml}=require('../web/html');

const tick=()=>new Promise<void>(resolve=>setImmediate(resolve));

function page(html:string,services:object){
  const {document}=parseHTML(html);
  for(const field of document.querySelectorAll('input,textarea,button'))field.form=field.closest('form');
  const context={window:undefined,document,URL,AbortController,TextDecoder,Event,console,
    location:{origin:'http://127.0.0.1'},navigator:{},history:{replaceState(){}},
    requestAnimationFrame:fn=>fn(),setTimeout(){},clearTimeout(){},setInterval(){},
    dispatchEvent(){},addEventListener(){},matchMedia:()=>({matches:false}),ResizeObserver:class{observe(){}},
    ...services};
  context.window=context;
  vm.runInNewContext(document.querySelector('script').textContent,context);
  return (selector:string)=>document.querySelector(selector);
}

async function workspace(openFleet=true){
  const sent=[];
  let stream;
  const $=page(workspaceHtml('test'),{
    sessionStorage:{getItem:()=> 'fixture'},
    fetch:async(url,params)=>{
      if(url==='/events')return new Response(new ReadableStream({start(controller){stream=controller;}}));
      sent.push(JSON.parse(params.body).message);
      return Response.json({data:{}});
    }
  });
  const push=async data=>{stream.enqueue(Buffer.from(JSON.stringify(data)+'\n'));await tick();};
  const connect=async()=>{
    await push({connected:'test',host:'example'});
    await push({selected:'s',sessions:[{id:'s',title:'Demo',cwd:'/demo',tasks:[],agents:[],tools:[],managed:true}],
      chat:[],jobs:[],links:0,fleet:[]});
  };
  await connect();
  if(openFleet) $('#widgets [title="Manage subagents"]').click();
  return {$,sent,push,connect};
}

test('MCP next to Pi Lens toggles inline, refreshes once and clears stale servers',async()=>{
  const {$,sent,push}=await workspace(false);
  const session={id:'s',title:'Demo',cwd:'/demo',tasks:[],agents:[],tools:[],managed:true};
  const state={sessions:[session],selected:'s',chat:[],jobs:[],links:0,fleet:[]};
  const mcp=()=>$('[data-kind="mcp"]');
  const list=$('#resource-list');
  const requests=()=>sent.filter(m=>m.type==='runtime').length;
  const before=requests();
  $('[data-kind="lens"]').click();
  mcp().click();
  assert.equal(mcp().getAttribute('aria-expanded'),'true');
  assert.equal(mcp().getAttribute('aria-controls'),list.id);
  assert.equal($('[data-kind="lens"]').getAttribute('aria-expanded'),'false');
  assert.equal(list.hidden,false);
  assert.match(list.textContent,/No status reported/);
  assert.equal(requests(),before+1);
  await push({...state,mcp:{adapter:[{name:'example',status:'connected',toolCount:4}]}});
  assert.match(list.textContent,/1\/1 connected/);
  assert.match(list.textContent,/exampleconnectedadapter · 4 tools/);
  assert.equal(requests(),before+1);
  mcp().click();
  assert.equal(list.hidden,true);
  assert.equal(requests(),before+1);
  await push({...state,mcp:{adapter:[]}});
  const input=$('#input');
  input.value='/mcp';
  input.form.onsubmit({preventDefault(){}});
  assert.equal(mcp().getAttribute('aria-expanded'),'true');
  assert.match(list.textContent,/No servers configured/);
  assert.equal(requests(),before+2);
  await push({...state,sessions:[{...session,managed:false}],mcp:{adapter:[{name:'old',status:'connected'}]}});
  assert.match(list.textContent,/Resume a session/);
  assert.doesNotMatch(list.textContent,/example|old/);
  mcp().click();
  mcp().click();
  assert.equal(requests(),before+2);
});

test('Chat expands a full path review, shows the policy warning and sends only one decision',async()=>{
  const {$,push,sent}=await workspace(false);
  const session={id:'s',title:'Demo',cwd:'/demo',tasks:[],agents:[],tools:[],managed:true,bridge:true};
  const body='a'.repeat(20000)+'<img src=x> /outside/last.txt';
  const permission={requestId:'path-1',nonce:'check',agent:'Worker',tool:'write',surface:'external_directory_write',
    ruleFloor:'fail-closed',body};
  const state={sessions:[session],selected:'s',chat:[],jobs:[],links:0,fleet:[],permission};
  const proto=Object.getPrototypeOf($('#modal'));
  proto.showModal=function(){this.open=true;};
  proto.close=function(){this.open=false;};
  await push(state);
  assert.match($('.permission-request summary').textContent,/external_directory_write/);
  $('.expand-permission').click();
  assert.equal($('.answer-dialog .review-body').textContent,body);
  assert.equal($('.answer-dialog img'),null);
  assert.match($('.answer-dialog .review-warning').textContent,/policy/);
  await push({...state,partial:'Update'});
  assert.equal(sent.some(m=>m.type==='reviewDecision'),false);
  const allow=$('.answer-dialog .review-allow');
  allow.click();allow.click();
  assert.deepEqual(sent.filter(m=>m.type==='reviewDecision'),[
    {type:'reviewDecision',id:'s',requestId:'path-1',nonce:'check',verdict:'allow'}
  ]);
  await push({...state,permission:undefined});
  assert.equal($('.answer-dialog'),null);
  assert.equal($('.permission-request'),null);
});

test('compact session rows keep tasks collapsed and RPC decisions stay in Pioneer',async()=>{
  const {$,sent,push}=await workspace(false);
  const session={id:'s',title:'Long title',cwd:'/folder',tasks:[{id:'one',title:'A task',parent:''}],
    agents:[],tools:[],managed:true,bridge:false,questionCount:1};
  const permission={requestId:'review',nonce:'one',tool:'write',agent:'Main',body:'details'};
  await push({sessions:[session],selected:'s',chat:[],jobs:[],links:0,fleet:[],permission});
  assert.equal($('#sessions article').childElementCount,1);
  assert.match($('#sessions .row').title,/folder/);
  assert.equal($('#sessions .meta'),null);
  assert.equal($('#sessions .task'),null);
  $('#sessions .session-toggle').click();
  assert.match($('#sessions .task').textContent,/A task/);
  assert.equal($('.review-defer'),null);
  assert.doesNotMatch($('.permission-request').textContent,/Terminal Pi/);
  $('.review-deny').click();
  assert.equal(sent.at(-1).verdict,'deny');
});

test('Bridge questionnaires expand without losing long options, drafts or selections',async()=>{
  const {$,push,sent}=await workspace(false);
  const session={id:'s',title:'Demo',cwd:'/demo',tasks:[],agents:[],tools:[],managed:true,bridge:true};
  const description='Long description\n'+'point '.repeat(400)+'last word';
  const options=[{label:'First',description},{label:'Second',description:'Choice B'}];
  const field={header:'Setup',question:'Which test?\n'+description,options};
  const item={nonce:'first',toolCallId:'call',questions:[field,{...field,header:'More',multiSelect:true}]};
  const state={sessions:[session],selected:'s',chat:[],jobs:[],links:0,fleet:[],questions:[item]};
  const proto=Object.getPrototypeOf($('#modal'));
  proto.showModal=function(){this.open=true;};
  proto.close=function(){this.open=false;};
  await push(state);
  const first=$('.answer-option input');
  const draft=$('.answer-field:last-of-type .answer-text');
  first.checked=true;
  draft.value='Run integration tests';
  $('.expand-question').click();
  const dialog=$('.answer-dialog');
  assert.equal(dialog.open,true);
  assert.equal(dialog.querySelector('.question-text').textContent,field.question);
  assert.equal(dialog.querySelector('.answer-option .meta').textContent,description);
  await push({...state,partial:'Update'});
  assert.equal(dialog.querySelector('input'),first);
  dialog.oncancel({preventDefault(){}});
  assert.equal($('.answer-dialog'),null);
  assert.equal($('.question-card input').checked,true);
  assert.equal($('.answer-field:last-of-type .answer-text').value,draft.value);
  $('.expand-question').click();
  $('.answer-dialog .send-answer').click();
  assert.equal(sent.at(-1).type,'answer');
  assert.equal(sent.at(-1).answers[1].text,'Run integration tests');
  await push({...state,questions:[]});
  assert.equal(dialog.open,false);
  assert.equal($('#questions').hidden,true);
});

test('Chat explains Bridge commands, preserves drafts and routes supported commands',async()=>{
  const {$,push,sent}=await workspace(false);
  const session={id:'s',title:'Demo',cwd:'/demo',tasks:[],agents:[],tools:[],managed:true,bridge:true};
  const state={sessions:[session],selected:'s',jobs:[],chat:[],commands:[{name:'reload',source:'terminal'}]};
  await push(state);
  const input=$('#input');
  for(const value of ['!pwd','!!pwd','/reload']){
    input.value=value;input.oninput();
    assert.equal($('#send').disabled,true);
    assert.match($('#command-hint').textContent,/terminal/);
    input.form.onsubmit({preventDefault(){}});
    assert.equal(input.value,value);
    assert.equal(sent.some(m=>m.type==='send'),false);
  }
  input.value='/name Example';input.oninput();
  assert.equal($('#command-hint').hidden,true);
  input.form.onsubmit({preventDefault(){}});
  assert.equal(sent.at(-1).message,'/name Example');
  await push({sent:'s',message:'/name Example'});
  await push({...state,sessions:[{...session,bridge:false}]});
  input.value='!!pwd';input.oninput();
  assert.equal($('#send').disabled,false);
  assert.match($('#send').textContent,/no context/);
});

test('Fleet explains its text-only composer before submitting a command',async()=>{
  const state={id:'s',connected:true,main:{key:'main',title:'Main',source:'main'},nodes:[],feed:[]};
  const $=page(graphHtml('demo'),{demoRequest:async()=>state});
  await tick();
  const input=$('#draft');
  for(const value of ['!pwd',' /model']){
    input.value=value;input.oninput();
    assert.equal($('#send').disabled,true);
    assert.match($('#command-hint').textContent,/Chat/);
  }
  input.value='Please check';input.oninput();
  assert.equal($('#command-hint').hidden,true);
  assert.equal($('#send').disabled,false);
});

test('active swarms open Fleet only once and never interrupt a draft',async()=>{
  const {$,push}=await workspace(false);
  const tab=$('#tab-fleet');
  const update=agents=>push({selected:'s',sessions:[{id:'s',title:'Demo',cwd:'/demo',agents,tasks:[],tools:[],managed:true}],
    chat:[],jobs:[],links:0,fleet:[]});
  const agent={id:'one',title:'Reviewer'};
  assert.equal(tab.getAttribute('aria-pressed'),'true');
  assert.equal($('#board').src,'/board');
  $('#tab-chat').click();
  assert.equal($('#tab-chat').getAttribute('aria-pressed'),'true');
  await update([agent]);
  assert.equal(tab.getAttribute('aria-pressed'),'true');
  $('#tab-chat').click();
  await update([agent,{id:'two',title:'Checker'}]);
  assert.equal($('#board').hidden,true);
  await update([]);
  $('#input').value='Keep me';
  await update([agent]);
  assert.equal($('#board').hidden,true);
  assert.equal($('#input').value,'Keep me');
});

test('workspace Chat and Fleet share text, live tools and one ordered state stream',async()=>{
  let push,receiveGraph,receiveHost;
  const origin='http://127.0.0.1';
  const base={id:'s',title:'Demo',connected:true,boardRevision:1,main:{key:'main',source:'main',title:'Main'},nodes:[],feed:[]};
  const requests=[];
  const chat=page(workspaceHtml('test'),{
    addEventListener:(type,cb)=>{if(type==='message')receiveHost=cb;},
    sessionStorage:{getItem:()=> 'fixture'},
    fetch:async(url,params)=>{
      if(url==='/events')return new Response(new ReadableStream({start(controller){
        push=async frame=>{controller.enqueue(Buffer.from(JSON.stringify(frame)+'\n'));await tick();};
      }}));
      const body=JSON.parse(params.body);
      requests.push(body);
      return Response.json({data:body.action==='board'?base:{}});
    }
  });
  const session={id:'s',title:'Demo',cwd:'/demo',agents:[],tools:[],tasks:[],managed:true};
  const state={selected:'s',sessions:[session],chat:[],jobs:[],links:0,fleet:[],partial:'Hello'};
  await push({connected:'mock',host:'test'});
  await push(state);
  chat('#tab-fleet').click();
  const child={postMessage:data=>receiveGraph({source:parent,origin,data})};
  const parent={postMessage:data=>receiveHost({source:child,origin,data})};
  Object.defineProperty(chat('#board'),'contentWindow',{value:child});
  const fleet=page(graphHtml('workspace'),{
    parent,location:{origin},
    addEventListener:(type,cb)=>{if(type==='message')receiveGraph=cb;},
    setInterval:()=>assert.fail('embedded graph must not poll')
  });
  await tick();
  assert.equal(fleet('#stream-preview .live-text').textContent,'Hello');
  const current=fleet('#stream-preview .live-text');
  await push({id:'s',stream:true,offset:5,delta:' there'});
  assert.equal(fleet('#stream-preview .live-text'),current);
  assert.equal(current.textContent,chat('#chat .streaming .body').textContent);
  await push({id:'other',stream:true,offset:11,delta:'wrong'});
  assert.equal(current.textContent,'Hello there');
  await push({researchStream:true,id:'s',research:[{label:'Research Director',text:'First finding'}]});
  assert.equal(chat('#chat .research-live .body').textContent,'First finding');
  assert.match(fleet('#stream-preview').textContent,/Research DirectorFirst finding/);
  await push({researchStream:true,id:'s',research:[]});
  assert.equal(chat('#chat .research-live'),null);
  assert.doesNotMatch(fleet('#stream-preview').textContent,/First finding/);
  await push({...state,partial:'',activity:[{role:'thinking',running:true,text:'Public summary'},
    {role:'tool',preparing:true,text:'codemode',source:'return 1'},
    {role:'tool',running:true,excluded:true,text:'bash',source:'excluded'}]});
  assert.match(fleet('#stream-preview').textContent,/Public summary.*codemode.*return 1/);
  assert.doesNotMatch(fleet('#stream-preview').textContent,/excluded/);
  await push({...state,partial:'',chat:[{role:'assistant',text:'Done'}]});
  await push({boardPatch:true,id:'s',base:1,revision:2,patch:{feed:[{key:'main',title:'Main',kind:'Message',body:'Done'}]}});
  assert.equal(fleet('#stream-preview').hidden,true);
  assert.equal(fleet('#feed .thought-md').textContent,'Done');
  const nodes=[{key:'a',title:'Agent A',parent:'main',active:true,writing:'First draft'},
    {key:'b',title:'Agent B',parent:'main',active:true,writing:'Second draft',liveTools:[{name:'bash',output:'Step 1'}]}];
  await push({boardPatch:true,id:'s',base:2,revision:3,patch:{nodes}});
  assert.match(fleet('#stream-preview').textContent,/First draft.*Second draft.*Running · bash.*Step 1/);
  fleet('#agents .agent').click();
  assert.match(fleet('#stream-preview').textContent,/First draft/);
  assert.doesNotMatch(fleet('#stream-preview').textContent,/Second draft|Step 1/);
  await push({id:'s',stream:true,offset:0,delta:'Main only'});
  assert.doesNotMatch(fleet('#stream-preview').textContent,/Main only/);
  await push({boardPatch:true,id:'s',base:3,revision:4,patch:{nodes:[{...nodes[0],active:false},nodes[1]]}});
  assert.equal(fleet('#stream-preview').hidden,true);
  assert.equal(requests.filter(r=>r.action==='board').length,1);
  assert.equal(requests.find(r=>r.action==='board').message.watch,true);
  await push({boardPatch:true,id:'s',base:5,revision:6,patch:{title:'Out of order'}});
  assert.equal(requests.filter(r=>r.action==='board').length,2);
  assert.notEqual(fleet('#session').textContent,'Out of order');
  chat('#tab-chat').click();
  chat('#input').value='/artifacts';
  chat('#input').form.onsubmit({preventDefault(){}});
  assert.equal(chat('#board').hidden,false);
  assert.equal(fleet('#artifacts').hidden,false);
  assert.equal(requests.some(r=>r.message?.message==='/artifacts'),false);
});

test('Web has one Fleet graph tab and returns to chat without reloading the graph',async()=>{
  const {$,sent}=await workspace();
  assert.equal($('#tab-swarm, #tab-split, #head .fleet-button, #head .graph-button'),null);
  const tab=$('#tab-fleet');
  assert.equal(tab.textContent,'Fleet');
  tab.click();
  const board=$('#board');
  assert.equal(board.src,'/board');
  assert.equal(board.hidden,false);
  assert.equal(tab.getAttribute('aria-pressed'),'true');
  assert.equal($('#tab-chat').getAttribute('aria-pressed'),'false');
  $('#tab-chat').click();
  assert.equal(board.hidden,true);
  tab.click();
  assert.equal($('#board'),board);
  $('#tab-outputs').click();
  assert.equal(sent.at(-1).type,'outputs');
});

test('Thoughts renders Markdown safely in live messages and previews',async()=>{
  const first={key:'a',title:'Reviewer',kind:'Message',body:[
    '## Findings','', '**Passed** and `inline`', '', '- one','- two','',
    '| Metric | Value |','| --- | --- |','| Tests | 12 |','',
    '~~~ts','const x = 1;','~~~','',
    '[Docs](https://example.org/guide) [Local](file:///tmp/no) [Bad](command:run)',
    '![external](https://example.org/img) <script>alert(1)</script>'
  ].join('\n')};
  const state={id:'s',main:{key:'main',title:'Main',source:'main',progress:'**Running**'},
    nodes:[{key:'a',title:'Reviewer',parent:'main',active:true,source:'async',status:'running',
      outputPreview:{kind:'Last assistant message',text:'### Review\n\n*Done*'}}],feed:[first]};
  let refresh;
  const $=page(graphHtml('demo'),{
    setInterval:(fn,delay)=>{if(delay===1000)refresh=fn;},
    demoRequest:async()=>state
  });
  await tick();
  assert.equal($('#feed h2').textContent,'Findings');
  assert.equal($('#feed strong').textContent,'Passed');
  assert.equal($('#feed li').textContent,'one');
  assert.equal($('#feed td').textContent,'Tests');
  assert.equal($('#feed pre code').textContent.trim(),'const x = 1;');
  assert.equal($('#feed .codebar button').textContent,'Copy');
  assert.equal($('#feed a').getAttribute('href'),'https://example.org/guide');
  assert.equal($('#feed img, #feed script, #feed a:not([href^="https:"])'),null);
  assert.equal($('#result-preview strong').textContent,'Running');
  const row=$('#feed article');
  state.feed.push({...first,body:'Next **step**'});
  refresh();await tick();
  assert.equal($('#feed article'),row);
  assert.equal($('#feed article:last-child strong').textContent,'step');
  $('#agents .agent').click();
  assert.equal($('#result-preview em').textContent,'Done');
});

test('a quiet agent shows observed activity, then its public update once without protocol text',async()=>{
  const child={key:'a',title:'Reviewer',parent:'main',source:'async',active:true,status:'running',
    artifacts:[{type:'Command',tool:'read',status:'completed',name:'file',key:'read-a'},
      {type:'Command',tool:'grep',status:'running',name:'search',key:'grep-a'}],
    outputPreview:{kind:'Recent output',text:'grep: service noise'}};
  const feed=[];
  const state={id:'s',main:{key:'main',title:'Main',source:'main'},nodes:[child],feed};
  let refresh;
  const $=page(graphHtml('demo'),{
    setInterval:(fn,delay)=>{if(delay===1000)refresh=fn;},
    demoRequest:async()=>state
  });
  await tick();
  $('#agents .agent').click();
  assert.match($('#thoughts').textContent,/File reads: 1 · Searches: 1 · 1 in progress/);
  assert.match($('#feed').textContent,/Waiting for a public update/);
  assert.doesNotMatch($('#thoughts').textContent,/service noise/);
  const body='DESK_POST: Checked **metrics**.';
  child.outputPreview={kind:'Last assistant message',text:body};
  feed.push({key:'a',kind:'Message',title:'Reviewer',body});
  refresh();await tick();
  assert.equal($('#feed strong').textContent,'metrics');
  assert.equal($('#feed .kind').textContent,'Update');
  assert.doesNotMatch($('#thoughts').textContent,/DESK_POST|service noise/);
  assert.equal($('#thoughts').textContent.split('Checked').length,2);
  assert.equal($('#agent-name').textContent,'Reviewer');
});

test('reconnect discards pending Fleet requests without resending; stale replies are ignored',async()=>{
  const {$,sent,push,connect}=await workspace();
  const add=$('#fleet .toolbar .primary');
  add.click();
  const first=sent.at(-1);
  assert.equal(first.action,'catalog');
  assert.equal(add.disabled,true);
  await connect();
  assert.equal(add.disabled,false);
  add.click();
  const second=sent.at(-1);
  await push({id:'s',fleetReply:true,request:first.request,text:'obsolete'});
  assert.equal(add.disabled,true);
  await push({id:'s',fleetReply:true,request:second.request,roles:['reviewer'],models:['demo/a']});
  $('.fleet-plan textarea').value='Audit';
  $('.fleet-launch').click();
  assert.equal(sent.at(-1).action,'launch');
  await connect();
  assert.match($('.fleet-reply').textContent,/Nothing was resent/);
  assert.equal(sent.filter(m=>m.action==='launch').length,1);
  assert.equal($('.fleet-launch').disabled,false);
});

test('delayed Team catalog preserves Research; reconnect refreshes state but not a pending launch',async()=>{
  const {$,sent,push,connect}=await workspace();
  $('.team-toggle').click();
  const panel=$('.team-panel');
  const mode=panel.querySelector('[aria-label="Swarm mode"]');
  const topic=panel.querySelector('[aria-label="Research skill"]');
  mode.options[1].selected=true;mode.onchange();
  topic.options[1].selected=true;
  const team={goal:'Check',limit:1,paused:false,available:1,questions:0,unreviewed:[],advice:[],posts:[],
    jobs:[{id:'one',title:'First',role:'reviewer',model:'p/a',kind:'task',needs:[],status:'ready'}]};
  Object.defineProperty(panel.querySelector('[aria-label="Parallel runs"]'),'value',{value:'1',writable:true});
  await push({id:'s',teamReply:true,request:sent.at(-1).request,result:{team,models:['p/a'],roles:['reviewer'],
    researchTopics:[{id:'compute',label:'Compute'}]}});
  assert.equal(mode.value,'research');
  assert.equal(topic.value,'general');
  assert.equal(topic.hidden,false);
  panel.querySelector('.team-card button').click();
  assert.equal(sent.at(-1).action,'launch');
  await connect();
  const refresh=sent.findLast(m=>m.type==='team');
  assert.equal(refresh.action,'state');
  assert.equal(sent.filter(m=>m.action==='launch').length,1);
  await push({id:'s',teamReply:true,request:refresh.request,result:{team}});
  assert.equal(panel.getAttribute('aria-busy'),'false');
  assert.match(panel.textContent,/Nothing was resent/);
});

async function lab(files,values){
  const state={id:'s',main:{key:'main',title:'Main',source:'main'},nodes:[
    {key:'a',title:'Analyst',parent:'main',status:'running',active:true,artifacts:files}
  ]};
  const $=page(graphHtml('demo'),{DOMParser:require('linkedom').DOMParser,
    demoRequest:async m=>m.action==='state'?state:values[m.file]});
  await tick();
  $('#tab-artifacts').click();
  const row=$('#files details');
  row.open=true;row.ontoggle();await tick();
  return $;
}

test('Web explorer groups by agent and directory, filters without losing folding, and uses explicit editor links',async()=>{
  const files=[{name:'reports/run 3/summary.md',key:'report',revision:'a',onDisk:true,type:'Report'},
    {name:'reports/run 3/notes.txt',key:'note',type:'Write snapshot'}];
  const mainFiles=[{name:'plan.md',key:'plan',revision:'p',onDisk:true,type:'Report'},
    {key:'cmd',name:'python train.py',type:'Command'}];
  const state={id:'s',editor:true,connected:true,main:{key:'main',title:'Main',source:'main',artifacts:mainFiles},
    nodes:[{key:'a',title:'Analyst',parent:'main',artifacts:files}]};
  const requests=[];
  const $=page(graphHtml('demo'),{demoRequest:async m=>{
    if(m.action==='state')return state;
    requests.push(m);
    if(m.action==='editor')return {kind:m.kind,host:'remote-box',remote:true,
      path:m.kind==='workspace'?'/home/my user/work':'/home/my user/work/reports/run 3/summary.md'};
    return {text:'Preview'};
  }});
  await tick();
  const dialog=$('#editor-dialog');
  dialog.showModal=()=>{dialog.open=true;};
  dialog.close=()=>{dialog.open=false;};
  Object.defineProperty($('#editor-mode'),'value',{value:'local',writable:true});
  $('#tab-artifacts').click();
  const folders=$('#files').querySelectorAll('.folder-row');
  assert.deepEqual([...folders].map(row=>row.firstElementChild.textContent),['Main','Analyst','reports','run 3']);
  assert.equal($('#calls details').dataset.key,'cmd');
  folders[1].click();
  const filter=$('#artifact-search');
  filter.value='summary';filter.oninput();
  assert.equal(folders[1].getAttribute('aria-expanded'),'true');
  assert.equal($('#files').querySelectorAll('.file-entry').length,1);
  filter.value='';filter.oninput();
  assert.equal(folders[1].getAttribute('aria-expanded'),'false');
  folders[1].click();
  const row=$('#files [data-key=report]');
  assert.equal(row.querySelector('summary strong').textContent,'summary.md');
  row.open=true;row.ontoggle();await tick();
  assert.equal(row.querySelector('pre').textContent.trim(),'Preview');
  assert.equal(requests.some(m=>m.action==='editor'),false);
  // The row action does not require expanding the preview first.
  row.open=false;
  row.querySelector('summary .file-open').click();await tick();
  assert.equal(requests.at(-1).kind,'file');
  assert.equal(requests.at(-1).file,'report');
  assert.equal(requests.at(-1).path,undefined);
  const alias=$('#editor-alias'),mode=$('#editor-mode'),link=$('#editor-open');
  assert.equal(link.hasAttribute('href'),false);
  alias.value='unsafe/foo?bar';alias.oninput();
  assert.equal(link.hasAttribute('href'),false);
  alias.value='my-vm';alias.oninput();
  assert.equal(link.getAttribute('href'),'vscode://vscode-remote/ssh-remote+my-vm/home/my%20user/work/reports/run%203/summary.md');
  mode.value='local';mode.onchange();
  assert.equal(link.getAttribute('href'),'vscode://file/home/my%20user/work/reports/run%203/summary.md');
  $('#editor-cancel').click();$('#editor-folder').click();await tick();
  assert.equal(requests.at(-1).kind,'workspace');
  mode.value='local';mode.onchange();
  assert.equal(link.getAttribute('href'),'vscode://file/home/my%20user/work/');
  assert.match($('#files [data-key=note] summary .file-open').textContent,/Open copy/);
  assert.match($('#files [data-key=plan] summary .file-open').textContent,/Open in VS Code/);
  assert.equal($('#calls [data-key=cmd] summary strong').textContent,'python train.py');
});

test('plots preserve missing observations, actual offsets and quality notes',async()=>{
  const $=await lab([{key:'a',name:'loss.csv',type:'Metrics',ignored:2,omitted:1,conflicts:1}],{
    a:{text:'loss\n1\n2\n""\n4\n5',rowOffset:488,clipped:true}
  });
  assert.equal($('#lab-chart').querySelectorAll('polyline').length,2);
  assert.equal($('#lab-chart').querySelectorAll('circle').length,4);
  assert.match($('#lab-chart title').textContent,/488/);
  assert.match($('#lab-note').textContent,/partial preview.*2 metric lines ignored.*1 field skipped.*1 value replaced/);
});

test('comparisons distinguish row numbers from steps and include every run in the table',async()=>{
  const files=['a','b','c'].map(key=>({key,name:key+'.json',type:'Metrics'}));
  const values=Object.fromEntries(files.map(({key})=>[key,{text:JSON.stringify(
    Array.from({length:300},(_,i)=>key==='c'?{loss:i}:{step:i,loss:i})
  )}]));
  const $=await lab(files,values);
  assert.match($('#lab-note').textContent,/Cannot overlay Step and Row/);
  const style=$('#lab-style');
  Object.defineProperty(style,'value',{value:'table'});
  style.onchange();await tick();
  const text=$('#lab-chart table').textContent;
  for(const {name} of files)assert.ok(text.includes(name));
  assert.equal($('#lab-chart table').querySelectorAll('tr').length,251);
});

test('filtering artifacts can select comparison inputs beyond the first eight',async()=>{
  const files=Array.from({length:10},(_,i)=>({key:String(i),type:'Metrics',name:(i<8?'baseline':'candidate')+i+'.json'}));
  const values=Object.fromEntries(files.map(({key})=>[key,{text:JSON.stringify([{step:0,loss:Number(key)}])}]));
  const $=await lab(files,values);
  assert.match($('#lab-note').textContent,/2 datasets not shown/);
  const input=$('#artifact-search');
  input.value='candidate';input.oninput();await tick();
  const legend=$('#lab-legend');
  assert.equal(legend.querySelectorAll('button').length,2);
  assert.match(legend.textContent,/candidate8/);
  assert.match(legend.textContent,/candidate9/);
  assert.doesNotMatch(legend.textContent,/baseline/);
});

test('figure preview preserves stroke and local path glyphs but rejects external paint',async()=>{
  const files=[{type:'Figure',key:'chart',name:'curve.svg'}];
  const chart={text:'<svg xmlns="http://www.w3.org/2000/svg"><defs><path id="g" d="M0 0h8v8h-8z"/></defs><path d="M0 40L30 1" style="fill:none;stroke:#1f77b4;stroke-width:2"/><use href="#g"/></svg>'};
  const $=await lab(files,{chart});
  assert.equal($('#lab-chart path')?.getAttribute('stroke'),'#1f77b4',$('#lab-note').textContent);
  assert.equal($('#lab-chart path').getAttribute('fill'),'none');
  assert.equal($('#lab-chart').querySelectorAll('path').length,2);
  assert.equal($('#lab-chart use'),null);
  const block=await lab(files,{chart:{text:chart.text.replace('fill:none','fill:url(https://example.invalid/x)')}});
  assert.match(block('#lab-note').textContent,/Unsupported SVG/);
  assert.equal(block('#lab-chart svg'),null);
});

test('inspector opens at the latest row, keeps chronological order and respects manual scroll',async()=>{
  let refresh;
  const items=[];
  const add=at=>items.unshift({key:'c'+at,type:'Command',name:'Call '+at,at},
    {key:'f'+at,type:'Write snapshot',name:'File '+at,at});
  add(10);add(30);add(20);
  const state={id:'s',main:{key:'main',source:'main',title:'Main',artifacts:items},nodes:[],feed:[
    {key:'main',title:'Main',at:20,kind:'Message',body:'Newer'},
    {key:'main',title:'Main',at:10,kind:'Message',body:'Older'}]};
  const $=page(graphHtml('demo'),{demoRequest:async()=>state,setInterval:fn=>{refresh=fn;}});
  for(const name of ['thoughts','runs','artifacts']){
    const pane=$('#'+name);
    // A data mutation does not change layout until the new DOM rows exist.
    const height=()=>name==='thoughts' ? pane.querySelectorAll('article').length*300 :
      pane.querySelectorAll('.call,.file-entry').length*200;
    Object.defineProperties(pane,{scrollHeight:{get:height},clientHeight:{value:200},
      scrollTop:{value:0,writable:true}});
  }
  await tick();
  assert.equal($('#thoughts').scrollTop,600);
  assert.match($('#feed').textContent,/Older.*Newer/);
  for(const [name,list] of [['runs','calls'],['artifacts','files']]){
    $('#tab-'+name).click();
    const pane=$('#'+name);
    assert.equal(pane.scrollTop,items.length*100);
    const order=()=>[...$('#'+list).querySelectorAll('details')].map(row=>Number(row.dataset.key.slice(1)));
    assert.deepEqual(order(),[...order()].sort((a,b)=>a-b));
    pane.scrollTop=25;
    add(items.length*10);
    await refresh();await tick();
    assert.equal(pane.scrollTop,25);
    pane.scrollTop=pane.scrollHeight-pane.clientHeight;
    add(items.length*10);
    await refresh();await tick();
    assert.equal(pane.scrollTop,pane.scrollHeight);
  }
});

test('a live preview updates in place and the selected tab stays open',async()=>{
  const file={key:'answer',type:'Last assistant message',name:'Last assistant message',revision:1};
  const state={id:'s',main:{key:'main',title:'Main',source:'main'},nodes:[
    {key:'a',title:'Reviewer',parent:'main',status:'running',active:true,artifacts:[file]}
  ]};
  let refresh;
  const $=page(graphHtml('demo'),{
    setInterval:(fn,delay)=>{if(delay===1000)refresh=fn;},
    demoRequest:async m=>m.action==='state'?state:{text:file.revision===1?'one':'two'}
  });
  await tick();
  $('#tab-artifacts').click();
  const row=$('#files details');
  row.open=true;row.ontoggle();await tick();
  assert.equal(row.querySelector('pre').textContent,'one');
  file.revision++;
  refresh();await tick();
  assert.equal(row,$('#files details'));
  assert.equal(row.querySelector('pre').textContent,'two');
  assert.equal(row.open,true);
  assert.equal($('#artifacts').hidden,false);
});
