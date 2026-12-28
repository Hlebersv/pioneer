'use strict';

// The existing session reviewer is the only authority. Never infer "off"
// from a missing status, and never use the permission system's auto-approve.
const statusKey = 'pi-permission-auto-review';
const eventName = 'pi-dashboard:reviewer:v1';

function parseReview(text) {
  return typeof text==='string' && /^review: (off|ready|running|unavailable|remote|error)$/.exec(text.trim())?.[1] || 'unavailable';
}

function hasReviewer(commands) {
  const cmd = commands?.find(c=>c.name==='review');
  return cmd?.source==='extension' && cmd.description==='Session reviewer: /review on | off | status';
}

function enabled(state) {
  if (state==='off') return false;
  if (state==='ready' || state==='running') return true;
}

export class SessionReviewer {
  declare pi:import('./rpc').Pi;
  declare state:string;
  declare pending:boolean;
  declare confirm?:()=>void;
  constructor(pi) {
    this.pi = pi;
    this.state = 'unavailable';
    this.pending = false;
  }

  update(text) {
    const next = parseReview(text);
    if (this.state===next) return;
    this.state = next;
    this.confirm?.();
    this.pi.onChange();
  }

  view() {
    const pi = this.pi;
    const state = hasReviewer(pi.commands) && !pi.closed ? this.state : 'unavailable';
    return {state,enabled:enabled(state),pending:this.pending};
  }

  async change(desired,valid) {
    if (typeof desired!=='boolean' || this.pending) return;
    const pi = this.pi;
    this.pending = true;
    pi.onChange();
    try {
      // Recheck the registered command immediately before dispatch. A
      // similarly named prompt template must never receive this action.
      const commands = await pi.loadCommands();
      if (!valid() || pi.closed || pi.closing || pi.yielding) return;
      if (!hasReviewer(commands) || enabled(this.state)===undefined) throw new Error('Session reviewer is unavailable.');
      if (pi.waiting || pi.interactions) throw new Error('Answer the pending Pi dialog first.');
      if (enabled(this.state)===desired) return;
      const message = desired ? '/review on' : '/review off';
      await pi.request('prompt',{message});
      if (enabled(this.state)!==desired && !pi.closed) {
        await new Promise<void>(resolve =>{
          const timer = setTimeout(resolve,3000);
          this.confirm = ()=>{
            if (enabled(this.state)===desired || pi.closed) { clearTimeout(timer); resolve(); }
          };
        });
      }
      if (!pi.closed && enabled(this.state)!==desired) throw new Error('Pi did not confirm the reviewer change. Check its status in Pi.');
    } finally {
      this.confirm = undefined;
      this.pending = false;
      pi.onChange();
    }
  }
}

module.exports = {SessionReviewer,statusKey,eventName,parseReview,hasReviewer};
