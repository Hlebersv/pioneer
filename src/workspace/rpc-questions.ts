import {randomUUID} from 'node:crypto';
const {projectQuestions,validate}=require('../bridge/questions');

interface Step {
  method:'input'|'select';
  title:string;
  options:string[];
  multi:boolean;
  value?:string;
}
interface Form {
  item:Questionnaire;
  steps:Step[];
  dialog?:string;
  submitted?:boolean;
}

// rpiv's RPC host exposes one select/input at a time, not its TUI answer
// event. Only bind these to the exact, active ask_user_question tool call.
// Never interpret a permission dialog or guess a selection from a label.
function steps(questions):Step[] {
  return questions.map(q=>{
    const title=(q.header?'['+q.header+'] ':'')+q.question;
    const options=q.options.map((o,i)=>`${i+1}. ${o.label} — ${o.description}`);
    const previews=q.options.flatMap((o,i)=>typeof o.preview==='string' && o.preview ?
      [`--- ${i+1}. ${o.label} preview ---\n${o.preview.slice(0,600)}`]:[]);
    return q.multiSelect ?
      {method:'input',title:title+'\n\n'+options.join('\n')+'\n\n',options,multi:true} :
      {method:'select',title:title+(previews.length?'\n\n'+previews.join('\n\n'):''),options,multi:false};
  });
}

function matches(step:Step, event) {
  if(!step || step.method!==event.method || typeof event.title!=='string')return false;
  if(step.method==='input')return event.title.startsWith(step.title) &&
    (!step.multi || event.placeholder==='1,3; custom answer');
  const offered=event.options;
  return event.title===step.title && Array.isArray(offered) && offered.length===step.options.length+1 &&
    step.options.every((line,i)=>line===offered[i]) &&
    typeof offered.at(-1)==='string' && offered.at(-1).startsWith((step.options.length+1)+'. ');
}

export class RpcQuestions {
  private forms=new Map<string,Form>();
  constructor(private reply:(id:string,value:string)=>void,private update:(items:Questionnaire[])=>void){}

  start(toolCallId:string,raw) {
    if(!toolCallId || this.forms.has(toolCallId) || this.forms.size>=8)return;
    const questions=projectQuestions(raw);
    if(!questions)return;
    const item={toolCallId,nonce:randomUUID(),questions};
    this.forms.set(toolCallId,{item,steps:steps(raw)});
  }

  private publish(){
    this.update([...this.forms.values()].filter(form=>form.dialog).map(form=>form.item));
  }

  handle(event) {
    if(!event.id || !['select','input'].includes(event.method))return false;
    const waiting=[...this.forms.values()].filter(form=>!form.dialog && matches(form.steps[0],event));
    if(waiting.length!==1)return false;
    const form=waiting[0];
    form.dialog=event.id;
    if(event.method==='select')form.steps[0].options=event.options;
    if(form.submitted)this.advance(form);
    else {
      this.publish();
    }
    return true;
  }

  answer({toolCallId,nonce,answers}) {
    const form=this.forms.get(toolCallId);
    if(!form?.dialog || form.submitted || form.item.nonce!==nonce)throw new Error('Question closed or changed.');
    const input=validate(form.item.questions,answers);
    const plan:Step[]=[];
    for(const [i,step] of form.steps.entries()){
      const {optionIndexes,text}=input[i];
      if(step.multi){
        const selected=optionIndexes.map(n=>n+1).join(',');
        plan.push({...step,value:selected+(text?'; '+text:'')});
      }else if(text){
        // Resolve the localized custom-option label from the actual dialog.
        plan.push({...step,value:undefined});
        const q=form.item.questions[i];
        const list=step.options.slice(0,q.options.length).join('\n');
        plan.push({method:'input',title:(q.header?'['+q.header+'] ':'')+q.question+'\n\n'+list+'\n\n',
          multi:false,options:[],value:text});
      }else plan.push({...step,value:step.options[optionIndexes[0]]});
    }
    form.steps=plan;
    form.submitted=true;
    this.advance(form);
    this.publish();
  }

  private advance(form:Form){
    const step=form.steps.shift();
    const id=form.dialog;
    form.dialog=undefined;
    this.reply(id,step.value ?? step.options.at(-1));
    if(!form.steps.length)this.forms.delete(form.item.toolCallId);
  }
  end(id:string){if(this.forms.delete(id))this.publish();}
  clear(){if(this.forms.size){this.forms.clear();this.publish();}}
}
