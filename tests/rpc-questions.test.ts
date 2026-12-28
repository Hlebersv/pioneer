import assert from 'node:assert/strict';
import {test} from 'node:test';
import {RpcQuestions} from '../src/workspace/rpc-questions';

const options=[{label:'A',description:'First'},{label:'B',description:'Second'}];
const question={header:'Mode',question:'Which?',options};
const select={method:'select',title:'[Mode] Which?',options:['1. A — First','2. B — Second','3. Other']};
const input={method:'input',title:select.title+'\n\n1. A — First\n2. B — Second\n\nType your answer:'};

function fixture(){
  const replies=[];
  let items=[];
  const asks=new RpcQuestions((id,value)=>replies.push({id,value}),next=>{items=next;});
  return {asks,replies,card:()=>items[0]};
}

test('one RPC form, one submission, no text routed to unrelated or repeated dialogs',()=>{
  const {asks,replies,card}=fixture();
  asks.start('q',[question,{...question,multiSelect:true},question]);
  assert.equal(asks.handle({id:'other',...select,options:['Yes','No']}),false);
  assert.equal(asks.handle({id:'a',...select}),true);
  const item=card();
  assert.equal(item.questions.length,3);
  const answers=[{questionIndex:0,optionIndexes:[1]},{questionIndex:1,optionIndexes:[0,1],text:'Extra'},
    {questionIndex:2,text:'1'}];
  assert.throws(()=>asks.answer({...item,nonce:'stale',answers}),/changed/);
  assert.throws(()=>asks.answer({...item,answers:[]}),/every question/);
  asks.answer({...item,answers});
  assert.equal(card(),undefined);
  assert.throws(()=>asks.answer({...item,answers}));
  assert.equal(asks.handle({id:'irrelevant',...input}),false);
  assert.equal(asks.handle({id:'b',...input,placeholder:'1,3; custom answer'}),true);
  assert.equal(asks.handle({id:'c',...select}),true);
  assert.equal(asks.handle({id:'unrelated',method:'confirm',title:input.title}),false);
  assert.equal(asks.handle({id:'d',...input}),true);
  assert.equal(asks.handle({id:'again',...input}),false);
  assert.deepEqual(replies,[{id:'a',value:'2. B — Second'},{id:'b',value:'1,2; Extra'},
    {id:'c',value:'3. Other'},{id:'d',value:'1'}]);
});

test('RPC leaves ambiguous prompts alone and drops ended tool calls',()=>{
  const {asks,replies,card}=fixture();
  asks.start('a',[question]);asks.start('b',[question]);
  assert.equal(asks.handle({id:'first',...select}),false);
  asks.end('a');
  assert.equal(asks.handle({id:'second',...select}),true);
  const item=card();
  asks.clear();
  assert.equal(card(),undefined);
  assert.throws(()=>asks.answer({...item,answers:[{questionIndex:0,text:'ignored'}]}));
  assert.deepEqual(replies,[]);
});
