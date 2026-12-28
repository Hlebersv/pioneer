import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { plotly, printedTable, workbook, decode } from '../src/board/formats';
import { discover, EVIDENCE } from '../src/board/discovery';
const { graphControl } = require('../src/board/control');
const { boardLibrary } = require('../src/board/data');
const { runReader } = require('../src/board/browser');

test('auto discovery: nested child, click-only bytes, no project walk or chat paths', async t => {
  const root = await fs.mkdtemp(path.join(__dirname, 'tmp-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const dir = path.join(root, 'demo');
  await fs.mkdir(dir);
  const started = Date.now() - 4000;
  await fs.writeFile(
    path.join(dir, 'status.json'),
    JSON.stringify({
      runId: 'demo',
      mode: 'single',
      sessionId: 's',
      pid: process.pid,
      state: 'running',
      startedAt: started,
    })
  );
  await fs.writeFile(path.join(root, 'loss.png'), 'image content');
  await fs.writeFile(path.join(root, 'other.png'), 'not recorded');
  await fs.symlink(path.join(root, 'other.png'), path.join(root, 'link.png'));
  await fs.writeFile(path.join(root, 'old.png'), 'old data');
  await fs.utimes(path.join(root, 'old.png'), 1, 1);
  const command =
    "plt.savefig('loss.png'); plt.savefig('link.png'); plt.savefig('old.png'); plt.savefig('../other.png')";
  const base = {
    subagentRunId: 'demo',
    subagentStepIndex: 0,
    subagentSource: 'child',
    toolCallId: 'x',
    toolName: 'bash',
  };
  const events = [
    { ...base, type: 'tool_execution_start', args: { command }, observedAt: started },
    {
      ...base,
      type: 'tool_execution_end',
      observedAt: Date.now() + 1,
      result: { content: [{ type: 'text', text: "plt.savefig('other.png')" }] },
      isError: false,
    },
  ];
  await fs.writeFile(path.join(dir, 'events.jsonl'), events.map(e => JSON.stringify(e)).join('\n') + '\n');
  const reader = runReader('s', null, root);
  const snapshot = async () => ({ connected: true, nodes: await reader.read(), main: { key: 'main' } });
  const handle = graphControl({
    snapshot,
    workspace: () => root,
    valid: () => true,
    artifact: reader.artifact,
  });
  const state = await handle({ action: 'state' });
  const [node] = state.nodes;
  assert.doesNotMatch(JSON.stringify(state), /image content/);
  const files = node.artifacts.filter(a => a.type === 'Figure');
  assert.deepEqual(
    files.map(f => f.name),
    ['loss.png']
  );
  const request = { action: 'artifact', key: node.key, file: files[0].key };
  assert.equal(Buffer.from((await handle(request)).png, 'base64').toString(), 'image content');
  await assert.rejects(handle({ ...request, file: 'other.png' }));
  await fs.unlink(path.join(root, 'loss.png'));
  await fs.symlink(path.join(root, 'other.png'), path.join(root, 'loss.png'));
  await assert.rejects(handle(request));
});
test('Main: only successful, unambiguous calls in the active workspace can claim files', async t => {
  const root = await fs.mkdtemp(path.join(__dirname, 'tmp-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.writeFile(path.join(root, 'data.csv'), 'loss\n0.1');
  const start = Date.now() - 3000,
    end = Date.now() + 10;
  const library = boardLibrary();
  const messages = [
    {
      role: 'assistant',
      timestamp: start,
      content: [{ id: 'a', type: 'toolCall', name: 'bash', arguments: { command: "df.to_csv('data.csv')" } }],
    },
    { role: 'toolResult', toolCallId: 'a', isError: false, timestamp: end },
  ];
  const state = { nodes: [], contributions: library.project(messages) };
  assert.equal((await discover(state, root)).previews.size, 1);
  assert.equal((await discover(state)).previews.size, 0);
  assert.equal(
    (await discover({ ...state, contributions: [...state.contributions, ...state.contributions] }, root))
      .previews.size,
    0
  );
  state.contributions[0].artifacts[0][EVIDENCE].status = 'failed';
  assert.equal((await discover(state, root)).previews.size, 0);
});
test('extract printed data, markdown and literal Plotly values without executing HTML', async () => {
  assert.equal(JSON.parse(printedTable('   step  loss\n0     1   0.4\n1     2   0.2'))[1].loss, '0.2');
  assert.deepEqual(JSON.parse(printedTable('| A | B |\n|---|---|\n| x | 2 |')), [{ A: 'x', B: '2' }]);
  assert.equal(printedTable('not a table'), undefined);
  assert.throws(() => plotly('Plotly.newPlot("fig", [eval(1)])'));
  const series = plotly('<script>Plotly.newPlot("fig", [{"name":"loss","x":[3],"y":[0.9]}]);</script>');
  assert.deepEqual(JSON.parse(series), [{ step: 3, '1. loss': 0.9 }]);
  assert.deepEqual(await decode('demo.jpg', Buffer.from([255, 216])), { jpeg: '/9g=' });
});
test('minimal XLSX member is read in memory, formula text is not evaluated', () => {
  const name = Buffer.from('xl/worksheets/sheet1.xml');
  const sheet = Buffer.from(
    '<worksheet><row><c r="A1" t="inlineStr"><is><t>loss</t></is></c></row><row><c r="A2"><f>hidden()</f><v>0.1</v></c></row></worksheet>'
  );
  const header = Buffer.alloc(30),
    central = Buffer.alloc(46),
    end = Buffer.alloc(22);
  header.writeUInt32LE(0x04034b50);
  header.writeUInt16LE(name.length, 26);
  central.writeUInt32LE(0x02014b50);
  central.writeUInt16LE(name.length, 28);
  central.writeUInt32LE(sheet.length, 20);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(30 + name.length + sheet.length, 16);
  assert.deepEqual(JSON.parse(workbook(Buffer.concat([header, name, sheet, central, name, end])).text), [
    { loss: '0.1' },
  ]);
  assert.throws(() => workbook(Buffer.from('not a workbook')));
});
