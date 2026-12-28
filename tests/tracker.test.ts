import { test, TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ArtifactTracker } from '../src/board/artifact-tracker';
import { BoardTracker, discover, EVIDENCE } from '../src/board/discovery';
import { Item } from '../src/board/run-tracker';
const { boardLibrary } = require('../src/board/data');
const { graphControl } = require('../src/board/control');

async function workspace(t: TestContext) {
  const root = await fs.mkdtemp(path.join(__dirname, 'tmp-'));
  let time = Date.now();
  const clock = () => time;
  const tracker = new BoardTracker(clock);
  t.after(async () => {
    tracker.close();
    await fs.rm(root, { recursive: true, force: true });
  });
  const dir = path.join(root, 'results', 'varied', 'trial-42');
  await fs.mkdir(dir, { recursive: true });
  const started = time - 2000;
  const command: Item = {
    type: 'Command',
    key: 'call',
    name: 'python train.py',
    status: 'running',
    [EVIDENCE]: { tool: 'bash', command: 'python train.py', status: 'running', at: started, body: '' },
  };
  const node = {
    key: 'agent-a',
    title: 'A',
    agentId: 'childA',
    artifacts: [command],
    started,
    status: 'running',
  };
  const state = { id: 'parent', connected: true, nodes: [node] };
  const scan = () => discover(state, root, tracker);
  return {
    state,
    scan,
    started,
    root,
    clock,
    dir,
    tracker,
    advance(ms = 6000) {
      time += ms;
    },
  };
}

test('scientific labels are discovered without listing private or unrelated files', async t => {
  const w = await workspace(t);
  const dir = path.join(w.root, 'results', 'config-a');
  await fs.mkdir(dir);
  const examples = ['loss.png', 'per_token_f1.csv', 'session_summary.json'];
  const hidden = [
    'credentials.json',
    'session.json',
    'api_token.csv',
    'settings.json',
    '.env.json',
    'id_rsa.json',
  ];
  for (const name of [...examples, ...hidden]) await fs.writeFile(path.join(dir, name), 'fixture');
  await w.scan();
  w.advance();
  const result = await w.scan();
  assert.equal(result.state.filteredOutputs, hidden.length);
  assert.deepEqual(
    result.state.nodes[0].artifacts
      .filter(a => a.type !== 'Command')
      .map(a => path.basename(a.name))
      .sort(),
    examples.sort()
  );
  for (const name of hidden) assert.ok(!JSON.stringify(result.state).includes(name));
});

test('dynamic nested files settle, reappear on replace, expire on delete and never follow links', async t => {
  const w = await workspace(t);
  const out = path.join(w.dir, 'metrics-32.csv');
  const stale = path.join(w.dir, 'old.png');
  await fs.writeFile(stale, 'old');
  await fs.utimes(stale, 1, 1);
  await fs.writeFile(path.join(w.dir, 'credentials.json'), 'private');
  await fs.writeFile(path.join(w.root, 'package.json'), '{}');
  await fs.symlink(stale, path.join(w.dir, 'escape.csv'));
  await fs.writeFile(out, 'step,score');
  const first = await w.scan();
  assert.equal(first.previews.size, 0);
  await fs.appendFile(out, '\n1,0.8');
  w.advance();
  assert.equal((await w.scan()).previews.size, 0);
  w.advance(500);
  const ready = await w.scan();
  const [file] = ready.state.nodes[0].artifacts.filter(a => a.type === 'Table');
  assert.equal(file.name, 'results/varied/trial-42/metrics-32.csv');
  assert.equal(ready.previews.size, 1);
  const preview = ready.previews.get(file.key);
  assert.deepEqual(await preview(), { text: 'step,score\n1,0.8', clipped: false });
  assert.doesNotMatch(
    JSON.stringify(ready.state),
    /step,score|1,0\.8|private|escape\.csv|old\.png|package\.json/
  );
  const fresh = path.join(w.dir, 'temp');
  await fs.writeFile(fresh, 'new');
  await fs.rename(fresh, out);
  await assert.rejects(preview());
  w.advance();
  await w.scan();
  w.advance(500);
  const replaced = await w.scan();
  assert.equal(replaced.previews.has(file.key), false);
  assert.equal(replaced.previews.size, 1);
  await fs.unlink(out);
  w.advance();
  assert.equal((await w.scan()).previews.size, 0);
});

test('overlapping writers produce one unassigned artifact; literal evidence wins', async t => {
  const w = await workspace(t);
  const first = w.state.nodes[0];
  const second = { ...first, key: 'agent-b', agentId: 'childB', title: 'B' };
  w.state.nodes.push(second);
  const name = 'loss_19.png';
  await fs.writeFile(path.join(w.root, name), 'bytes');
  await w.scan();
  w.advance();
  const result = await w.scan();
  assert.deepEqual(
    result.state.contributions.map(g => g.key),
    ['shared-outputs']
  );
  assert.equal(result.state.contributions[0].artifacts[0].name, name);
  assert.equal(result.previews.size, 1);
  second.artifacts = [
    {
      ...first.artifacts[0],
      key: 'other',
      status: 'completed',
      [EVIDENCE]: {
        tool: 'bash',
        command: "plt.savefig('loss_19.png')",
        body: '',
        at: w.started,
        ended: Date.now() + 10,
        status: 'completed',
      },
    },
  ];
  const assigned = await w.scan();
  assert.equal(assigned.state.contributions.length, 0);
  assert.equal(
    assigned.state.nodes[1].artifacts.some(a => a.name === name),
    true
  );
  assert.equal(assigned.previews.size, 1);
});

test('a later dynamic overwrite survives a historical write snapshot', async t => {
  const w = await workspace(t);
  const name = 'results/metrics.csv';
  await fs.writeFile(path.join(w.root, name), 'loss\n0.25');
  const snapshot = { key: 'old', name, type: 'Write snapshot' };
  const a = w.state.nodes[0];
  w.state.nodes.push({ ...a, key: 'agent-b', agentId: 'childB', title: 'B', artifacts: [...a.artifacts] });
  a.artifacts = [snapshot];
  await w.scan();
  w.advance();
  const result = await w.scan();
  assert.equal(result.state.nodes[0].artifacts[0].key, 'old');
  const file = result.state.nodes[1].artifacts.find(item => item.name === name);
  assert.ok(file);
  assert.deepEqual(await result.previews.get(file.key)(), { text: 'loss\n0.25', clipped: false });
  assert.equal(result.previews.size, 1);
});

test('a matching launch receipt keeps the live command on the background agent', async t => {
  const w = await workspace(t);
  const dir = path.join(w.root, '.pi', 'tasks', 'parent-456');
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(
    path.join(dir, 'job.json'),
    JSON.stringify({
      id: 'job',
      name: 'Reviewer',
      startTime: w.started,
      isAgent: true,
      pid: process.pid,
      status: 'running',
    })
  );
  await fs.writeFile(path.join(dir, 'job.output'), 'Live progress');
  const agent = { key: 'bg:job', title: 'Reviewer', artifacts: [] };
  const main = { key: 'main-tools', title: 'Main', artifacts: [] as Item[] };
  const scan = () => discover({ id: 'parent', nodes: [agent], contributions: [main] }, w.root, w.tracker);
  const before = await scan();
  main.artifacts.push({
    key: 'receipt',
    type: 'Command',
    name: 'bg_delegate',
    [EVIDENCE]: {
      tool: 'bg_delegate',
      taskId: 'job',
      at: w.started,
      command: 'test',
      body: '',
      status: 'submitted',
    },
  });
  const after = await scan();
  assert.equal(after.state.contributions[0].artifacts.length, 0);
  assert.equal(after.state.nodes[0].artifacts.length, 1);
  const key = after.state.nodes[0].artifacts[0].key;
  assert.equal(before.state.nodes[0].artifacts[0].key, key);
  const preview = (await after.previews.get(key)()) as { text: string };
  assert.match(preview.text, /Live progress/);
});

test('scan fallback discovers late directories, closes without retaining resources', async t => {
  const w = await workspace(t);
  const tracker = new ArtifactTracker(w.root, w.clock);
  t.after(() => tracker.close());
  await tracker.files();
  const nested = path.join(w.root, 'plots', 'run1');
  await fs.mkdir(nested, { recursive: true });
  await fs.writeFile(path.join(nested, 'score.svg'), '<svg/>');
  w.advance();
  await tracker.files();
  w.advance();
  assert.deepEqual(
    (await tracker.files()).map(f => f.name),
    ['plots/run1/score.svg']
  );
  tracker.close();
  tracker.close();
  assert.deepEqual(await tracker.files(), []);
});

test('bg_run becomes a single live row; safe log tails update, terminal evidence replaces running status', async t => {
  const w = await workspace(t);
  const folder = path.join(w.root, '.pi', 'tasks', 'parent-123');
  await fs.mkdir(folder, { recursive: true });
  const file = path.join(folder, 'job1.json'),
    log = path.join(folder, 'job1.output');
  const job = {
    id: 'job1',
    name: 'Validation',
    pid: process.pid,
    startTime: w.started,
    status: 'running',
    command: 'python validate.py',
    outputPath: 'not-trusted',
  };
  await fs.writeFile(file, JSON.stringify(job));
  await fs.writeFile(log, 'hello token=masked');
  const other = path.join(w.root, '.pi', 'tasks', 'other-123');
  await fs.mkdir(other);
  await fs.writeFile(path.join(other, 'alien.json'), JSON.stringify({ ...job, id: 'alien' }));
  const lib = boardLibrary();
  const messages = [
    {
      role: 'assistant',
      timestamp: w.started,
      content: [{ type: 'toolCall', id: 'bg', name: 'bg_run', arguments: { command: 'python validate.py' } }],
    },
    {
      role: 'toolResult',
      toolCallId: 'bg',
      timestamp: w.started + 1,
      isError: false,
      content: 'Started background task Validation (job1)\nStatus: running',
    },
  ];
  const control = graphControl({
    snapshot: () => ({
      id: 'parent',
      connected: true,
      main: { key: 'main' },
      nodes: [],
      contributions: lib.project(messages),
    }),
    valid: () => true,
    workspace: () => w.root,
    artifact: key => lib.read(key, () => null),
  });
  t.after(() => control.close());
  const row = async () => {
    const s = await control({ action: 'state' });
    assert.doesNotMatch(JSON.stringify(s), /masked|alien|not-trusted/);
    const calls = s.contributions.flatMap(g => g.artifacts.filter(a => a.type === 'Command'));
    assert.equal(calls.length, 1);
    return calls[0];
  };
  const initial = await row();
  assert.equal(initial.taskId, 'job1');
  assert.equal(initial.pid, process.pid);
  assert.equal(initial.status, 'running');
  const get = () => control({ action: 'artifact', key: 'main-tools', file: initial.key });
  assert.match((await get()).text, /hello token=\[redacted\]/);
  await fs.appendFile(log, `${'x'.repeat(37000)}done`);
  assert.notEqual((await row()).revision, initial.revision);
  const tail = await get();
  assert.equal(tail.clipped, true);
  assert.match(tail.text, /done$/);
  await fs.writeFile(file, JSON.stringify({ ...job, status: 'failed', exitCode: 3, endTime: Date.now() }));
  const final = await row();
  assert.equal(final.key, initial.key);
  assert.equal(final.status, 'failed');
  assert.equal(final.exitCode, 3);
  await fs.unlink(log);
  await fs.symlink(file, log);
  assert.doesNotMatch((await get()).text, /not-trusted|outputPath/);
});

test('equal parent and child task IDs keep their own receipts and log previews', async t => {
  const w = await workspace(t);
  const call = (key: string): Item => ({
    key,
    type: 'Command',
    name: 'launch',
    tool: 'bg_run',
    [EVIDENCE]: {
      tool: 'bg_run',
      command: 'task',
      at: w.started,
      taskId: 'same',
      status: 'submitted',
      body: '',
    },
  });
  w.state.nodes[0].artifacts = [call('child-call')];
  const parent = { key: 'main-tools', title: 'Main', artifacts: [call('parent-call')] };
  for (const session of ['parent', 'childA']) {
    const dir = path.join(w.root, '.pi', 'tasks', `${session}-123`);
    await fs.mkdir(dir, { recursive: true });
    const task = { name: 'task', id: 'same', startTime: w.started, status: 'completed', endTime: Date.now() };
    await fs.writeFile(path.join(dir, 'same.json'), JSON.stringify(task));
    await fs.writeFile(path.join(dir, 'same.output'), `${session} --access-token hidden`);
  }
  const { previews, state } = await discover({ ...w.state, contributions: [parent] }, w.root, w.tracker);
  assert.equal(state.nodes[0].artifacts.length, 1);
  assert.equal(state.contributions[0].artifacts.length, 1);
  for (const [key, session] of [
    ['parent-call', 'parent'],
    ['child-call', 'childA'],
  ]) {
    const preview = (await previews.get(key)()) as { text: string };
    assert.ok(preview.text.includes(session));
    assert.doesNotMatch(preview.text, /hidden/);
  }
});

test('child jobs are indexed by session; detached views never open project files', async t => {
  const w = await workspace(t);
  const folder = path.join(w.root, '.pi', 'tasks', 'childA-321');
  await fs.mkdir(folder, { recursive: true });
  await fs.writeFile(
    path.join(folder, 'x.json'),
    JSON.stringify({
      name: 'Child job',
      id: 'x',
      startTime: w.started,
      status: 'completed',
      endTime: Date.now(),
      exitCode: 0,
    })
  );
  const snap = await w.scan();
  assert.ok(snap.state.nodes[0].artifacts.find(a => a.taskId === 'x'));
  const detached = await discover(w.state, undefined, w.tracker);
  assert.equal(detached.previews.size, 0);
});

test('live snapshots refresh a running main command instead of duplicating an unconfirmed receipt', () => {
  const lib = boardLibrary();
  const main = [
    {
      role: 'assistant',
      timestamp: 1,
      content: [{ type: 'toolCall', id: 'running', name: 'bash', arguments: { command: 'probe' } }],
    },
  ];
  const live = (text: string) =>
    lib.project(main, [
      {
        role: 'tool',
        callId: 'running',
        started: 2,
        running: true,
        text: 'bash',
        args: { command: 'probe' },
        partial: { content: [{ type: 'text', text }] },
      },
    ])[0].artifacts;
  const first = live('abc');
  const next = live('xyz');
  assert.equal(next.length, 1);
  assert.equal(first[0].key, next[0].key);
  assert.notEqual(first[0].revision, next[0].revision);
  assert.match(lib.read(first[0].key).text, /xyz/);
});
