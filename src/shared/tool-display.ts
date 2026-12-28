'use strict';

const {stripVTControlCharacters} = require('node:util');

// Only serialize tool bodies through forWeb(). Normal session summaries,
// resource indexes and inactive sessions never send entire outputs to VS Code.
// Pi may evaluate the same module more than once (moduleCache: false).
// A namespaced symbol preserves identity without serializing tool bodies.
const BODY = Symbol.for('pi-desk.tool-display');
const LIMIT = 65536;
const secretKey = /^(?:thinkingSignature|redactedThinking|authorization|proxy-authorization|cookie|set-cookie|(?:api[_-]?key|password|passwd|secret|(?:access[_-]?|refresh[_-]?)?token|private[_-]?key))$/i;
const string = value => typeof value === 'string' ? value : '';

function redact(value:string):string {
  return stripVTControlCharacters(value)
    .replace(/\r\n?/g,'\n').replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu,c=>c==='\n' || c==='\t' ? c : '')
    .replace(/-----BEGIN [\w ]*PRIVATE KEY-----[\s\S]*?(?:-----END [\w ]*PRIVATE KEY-----|$)/g,'[redacted key]')
    .replace(/\b(Bearer|Basic)\s+[\w./+=~-]+/gi,'$1 [redacted]')
    .replace(/(["']?\b(?:[\w-]*token|password|passwd|api[_-]?key|authorization|cookie|secret)["']?\s*[:=]\s*)(?:"[^"\n]*"|'[^'\n]*'|[^\s,;]+)/gi,'$1[redacted]')
    .replace(/\b(?:sk-[\w-]{16,}|gh[pousr]_[\w-]{16,})/g,'[redacted]');
}

function clean(value) {
  const text=redact(string(value).slice(0,LIMIT+1));
  return text.length > LIMIT ? `${text.slice(0,LIMIT)}\n… [64 Ki characters]` : text;
}

// Command lines may contain separate flag/value pairs, unlike JSON fields.
function cleanCommand(value:unknown):string {
  return maskFlags(clean(value));
}

function commandPreview(value:string) {
  // Redact the complete bounded journal field first: a private key or a
  // credential can cross the gap between the beginning and the end.
  const text=maskFlags(redact(value));
  if(text.length<=32768)return {text,clipped:false};
  const gap='\n… [middle omitted] …\n';
  return {text:text.slice(0,4096)+gap+text.slice(-(28672-gap.length)),clipped:true};
}

function maskFlags(text:string):string {
  return text.replace(/(--(?:password|passwd|token|secret|api-key|access-token)\s+)(?:"[^"\n]*"|'[^'\n]*'|\S+)/gi,'$1[redacted]');
}

function json(args) {
  try {
    return clean(JSON.stringify(args,(key,value) => secretKey.test(key) ? '[redacted]' : value,2));
  } catch { return ''; }
}

function editPreview(args) {
  const edits = Array.isArray(args?.edits) ? args.edits : [args];
  const lines = [];
  for (const edit of edits) {
    if (typeof edit?.oldText !== 'string' || typeof edit?.newText !== 'string') continue;
    if (lines.length) lines.push('@@');
    lines.push(`- ${edit.oldText.replaceAll('\n','\n- ')}`,`+ ${edit.newText.replaceAll('\n','\n+ ')}`);
  }
  return clean(lines.join('\n'));
}

function callBody(name,args) {
  if (!args) return {};
  if (name === 'codemode') return {source:clean(typeof args === 'string' ? args : args.code ?? args.input),kind:'js'};
  if (name === 'bash' || name === 'bg_run') {
    return {source:clean(args.command),kind:'shell',timeout:Number(args.timeout) || undefined};
  }
  if (name === 'read') {
    const start = Number(args.offset) || 1, limit = Number(args.limit);
    if (limit > 0) return {range:`:${start}-${start+limit-1}`};
    return {range:args.offset ? `:${start}` : ''};
  }
  if (name === 'write') return {source:clean(args.content),kind:'code'};
  if (name === 'edit') return {source:editPreview(args),kind:'diff'};
  // Extension-defined tools: show their invocation, not the execution metadata.
  return {source:Object.keys(args).length ? json(args) : '',kind:'json'};
}

function nested(call) {
  const args = typeof call.args === 'string' ? clean(call.args) : json(call.args);
  return {name:clean(call.name).slice(0,160),status:clean(call.status).slice(0,30),
    args:args.slice(0,2048),error:clean(call.error).slice(0,1200),
    durationMs:Number.isFinite(call.durationMs) ? call.durationMs : undefined,
    cost:Number.isFinite(call.cost) ? call.cost : undefined};
}

function resultBody(name,result,failed = false) {
  if (!result) return {};
  const details = result.details || {};
  const body:ToolBody = {};
  if (name === 'codemode' && Array.isArray(details.calls)) {
    body.calls = details.calls.filter(c=>c?.name).slice(-128).map(nested);
  }
  if (name === 'edit' && details.diff && !failed) body.source = clean(details.diff);
  if (!failed && (name === 'write' || name === 'edit')) return body;
  const content = Array.isArray(result.content) ? result.content
    .filter(b => b?.type === 'text').map(b => string(b.text)).join('\n') : string(result.content);
  let text = clean(content).trimEnd();
  if (name === 'codemode') {
    const header = /^Script (?:completed|failed)\nWall time ([\d.]+) seconds\nOutput:[ \t]*\n?/;
    const match = header.exec(text);
    if (match) {
      body.elapsedMs = Math.round(Number(match[1])*1000);
      text = text.slice(match[0].length).trimStart();
    }
  }
  if (text) body.output = text;
  if (typeof details.fullOutputPath === 'string') body.fullOutputPath = details.fullOutputPath;
  return body;
}

function preview(value,count,tail = false) {
  if (!value || !count) return '';
  const lines = value.split('\n');
  const excerpt = (tail ? lines.slice(-count) : lines.slice(0,count)).join('\n');
  const max = count * 150;
  return tail ? excerpt.slice(-max) : excerpt.slice(0,max);
}

const previewCache = new WeakMap();

function forWeb(message,expanded = false) {
  if (!message?.[BODY]) return message;
  if (!expanded && previewCache.has(message)) return previewCache.get(message);
  const {[BODY]:body,...msg} = message;
  if (msg.durationMs == null && !msg.running) msg.durationMs = body.elapsedMs;
  const {source='',output='',calls=[],...rest} = body;
  const bash = msg.text === 'bash';
  const lines = msg.text === 'read' && !msg.failed ? 0 : 10;
  const input = preview(source,body.kind === 'json' ? 3 : 10,!!msg.preparing);
  const out = preview(output,bash || msg.text === 'codemode' ? 5 : lines,bash);
  const compact = calls.slice(-8).map(c=>({...c,error:'',
    args:c.args.length > 80 ? `${c.args.slice(0,77)}...` : c.args}));
  const more = source !== input || output !== out || calls.length > compact.length ||
    calls.some(c=>c.args.length > 80 || c.error);
  const priced = calls.filter(c=>c.cost);
  if (priced.length > 1) rest.cost = priced.reduce((n,c)=>n+c.cost,0);
  const view = {...msg,...rest,more,expanded,source:expanded ? source : input,output:expanded ? output : out,
    calls:expanded ? calls : compact,earlier:expanded ? 0 : calls.length-compact.length,
    inputCut:!expanded && source !== input,outputCut:!expanded && output !== out};
  if (!expanded) previewCache.set(message,view);
  return view;
}

module.exports = {BODY,callBody,resultBody,forWeb,clean,cleanCommand,commandPreview,secretKey};
