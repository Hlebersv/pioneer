// Shared browser and editor controls. Rebuild dist/web.js after changes.
interface SessionInfo {
  id: string;
  title: string;
  managed: boolean;
  bridge: boolean;
}

interface PromptCard {
  card: HTMLDetailsElement;
  collapse?(): void;
  finish(error?: string): void;
}

interface PromptServices {
  node<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, value?: string): HTMLElementTagNameMap[K];
  button(label: string, title: string, handler: () => void, className: string): HTMLButtonElement;
  send<K extends keyof InteractionMessages>(type: K, message: InteractionMessages[K] & {id: string}): void | Promise<void>;
}

function createPrompts({node, button, send}: PromptServices, root: Document | ShadowRoot = document) {
  const panel = root.getElementById('questions')!;
  const cards = new Map<string, PromptCard>();
  let currentId: string | undefined;

  function questionField(q: AskQuestion, index: number, nonce: string) {
    const field = node('fieldset','answer-field');
    field.append(node('legend','',q.header),node('p','question-text',q.question));
    if (q.multiSelect) field.append(node('div','meta','Select all that apply'));
    const other = node('textarea','answer-text');
    other.placeholder = 'Or type your answer';
    other.maxLength = 8000;
    other.rows = 2;
    other.setAttribute('aria-label',`Custom answer: ${q.header}`);
    const inputs = q.options.map(opt=>{
      const row = node('label','answer-option');
      const control = node('input');
      control.type = q.multiSelect ? 'checkbox' : 'radio';
      control.name = `${nonce}-${index}`;
      control.onchange = ()=>{ if (!q.multiSelect) other.value = ''; };
      const body = node('span');
      body.append(node('strong','',opt.label),node('span','meta',opt.description));
      if (opt.hasPreview) body.append(node('span','meta','Preview available in terminal'));
      row.append(control,body);
      field.append(row);
      return control;
    });
    other.oninput = ()=>{
      if (!q.multiSelect && other.value.trim()) for (const control of inputs) control.checked=false;
    };
    field.append(other);
    return {field,read(){
      const optionIndexes = inputs.flatMap((control,i)=>control.checked ? [i] : []);
      const text = other.value.trim();
      if (!optionIndexes.length && !text) return;
      return {questionIndex:index,optionIndexes,...(text ? {text} : {})};
    }};
  }

  function expandable(session: SessionInfo, nonce: string, title: string, kind: 'question' | 'permission') {
    const card = node('details',kind==='question'?'question-card':'question-card permission-request');
    card.open = true;
    const origin = node('div','question-origin',`${session.bridge?'Terminal Pi':'Pi'} / ${session.title}`);
    const content = node('div','answer-content');
    // Move the existing fields and buttons so drafts and decisions survive
    // opening, Escape, failed submissions and subsequent stream updates.
    const dialog = node('dialog','answer-dialog');
    const heading = node('div','answer-heading');
    dialog.setAttribute('aria-label',title);
    const collapse = () => {
      if (dialog.open) dialog.close();
      if (content.parentElement===dialog) card.append(content);
      dialog.remove();
    };
    const close = button('Back','Return to the inline card',collapse,'secondary');
    heading.append(node('strong','',title),close);
    dialog.append(heading);
    dialog.oncancel = event => {event.preventDefault();collapse();};
    const expand = button('Expand','Show full request',()=>{
      if(dialog.open || currentId!==session.id || !cards.has(nonce)) return;
      panel.append(dialog);
      dialog.append(content);
      dialog.showModal();
      dialog.scrollTop=0;
    },`secondary expand-${kind}`);
    origin.append(expand);
    card.append(node('summary','',title),origin,content);
    return {card,content,collapse};
  }

  function build(session: SessionInfo, item: Questionnaire): PromptCard {
    const title = `Needs your answer · ${item.questions[0].header}`;
    const {card,content,collapse} = expandable(session,item.nonce,title,'question');
    const fields = item.questions.map((q,i)=>questionField(q,i,item.nonce));
    for (const {field} of fields) content.append(field);
    const feedback = node('span','meta');
    feedback.setAttribute('role','status');
    const submit = button('Send answers','Send answers to Pi',()=>{
      if (submit.disabled || currentId!==session.id || !cards.has(item.nonce)) return;
      const answers=fields.map(f=>f.read());
      const missing=answers.findIndex(a=>!a);
      if (missing!==-1) {
        feedback.textContent = 'Answer every question first.';
        fields[missing].field.querySelector('input')?.focus();
        return;
      }
      submit.disabled=true;
      for (const {field} of fields) field.disabled=true;
      feedback.textContent = 'Sending…';
      send('answer',{id:session.id,toolCallId:item.toolCallId,nonce:item.nonce,answers:answers.filter(a=>a!==undefined)});
    },'send-answer');
    const bar = node('div','answer-bar');
    bar.append(feedback,submit);
    content.append(bar);
    return {card,collapse,finish(error){
      feedback.textContent=error || 'Answered';
      if (error) {
        submit.disabled=false;
        for (const {field} of fields) field.disabled=false;
      }
    }};
  }

  function reviewTitle(item: Review) {
    const surface=item.surface && item.surface!==item.tool ? ` · ${item.surface}` : '';
    return `Permission · ${item.agent} / ${item.tool}${surface}`;
  }

  function decision(session: SessionInfo, item: Review): PromptCard {
    const {card,content,collapse}=expandable(session,item.nonce,reviewTitle(item),'permission');
    if(item.ruleFloor==='fail-closed') {
      content.append(node('strong','review-warning','Pi could not validate the permission policy. Review this request manually.'));
    }
    content.append(node('pre','tool-output review-body',item.body));
    const feedback=node('span','meta','No permanent rule will be saved.');
    const bar=node('div','answer-bar');
    const actions: HTMLButtonElement[]=[];
    for (const [label,verdict] of [['In terminal','defer'],['Deny','deny'],['Allow once','allow']] as const) {
      if(verdict==='defer' && !session.bridge)continue;
      const control=button(label,label,()=>{
        if(control.disabled || session.id!==currentId || !cards.has(item.nonce)) return;
        for (const action of actions) action.disabled=true;
        feedback.textContent='Sending decision…';
        send('reviewDecision',{id:session.id,requestId:item.requestId,nonce:item.nonce,verdict});
      },`review-${verdict}`);
      actions.push(control);
      bar.append(control);
    }
    content.append(bar,feedback);
    return {card,collapse,finish(error){
      feedback.textContent=error || 'Decision submitted';
      if(error) for(const action of actions) action.disabled=false;
    }};
  }

  function update(session: SessionInfo | undefined, items: Questionnaire[], permission?: Review) {
    if (currentId !== session?.id) {
      for (const entry of cards.values()) entry.collapse?.();
      cards.clear();
      currentId=session?.id;
      panel.replaceChildren();
    }
    const active: (Questionnaire | Review)[] = [];
    if(session?.managed) {
      if(permission) active.push(permission);
      active.push(...items);
    }
    for (const [nonce,entry] of cards) {
      if (!active.some(item=>item.nonce===nonce)) {
        entry.collapse?.();
        entry.card.remove();
        cards.delete(nonce);
      }
    }
    if(session) for (const item of active) {
      if (cards.has(item.nonce)) continue;
      const isReview='requestId' in item;
      const entry = isReview ? decision(session,item) : build(session,item);
      cards.set(item.nonce,entry);
      if(isReview) {
        for(const other of cards.values()) other.collapse?.();
        panel.prepend(entry.card);
        panel.scrollTop=0;
      } else panel.append(entry.card);
    }
    if(permission) {
      const summary=cards.get(permission.nonce)?.card.querySelector('summary');
      if(summary) {
        const queued=permission.waiting ? ` · +${permission.waiting} queued` : '';
        summary.textContent=reviewTitle(permission)+queued;
      }
    }
    panel.hidden = !cards.size;
  }
  function result(data: {id: string; nonce: string; error?: string}) {
    if (data.id===currentId) cards.get(data.nonce)?.finish(data.error);
  }
  return {update,result};
}
Object.assign(window, {piQuestions:createPrompts});
