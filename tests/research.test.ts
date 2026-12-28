import assert from 'node:assert/strict';
import { test } from 'node:test';
import { instructions, researchTopics } from '../src/workspace/research';
const { buildPlans } = require('../src/workspace/fleet');
const { boardLibrary } = require('../src/board/data');
const { runReader } = require('../src/board/browser');
import fs from 'node:fs/promises';
import path from 'node:path';

test('ordinary plans stay identical; Research loads only selected package skills', () => {
  const plan = profile =>
    buildPlans('Check', [{ agent: 'reviewer', model: 'test', focus: '' }], ['test'], profile)[0];
  assert.deepEqual(plan(undefined), plan({ mode: 'standard', topic: 'reports' }));
  assert.equal(
    plan({}).task,
    'Check\n\nInspect and report only. Do not edit files, run deployments or delegate further.'
  );
  assert.equal(researchTopics.length, 11);
  for (const { id, label } of researchTopics) {
    const task = plan({ mode: 'research', topic: id }).task;
    assert.ok(task.includes('# ' + label));
    assert.match(task, /# Research swarm/);
    assert.doesNotMatch(task, /orx|disable-model-invocation|# Swarm Director/);
  }
  assert.match(instructions({ mode: 'research' }, 'review'), /falsify/);
  assert.throws(() => plan({ mode: 'research', topic: '../foo' }));
  assert.throws(() => plan({ mode: 'untrusted' }));
});

test('Auto uses each agent focus before the brief and honors manual overrides', () => {
  const agent = {agent:'reviewer',model:'test'};
  const plans = buildPlans('Review GPU memory', [
    {...agent,focus:'Сравни метрики эксперимента'},
    {...agent,focus:'Check assumptions'},
    {...agent,focus:'Draw the charts',topic:'reports'},
    {...agent,focus:'Audit Git branches',topic:'general'}
  ], ['test'], {mode:'research',topic:'auto'});
  assert.match(plans[0].task,/# Experiment runs/);
  assert.match(plans[1].task,/# Compute/);
  assert.match(plans[2].task,/# Reports/);
  assert.doesNotMatch(plans[2].task,/# Figures/);
  assert.match(plans[3].task,/General research/);
  assert.doesNotMatch(plans[3].task,/# Git|# Compute/);
  assert.throws(()=>buildPlans('Check',[{...agent,focus:'',topic:'../file'}],['test'],{mode:'research'}));
});

test('each specialist can be selected automatically or pinned across a swarm', () => {
  const lane={agent:'reviewer',model:'test',focus:''};
  const examples=['loss','GPU','literature','отчёт','графики','LaTeX','git','venv','ownership','skills','feedback'];
  for(const [index,{label}] of researchTopics.entries()){
    const [plan]=buildPlans(examples[index],[lane],['test'],{mode:'research'});
    assert.ok(plan.task.includes('# '+label),label);
  }
  const [manual,auto]=buildPlans('Review figures',[lane,{...lane,topic:'auto'}],['test'],{mode:'research',topic:'git'});
  assert.match(manual.task,/# Git/);
  assert.match(auto.task,/# Figures/);
  const [tie]=buildPlans('GPU and Git',[lane],['test'],{mode:'research'});
  assert.match(tie.task,/General research/);
});

test('shell snapshots update in place; only terminal text is served on demand', async t => {
  const root = await fs.mkdtemp(path.join(__dirname, 'tmp-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const dir = path.join(root, 'demo');
  await fs.mkdir(dir);
  await fs.writeFile(
    path.join(dir, 'status.json'),
    JSON.stringify({ runId: 'demo', mode: 'single', sessionId: 's', pid: process.pid, state: 'running' })
  );
  const reader = runReader('s', null, root);
  async function push(type: string, data: object) {
    const event = {
      type,
      toolCallId: 'bash-1',
      toolName: 'bash',
      subagentSource: 'child',
      subagentRunId: 'demo',
      subagentStepIndex: 0,
      ...data,
    };
    await fs.appendFile(path.join(dir, 'events.jsonl'), JSON.stringify(event) + '\n');
    reader.invalidate();
    const [node] = await reader.read();
    assert.equal(node.artifacts.length, 1);
    return node.artifacts[0];
  }
  const first = await push('tool_execution_start', { args: { command: 'probe --token not-public' } });
  assert.equal(first.status, 'running');
  assert.doesNotMatch(JSON.stringify(first), /not-public/);
  const mid = await push('tool_execution_update', {
    partialResult: { content: [{ type: 'text', text: 'half way' }] },
  });
  assert.equal(mid.key, first.key);
  assert.ok(mid.revision > first.revision);
  assert.match((await reader.artifact(first.key)).text, /half way/);
  const result = {
    content: [
      { type: 'text', text: 'failed: token=private-key' },
      { type: 'thinking', text: 'private reasoning' },
    ],
  };
  const end = await push('tool_execution_end', { result, isError: true });
  assert.equal(end.status, 'failed');
  const again = await push('message_end', {
    message: { ...result, role: 'toolResult', toolCallId: 'bash-1', isError: true },
  });
  assert.equal(again.key, first.key);
  const body = (await reader.artifact(first.key)).text;
  assert.match(body, /\n\nfailed:/);
  assert.doesNotMatch(body, /private|not-public|half way/);
});

test('foreground child receipt pairs commands with results but never replays requests', () => {
  const library = boardLibrary();
  const messages = [
    {
      role: 'assistant',
      content: [
        { type: 'toolCall', id: '1', name: 'bash', arguments: { command: 'echo sample' } },
        { type: 'toolCall', id: '2', name: 'bash', arguments: { command: 'never started' } },
      ],
    },
    { role: 'toolResult', toolCallId: '1', content: [{ type: 'text', text: 'sample' }], isError: false },
  ];
  const [group] = library.project([
    { role: 'toolResult', toolCallId: 'sub', toolName: 'subagent', details: { results: [{ messages }] } },
  ]);
  assert.equal(group.artifacts.length, 1);
  assert.equal(group.artifacts[0].status, 'completed');
  assert.equal(library.read(group.artifacts[0].key).text, '$ echo sample\n\nsample');
});
