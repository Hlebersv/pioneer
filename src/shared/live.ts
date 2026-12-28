'use strict';

const {clean,callBody}=require('./tool-display');
const {toolTarget}=require('./model');

// Pi normalizes both display summaries and other provider events to the
// same thinking_delta. Only the explicit summary channel can be streamed.
function summaryDelta(event) {
  const data=event?.data;
  if (!data || data.redacted) return '';
  if (data.type==='response.reasoning_summary_part.done') return '\n\n';
  if (data.type==='response.reasoning_summary_text.delta' && typeof data.delta==='string') return data.delta;
  return '';
}

// Child journals can contain provider replay blocks instead of public
// summaries. Never interpret thinking, signatures or raw deltas as prose.
function publicSummary(block) {
  if (block?.type !== 'thinking' || block.redacted) return '';
  const summary=block.summary;
  if (typeof summary==='string') return clean(summary).trim();
  if (!Array.isArray(summary)) return '';
  return summary
    .filter(part=>!part?.redacted && ['summary_text','text'].includes(part?.type) && typeof part.text==='string')
    .map(part=>clean(part.text).trim()).filter(Boolean).join('\n\n').slice(0,12000);
}

// Only the selected public argument fields become previews. Never send a
// provider's partial message, JSON buffer, signature, or arbitrary args.
const fields={codemode:['code','input'],write:['path','content'],edit:['path','oldText','newText'],
  bash:['command'],bg_run:['command'],read:['path']};
function partialArgs(name,raw) {
  const keys=Object.hasOwn(fields,name) && fields[name];
  if (!keys || !raw) return;
  if (name==='codemode' && !raw.trimStart().startsWith('{')) return {code:raw};
  const args={};
  for (const match of raw.matchAll(/"(code|input|path|content|command|oldText|newText)"\s*:\s*"((?:[^"\\]|\\.)*)/g)) {
    if (!keys.includes(match[1])) continue;
    try {args[match[1]]=JSON.parse(`"${match[2]}"`);} catch { /* split escape */ }
  }
  return args;
}
function updateDraft(drafts,event,message) {
  const index=event.contentIndex;
  const part=event.partial?.content?.[index] ?? message?.content?.[index];
  const call=event.toolCall || (part?.type==='toolCall' ? part : undefined);
  const old=drafts.get(index);
  const name=clean(call?.name || event.toolName || old?.name).slice(0,120) || 'tool';
  const id=call?.id || event.id || old?.id || `draft-${index}`;
  if (event.type==='toolcall_end') {
    drafts.set(index,{id,name,args:call?.arguments});
    return;
  }
  if (!old && drafts.size>=32) return;
  const prev=event.type==='toolcall_start'?'':old?.raw || '';
  const raw=Object.hasOwn(fields,name) && typeof event.delta==='string' ? (prev+event.delta).slice(0,65536) : prev;
  drafts.set(index,{id,name,raw,partial:call?.arguments});
}
function displayDraft(draft) {
  const {name,id}=draft;
  if (!Object.hasOwn(fields,name)) return {id,name,display:{}};
  const args=draft.args ?? partialArgs(name,draft.raw) ?? draft.partial;
  const display=callBody(name,args);
  if (name==='edit' && args?.newText && !display.source) display.source=clean(args.newText);
  return {id,name,target:clean(toolTarget(name,args)),display};
}
function compaction(event,previous) {
  const running=event.type==='session_before_compact' || event.type==='compaction_start';
  const entry=event.compactionEntry || event.result || (event.type==='compaction'?event:undefined);
  const tokens=entry?.tokensBefore ?? event.preparation?.tokensBefore ?? previous?.tokens;
  return {role:'compaction',running,reason:event.reason || previous?.reason,
    entryId:entry?.id,aborted:!!event.aborted,failed:!running && !entry && !event.aborted,
    tokens:Number.isSafeInteger(tokens)?tokens:undefined,after:entry?.estimatedTokensAfter,
    text:clean(entry?.summary || event.errorMessage || '')};
}
export ={summaryDelta,publicSummary,partialArgs,updateDraft,displayDraft,compaction};
