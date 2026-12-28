'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const manifest = require('../package.json');

test('Pioneer declares one Pi entry and ships its browser bundle and skills', () => {
  assert.deepEqual(manifest.pi.extensions,[manifest.main]);
  assert.equal(typeof require('../src/index'),'function');
  assert.deepEqual(manifest.pi.skills,['./skills']);
  assert.ok(manifest.files.includes('dist/web.js'));
});

test('uncached Pi imports preserve tool bodies and private artifact metadata', () => {
  const {createJiti}=require('jiti');
  const load=createJiti(__filename,{moduleCache:false});
  const {toolSummary}=load('../src/workspace/model.ts');
  const {boardLibrary}=load('../src/board/data.ts');
  const {EVIDENCE}=load('../src/board/discovery.ts');
  const entry=toolSummary('bash',{content:'private-output'},{command:'echo test'});
  const library=boardLibrary();
  const [group]=library.project([{...entry,callId:'probe'}]);
  const [item]=group.artifacts;
  assert.equal(item[EVIDENCE].body,'private-output');
  assert.match(library.read(item.key).text,/private-output/);
  assert.doesNotMatch(JSON.stringify(group),/private-output/);
});

test('CLI reports the manifest version without starting a workspace', () => {
  const {execFileSync}=require('node:child_process');
  const cli=require.resolve('../bin/pioneer.ts');
  const version=execFileSync(process.execPath,[ '--import','jiti/register',cli,'--version'],{encoding:'utf8'});
  assert.equal(version.trim(),manifest.version);
});

test('all board modes load browser assets from the package', () => {
  const {graphHtml} = require('../web/html');
  for (const mode of ['browser', 'review', 'monitor', 'editor', 'monitor-editor']) {
    const html = graphHtml(mode);
    assert.ok(html.includes(`data-mode="${mode}"`));
    const script = html.match(/<script[^>]*>([\s\S]*)<\/script>/)?.[1];
    assert.ok(script?.includes('window.piLibrary'));
    assert.doesNotThrow(() => new vm.Script(script));
  }
});
