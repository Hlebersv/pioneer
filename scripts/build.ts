import fs from 'node:fs';
import { Script } from 'node:vm';
import ts from 'typescript';

// Inline classic scripts in dependency order. A Git install needs no build.
function compile(...modules: string[]) {
  return modules.map(name => {
    const fileName = `web/${name}.ts`;
    return ts.transpileModule(fs.readFileSync(fileName, 'utf8'), {
      fileName,
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None, removeComments: true },
    }).outputText;
  }).join('\n');
}

const bundle = [
  "'use strict';",
  '/*! Generated from web/. Includes markdown-it (MIT), see web/vendor/markdown-it.LICENSE. */',
  '(() => {',
  compile('controls/questions','controls/pending','controls/new-session'),
  fs.readFileSync('node_modules/markdown-it/dist/browser/markdown-it.umd.min.js','utf8'),
  ';', compile('workspace/markdown'),
  'if (document.body.dataset.mode) {',
  compile('canvas','experiments','explorer','library','view'),
  '} else {',
  compile(...['tools','links','team','fleet','child-chat','composer','widgets','client','view'].map(name=>`workspace/${name}`)),
  '}', '})();', '',
].join('\n');
new Script(bundle, {filename:'web.js'});
fs.mkdirSync('dist',{recursive:true});
fs.writeFileSync('dist/web.js',bundle);
