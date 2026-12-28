#!/usr/bin/env node
'use strict';

const os = require('node:os');

async function run(args: string[]) {
  if (args.length === 1 && args[0] === '--version') {
    console.log(require('../package.json').version);
    return;
  }
  if (args[0] === 'publish') {
    console.log(await require('./publish').publish(args.slice(1)));
    return;
  }
  if (!args.length || args.includes('--help')) {
    console.log(
      'Usage: pioneer up [--port 8319]\n       pioneer publish RUN_ID STEP FILE [PDF_PAGE]\nStarts a private interactive workspace on 127.0.0.1. Use SSH local forwarding for a VM.'
    );
    return;
  }
  const [command, option, value] = args;
  const port = value === undefined ? 8319 : Number(value);
  if (
    command !== 'up' ||
    !(args.length === 1 || (args.length === 3 && option === '--port')) ||
    !Number.isInteger(port) ||
    port < 8300 ||
    port > 65535
  ) {
    throw new Error('Expected: pioneer up [--port 8300..65535]');
  }
  const { startWorkspace } = require('../src/workspace/server');
  const server = await startWorkspace({ port });
  console.log(
    `Pioneer · ${os.hostname()} · interactive workspace\nURL: ${server.address}\nKey: ${server.key}\nKeep the key private. It grants access to sessions, prompts and tools on this host. Ctrl+C stops the workspace.`
  );
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'])
    process.once(signal, () => {
      void server.close();
    });
}
run(process.argv.slice(2)).catch(error => {
  console.error(`Pioneer: ${error.message}`);
  process.exitCode = 1;
});
