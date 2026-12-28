import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { measurements } from '../src/board/experiments';
import { publish } from '../bin/publish';
const { runReader } = require('../src/board/browser');

test('measurement snapshots merge by step without inferring data from command text', () => {
  const a = 'DESK_METRIC: {"step":3,"loss":0.8}';
  const b = 'DESK_METRIC: {"step":3,"loss":0.7,"title":"unsafe","accuracy":0.9}';
  const data = measurements([a, a, b, 'DESK_METRIC: {bad', 'DESK_METRIC: {"step":1,"loss":0.9}']);
  assert.deepEqual(JSON.parse(data.body), [
    { step: 1, loss: 0.9 },
    { step: 3, loss: 0.7, accuracy: 0.9 },
  ]);
  assert.equal(measurements(['echo ' + a, 'DESK_METRIC: {"step":-1,"a":2}']), undefined);
  assert.notEqual(data.meta.revision, measurements([a]).meta.revision);
  const many = measurements(
    Array.from({ length: 520 }, (_, step) => 'DESK_METRIC: ' + JSON.stringify({ step, x: 1 }))
  );
  assert.equal(many.clipped, true);
  assert.equal(JSON.parse(many.body).length, 512);
});

test('long command tails and metric values survive a clipped preview', async t => {
  const root = await fs.mkdtemp(path.join(__dirname, 'tmp-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const dir = path.join(root, 'demo');
  await fs.mkdir(dir);
  await fs.writeFile(
    path.join(dir, 'status.json'),
    JSON.stringify({
      runId: 'demo',
      mode: 'single',
      sessionId: 's',
      pid: process.pid,
      state: 'running',
    })
  );
  const base = {
    subagentRunId: 'demo',
    subagentStepIndex: 0,
    subagentSource: 'child',
    toolCallId: 'x',
    toolName: 'bash',
  };
  const content = [
    'Start',
    'progress\n'.repeat(5000),
    ...Array.from(
      { length: 20 },
      (_, step) => '  DESK_METRIC: ' + JSON.stringify({ step, loss: step / 100 })
    ),
    'DESK_METRIC: {"step":19,"loss":0.2,"token":5}',
    'DESK_METRIC: {bad',
    'progress\n'.repeat(6000),
    'Traceback: final failure',
  ].join('\n');
  const events = [
    { ...base, type: 'tool_execution_start', args: { command: 'probe' } },
    { ...base, type: 'tool_execution_end', isError: true, result: { content } },
  ];
  await fs.writeFile(path.join(dir, 'events.jsonl'), events.map(e => JSON.stringify(e)).join('\n') + '\n');
  const reader = runReader('s', null, root);
  const [node] = await reader.read();
  const command = node.artifacts.find(a => a.type === 'Command');
  const log = await reader.artifact(command.key);
  assert.match(log.text, /Start[\s\S]*middle omitted[\s\S]*Traceback: final failure$/);
  assert.ok(log.clipped);
  const item = node.artifacts.find(a => a.type === 'Metrics');
  assert.equal(item.ignored, 1);
  assert.equal(item.omitted, 1);
  assert.equal(item.conflicts, 1);
  const result = await reader.artifact(item.key);
  assert.ok(result.clipped);
  const rows = JSON.parse(result.text);
  assert.equal(rows.length, 20);
  assert.deepEqual(rows.at(-1), { step: 19, loss: 0.2 });
});

test('data windows keep complete CSV and JSON records, not truncation markers', async () => {
  const { decode } = require('../src/board/formats');
  const values = Array.from({ length: 1000 }, (_, i) => ({
    loss: i,
    detail: 'x'.repeat(80),
    password: 'do-not-display',
  }));
  const json = await decode('data.json', Buffer.from(JSON.stringify(values)));
  assert.equal(json.rowOffset, 488);
  assert.equal(JSON.parse(json.text).length, 512);
  assert.equal(JSON.parse(json.text).at(-1).loss, 999);
  assert.doesNotMatch(json.text, /do-not-display/);
  const source = ['loss,detail', ...values.map(r => r.loss + ',"' + r.detail + '\nline ""two"""')].join(
    '\r\n'
  );
  const csv = await decode('data.csv', Buffer.from(source));
  assert.equal(csv.rowOffset, 488);
  assert.match(csv.text, /^loss,detail\n488,/);
  assert.match(csv.text, /999,"x+\nline ""two"""$/);
  assert.doesNotMatch(csv.text, /64 Ki characters/);
  assert.ok(csv.clipped && json.clipped);
});

test('metrics and published files are scoped to a retained run, never symlinks or arbitrary paths', async t => {
  const root = await fs.mkdtemp(path.join(__dirname, 'tmp-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const dir = path.join(root, 'demo');
  await fs.mkdir(dir);
  await fs.writeFile(
    path.join(dir, 'status.json'),
    JSON.stringify({ runId: 'demo', mode: 'single', sessionId: 's', pid: process.pid, state: 'running' })
  );
  const reader = runReader('s', null, root);
  async function snapshot(step: number) {
    const base = {
      subagentRunId: 'demo',
      subagentStepIndex: 0,
      subagentSource: 'child',
      toolCallId: 'x',
      toolName: 'bash',
    };
    const events = [
      { ...base, type: 'tool_execution_start', args: { command: 'probe' } },
      {
        ...base,
        type: 'tool_execution_update',
        partialResult: {
          content: [{ type: 'text', text: 'DESK_METRIC: ' + JSON.stringify({ step, loss: 0.5 }) }],
        },
      },
    ];
    await fs.writeFile(path.join(dir, 'events.jsonl'), events.map(e => JSON.stringify(e)).join('\n') + '\n');
    reader.invalidate();
    const [node] = await reader.read();
    return node.artifacts;
  }
  const first = (await snapshot(1)).find(a => a.type === 'Metrics');
  const file = path.join(root, 'train.csv');
  await fs.writeFile(file, 'step,loss\n1,0.5');
  await assert.rejects(publish(['demo', '2', file], root));
  await publish(['demo', '0', file], root);
  await fs.symlink(file, path.join(dir, 'desk-0-secret.csv'));
  await fs.writeFile(path.join(dir, 'desk-1-other.json'), '[]');
  const next = await snapshot(2);
  assert.deepEqual(
    next.filter(a => a.type === 'Table').map(a => a.name),
    ['train.csv']
  );
  const metric = next.find(a => a.type === 'Metrics');
  assert.notEqual(first.revision, metric.revision);
  assert.equal(JSON.parse((await reader.artifact(metric.key)).text)[0].step, 2);
  const table = next.find(a => a.type === 'Table');
  assert.match((await reader.artifact(table.key)).text, /1,0.5/);
  await fs.unlink(path.join(dir, 'desk-0-train.csv'));
  await fs.symlink(file, path.join(dir, 'desk-0-train.csv'));
  await assert.rejects(async () => reader.artifact(table.key));
});
