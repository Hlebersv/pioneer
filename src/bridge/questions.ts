'use strict';

const {randomUUID} = require('node:crypto');

const prefix = 'rpiv:ask-user:';
function projectQuestions(items) {
  if (!Array.isArray(items) || !items.length || items.length>4) return;
  const result = [];
  let size = 0;
  for (const q of items) {
    if (!q || typeof q.question!=='string' || typeof q.header!=='string' ||
        !Array.isArray(q.options) || q.options.length<2 || q.options.length>4) return;
    const options = [];
    size += q.header.length+q.question.length;
    for (const opt of q.options) {
      if (typeof opt?.label!=='string' || typeof opt.description!=='string') return;
      size += opt.label.length+opt.description.length;
      options.push({label:opt.label,description:opt.description,hasPreview:!!opt.hasPreview});
    }
    // Never truncate a choice into a different question.
    if (size>32000) return;
    result.push({header:q.header,question:q.question,multiSelect:q.multiSelect===true,options});
  }
  return result;
}

function validate(questions,answers) {
  if (!Array.isArray(answers) || answers.length!==questions.length) throw new Error('Answer every question.');
  return questions.map((question,index)=>{
    const part = answers[index];
    const indexes = part?.optionIndexes ?? [];
    const text = typeof part?.text==='string' ? part.text.trim() : '';
    if (part?.questionIndex!==index || !Array.isArray(indexes) || text.length>8000 ||
        new Set(indexes).size!==indexes.length ||
        indexes.some(i=>!Number.isInteger(i) || i<0 || i>=question.options.length)) {
      throw new Error('Invalid answer.');
    }
    const count = indexes.length + Number(!!text);
    if (!count || (!question.multiSelect && count!==1)) throw new Error('Check your selections.');
    return {questionIndex:index,optionIndexes:indexes,...(text ? {text} : {})};
  });
}

// Only the public questionnaire channel is supported. Never synthesize
// keystrokes, answer permission dialogs or inject answers into the chat.
function createQuestions(pi,publish) {
  const open = new Map(), pending = new Map();
  function list() { return [...open.values()]; }
  function remove(id) {
    if (open.delete(id)) publish(list());
  }
  pi.events?.on(prefix+'prompt',event=>{
    const id = event?.toolCallId;
    if (typeof id!=='string' || !id || id.length>512 || open.has(id) || open.size>=8) return;
    const questions = projectQuestions(event.questions);
    if (!questions) return;
    open.set(id,{toolCallId:id,nonce:randomUUID(),questions});
    publish(list());
  });
  pi.events?.on(prefix+'blocked',event=>{
    if (event?.active===false) remove(event.toolCallId);
  });
  pi.on('tool_execution_end',event=>remove(event.toolCallId));
  pi.events?.on(prefix+'answer-result',result=>{
    const item = pending.get(result?.requestId);
    if (!item || item.id!==result.toolCallId) return;
    if (result.ok===true || result.code==='not_found') remove(item.id);
    item.finish(result.ok===true ? undefined : new Error(result.code==='not_found' ?
      'Already answered or closed.' : 'Pi rejected this answer. Check the terminal.'));
  });

  function answer(req) {
    const item = open.get(req.toolCallId);
    if (!item || item.nonce!==req.nonce) throw new Error('Question closed or changed.');
    if ([...pending.values()].some(p=>p.id===item.toolCallId)) throw new Error('Answer already pending.');
    const answers = validate(item.questions,req.answers);
    const requestId = randomUUID();
    return new Promise((resolve,reject)=>{
      const timer = setTimeout(()=>finish(new Error('No acknowledgement. Check the terminal before retrying.')),5000);
      function finish(error) {
        clearTimeout(timer);
        pending.delete(requestId);
        if (error) reject(error);
        else resolve({accepted:true});
      }
      pending.set(requestId,{id:item.toolCallId,finish});
      try {
        pi.events.emit(prefix+'answer',{toolCallId:item.toolCallId,requestId,answers});
      } catch (error) { finish(error); }
    });
  }
  function clear() {
    open.clear();
    for (const item of pending.values()) item.finish(new Error('Session closed.'));
  }
  return {list,answer,clear};
}
module.exports = {createQuestions,projectQuestions,validate};
