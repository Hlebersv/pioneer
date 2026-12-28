'use strict';

const {BODY,clean}=require('../shared/tool-display');
const {CONTRIBUTIONS,foreground}=require('../board/data');
const list=value=>Array.isArray(value)?value:[];
const label=value=>clean(value).replace(/\s+/g,' ').trim().slice(0,160);
function displayText(content) {
  if(typeof content==='string') return clean(content).trim();
  return clean(list(content).filter(b=>b?.type==='text' && !b.redacted).map(b=>b.text).join('\n')).trim();
}

// Keep the full recorded text on the extension host, not in every webview update.
const RESULTS=Symbol.for('pi-desk.subagent-results');
function completion(message) {
  if(message?.customType!=='subagent-notify') return;
  const runs=list(message.details?.runs).filter(Boolean);
  const text=displayText(message.content).split('\n\nParent action:')[0].trim();
  if(!text) return;
  const title=runs.length===1 ? label(runs[0].agent) : '';
  const status=label(runs[0]?.status) || 'reported';
  const result={title:title || 'Subagent report',kind:'Completion notice',text,status};
  return {role:'subagent',title:result.title,text:text.slice(0,1800),cut:text.length>1800,status,[RESULTS]:[result]};
}

function childResults(result) {
  const children=[];
  let budget=256*1024;
  for(const item of list(result?.details?.results)) {
    if(!item || budget<=0 || children.length>=64) break;
    const failed=item.exitCode>0 || item.success===false || !!item.error;
    let text=displayText(item.finalOutput) || displayText(item.output);
    let kind='Final output';
    if(!text) {
      const message=list(item.messages).findLast(m=>m?.role==='assistant' && displayText(m.content));
      text=displayText(message?.content);
      kind='Last assistant message';
    }
    if(!text && failed) {text=displayText(item.error);kind='Error';}
    if(!text) continue;
    const title=label(item.sessionName || item.agent) || 'Subagent';
    const clipped=text.length>budget;
    children.push({title,kind,status:failed?'failed':'completed',text:clipped?`${text.slice(0,budget)}\n… [truncated]`:text});
    budget-=text.length;
  }
  if(!children.length && !result?.details?.asyncId && !result?.details?.async) {
    const text=displayText(result?.content);
    if(text) children.push({title:'Subagent',kind:'Tool response',status:result.isError?'failed':'reported',text});
  }
  return children;
}

function attachResults(row,result) {
  if(row.text!=='subagent') return row;
  const children=childResults(result);
  const files=foreground(result);
  if(files.length) row[CONTRIBUTIONS]=files;
  if(children.length) row[RESULTS]=children;
  if(children.length && !row[BODY]?.output) row[BODY].output=children.map(c=>`${c.title}\n${c.text}`).join('\n\n').slice(0,65536);
  return row;
}

function resultRows(messages) {
  const entries=[];
  for(let i=messages.length-1;i>=0 && entries.length<100;i--) {
    const row=messages[i];
    for(const [index,result] of (row[RESULTS] || []).entries()) {
      entries.push({...result,key:`result:${i}:${index}`});
    }
  }
  return entries;
}
module.exports={RESULTS,completion,attachResults,resultRows};
