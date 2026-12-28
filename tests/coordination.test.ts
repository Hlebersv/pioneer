'use strict';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Coordination } from '../src/workspace/coordination';

// Synthetic run receipts only. This suite never loads Pi or a model.
async function fixture(t: import('node:test').TestContext) {
  const root = await fs.mkdtemp(path.join(__dirname, 'tmp-'));
  const previous = process.env.TMPDIR;
  process.env.TMPDIR = root;
  t.after(async () => {
    if (previous === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = previous;
    await fs.rm(root, { recursive: true, force: true });
  });
  const folder = path.join(root, 'teams');
  const calls: { method: string; params: Record<string, string> }[] = [];
  let approved = false,
    valid = true,
    counter = 0;
  const pi = {
    id: 'session',
    cwd: root,
    request: async () => ({ models: ['a', 'b'].map(id => ({ id, provider: 'demo' })) }),
    fleet: {
      request: async (id: string, method: string, params: Record<string, string>) => {
        assert.equal(id, 'session');
        if (method === 'ping') return { sessionId: id, methods: ['spawn'] };
        calls.push({ method, params });
        if (method === 'steer') return { delivery: 'queued' };
        return { runId: `r${++counter}` };
      },
    },
  };
  const ctx = {
    id: 'session',
    pi: pi as unknown as SessionClient,
    valid: () => valid,
    ui: {
      showWarningMessage: async (
        _title: string,
        options: { modal: boolean; detail: string },
        label: string
      ) => {
        assert.ok(options.modal);
        assert.match(options.detail, /demo\//);
        return approved ? label : undefined;
      },
    },
  };
  let board = new Coordination(folder);
  const send = (action: string, data: Record<string, unknown> = {}) => board.handle(ctx, { action, ...data });
  async function run(id: string, state: string, body: string) {
    const dir = path.join(root, `pi-subagents-uid-${process.getuid()}`, 'async-subagent-runs', id);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(
      path.join(dir, 'status.json'),
      JSON.stringify({
        sessionId: 'session',
        runId: id,
        mode: 'single',
        state,
        agent: 'worker',
        model: 'demo/a',
        pid: process.pid,
        startedAt: 1,
        finalOutput: body,
      })
    );
    const event = {
      type: 'message_end',
      subagentRunId: id,
      subagentSource: 'child',
      subagentStepIndex: 0,
      message: { role: 'assistant', timestamp: 10, content: [{ type: 'text', text: body }] },
    };
    await fs.writeFile(path.join(dir, 'events.jsonl'), `${JSON.stringify(event)}\n`);
    board = new Coordination(folder);
  }
  await send('settings', { goal: 'Check the offline fixture', limit: 1 });
  const queue = (title: string, extra: Record<string, unknown> = {}) =>
    send('queue', { title, role: 'reviewer', model: 'demo/a', ...extra });
  return {
    send,
    queue,
    calls,
    run,
    ctx,
    folder,
    pi,
    approve() {
      approved = true;
    },
    leave() {
      valid = false;
    },
  };
}

test('research instructions are scoped, validated and previewed before a confirmed launch', async t => {
  const f = await fixture(t);
  await assert.rejects(f.queue('bad', { mode: 'research', topic: '../../escape' }), /valid research/);
  const job = (await f.queue('plan', { kind: 'director', mode: 'research', topic: 'experiment-runs' })).team
    .jobs[0];
  assert.equal(job.topic, 'experiment-runs');
  await f.send('launch', { job: job.id });
  assert.equal(f.calls.length, 0);
  f.approve();
  await f.send('launch', { job: job.id });
  assert.match(f.calls[0].params.task, /# Swarm Director/);
  assert.match(f.calls[0].params.task, /# Experiment runs/);
  assert.doesNotMatch(f.calls[0].params.task, /orx|# Research swarm/);
});

test('Team resolves Auto once and preserves a manual choice on review', async t => {
  const f=await fixture(t);
  await f.send('settings',{goal:'Audit CUDA',limit:1});
  const first=(await f.queue('Check the baseline',{mode:'research',topic:'auto'})).team.jobs[0];
  assert.equal(first.topic,'compute');
  await f.send('settings',{goal:'Prepare plots',limit:1});
  await f.send('post',{text:'Use Git and reports instead.'});
  f.approve();
  await f.send('launch',{job:first.id});
  assert.match(f.calls[0].params.task,/# Compute/);
  assert.doesNotMatch(f.calls[0].params.task,/# Figures|# Git|# Reports/);
  await f.run('r1','completed','Result A');
  const review=(await f.queue('',{kind:'review',mode:'research',topic:'lit-review',needs:[first.id],model:'demo/b'})).team.jobs.at(-1);
  assert.equal(review.topic,'lit-review');
  await f.send('launch',{job:review.id});
  assert.match(f.calls[1].params.task,/# Literature review/);
});

test('paused and blocked tasks never spawn; cancellation, duplicate clicks and capacity are enforced', async t => {
  const f = await fixture(t);
  const first = (await f.queue('A')).team.jobs[0];
  const second = (await f.queue('B', { needs: [first.id] })).team.jobs[1];
  const third = (await f.queue('C')).team.jobs[2];
  assert.equal(second.status, 'blocked');
  await assert.rejects(f.send('launch', { job: second.id }));
  await f.send('launch', { job: first.id });
  assert.equal(f.calls.length, 0);
  await f.send('pause', { paused: true });
  f.approve();
  await assert.rejects(f.send('launch', { job: first.id }));
  await f.send('pause', { paused: false });
  await f.send('launch', { job: first.id });
  await assert.rejects(f.send('launch', { job: first.id }));
  await assert.rejects(f.send('launch', { job: third.id }));
  assert.equal(f.calls.length, 1);
  await f.run('r1', 'completed', 'Result A');
  const state = (await f.send('state')).team;
  assert.equal(state.jobs[1].status, 'ready');
  assert.equal(state.available, 1);
  assert.deepEqual(state.unreviewed, [first.id]);
  assert.equal(f.calls.length, 1);
  await assert.rejects(f.queue('', { kind: 'review', needs: [first.id] }), /different/);
  await assert.rejects(f.queue('', {kind:'review',needs:[first.id],model:'demo/a '}),/different/);
  const review = (await f.queue('', { kind: 'review', needs: [first.id], model: 'demo/b' })).team.jobs.at(-1);
  assert.equal(f.calls.length, 1);
  await f.send('launch', { job: review.id });
  assert.match(f.calls[1].params.task, /Independently verify/);
  assert.match(f.calls[1].params.task, /Result A/);
  assert.equal(f.calls[1].params.context, 'fresh');
});

test('the board persists, deduplicates captured questions, and only relays after confirmation', async t => {
  const f = await fixture(t);
  await f.run('r1', 'running', 'DESK_QUESTION: Which tests?');
  let state = (await f.send('state')).team;
  assert.equal(state.questions, 1);
  assert.equal((await f.send('state')).team.posts.length, 1);
  const parent = state.posts[0].id;
  state = (await f.send('post', { parent, text: 'Unit tests' })).team;
  assert.equal(state.questions, 0);
  const relay = { post: state.posts[1].id, runKey: 'async:r1:0' };
  await f.send('relay', relay);
  assert.equal(f.calls.length, 0);
  f.approve();
  await f.send('relay', relay);
  assert.equal(f.calls[0].method, 'steer');
  assert.match(f.calls[0].params.message, /Unit tests/);
  await f.run('r2', 'completed', `DESK_REPLY[${parent}]: Done`);
  const next = (await f.send('state')).team;
  assert.equal(next.posts.at(-1).parent, parent);
  assert.equal(next.posts.at(-1).run, 'r2');
  const other = await new Coordination(f.folder).handle({ ...f.ctx, id: 'other' }, { action: 'state' });
  assert.equal(other.team.posts.length, 0);
});

test('another client cannot reconcile or reuse a slot during dispatch', async t => {
  const f = await fixture(t);
  const job = (await f.queue('Build')).team.jobs[0];
  const second = new Coordination(f.folder);
  const original = f.pi.fleet.request;
  f.pi.fleet.request = async (id, method, params) => {
    if (method === 'spawn') {
      const { team } = await second.handle(f.ctx, { action: 'state' });
      assert.equal(team.jobs[0].status, 'launching');
      assert.equal(team.available, 0);
      await assert.rejects(second.handle(f.ctx, { action: 'reconcile', job: job.id }), /Refresh/);
    }
    return original(id, method, params);
  };
  f.approve();
  const result = await f.send('launch', { job: job.id });
  assert.equal(result.team.jobs[0].run, 'r1');
  assert.equal(f.calls.length, 1);
});

test('missing launch acknowledgement holds capacity and never retries', async t => {
  const f = await fixture(t);
  const job = (await f.queue('Check')).team.jobs[0];
  const original = f.pi.fleet.request;
  f.pi.fleet.request = async (id, method, params) => {
    if (method === 'spawn') throw new Error('Transport lost');
    return original(id, method, params);
  };
  f.approve();
  await assert.rejects(f.send('launch', { job: job.id }), /Transport lost/);
  const { team } = await f.send('state');
  assert.equal(team.jobs[0].status, 'unconfirmed');
  assert.equal(team.available, 0);
  await assert.rejects(f.send('launch', { job: job.id }), /capacity/);
});

test('changing the goal or pausing during confirmation invalidates a Team launch', async t => {
  const f=await fixture(t);
  const job=(await f.queue('Check the input')).team.jobs[0];
  for (const change of [()=>f.send('settings',{goal:'Changed briefing',limit:1}),()=>f.send('pause',{paused:true})]){
    f.ctx.ui.showWarningMessage=async()=>{
      await change();
      return 'Launch';
    };
    await assert.rejects(f.send('launch',{job:job.id}),/changed/);
    assert.equal(f.calls.length,0);
  }
});

test('overlapping Fleet launches confirm once and dispatch exactly the previewed prompt', async t=>{
  const {handleFleet}=require('../src/workspace/fleet');
  const f=await fixture(t);
  let announce:(value:string)=>void;
  const entered=new Promise<string>(resolve=>{announce=resolve;});
  let approve:(value:string)=>void;
  const decision=new Promise<string>(resolve=>{approve=resolve;});
  const ctx={...f.ctx,pi:f.pi,m:{action:'launch',brief:'Review',mode:'research',topic:'figures',
    lanes:[{agent:'reviewer',model:'demo/a',focus:'Check axes'}]},
    ui:{showWarningMessage:(_title,opts)=>{announce(opts.detail);return decision;}}};
  const first=handleFleet(ctx);
  const detail=await entered;
  await assert.rejects(handleFleet(ctx),/already pending/);
  assert.equal(f.calls.length,0);
  approve('Launch');
  await first;
  assert.equal(f.calls.length,1);
  assert.equal(detail.split('1. reviewer · demo/a\n')[1],f.calls[0].params.task);
});

test('Director is queued, never automatically dispatched, and a session change voids approval', async t => {
  const f = await fixture(t);
  const director = (await f.queue('', { kind: 'director', role: 'oracle' })).team.jobs[0];
  assert.equal(f.calls.length, 0);
  f.ctx.ui.showWarningMessage = async () => {
    f.leave();
    return 'Launch';
  };
  await assert.rejects(f.send('launch', { job: director.id }), /Session changed/);
  assert.equal(f.calls.length, 0);
});
