'use strict';

const fs = require('node:fs/promises');
const {createHash} = require('node:crypto');
const path = require('node:path');
const handoff = require('../bridge/terminal');
const {Store} = require('./store');

function rpcArgs(source, resume) {
  const args = ['--mode','rpc'];
  if (source) args.push(resume ? '--session' : '--fork',source.file);
  return args;
}

async function verifySource(row) {
  if (!path.isAbsolute(row.cwd) || /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(row.cwd)) {
    throw new Error('Invalid session directory');
  }
  const stat = await fs.lstat(row.file);
  if (!stat.isFile() || stat.mtimeMs !== row.mtime || stat.size !== row.size || stat.ino !== row.ino) {
    throw new Error('Session history changed. Close Pi in the terminal and reopen the session.');
  }
}

async function assertNoBackgroundWork(row,store = new Store()) {
  const activity = await store.activity([row.id],new Map([[row.id,row.cwd]]),new Map([[row.id,row.file]]));
  const jobs = activity.get(row.id);
  if (jobs.jobs.some(j=>['running','queued','pending'].includes(j.status)) ||
      jobs.workers.length || jobs.nodes?.some(n=>n.active)) {
    throw new Error('This session has background work. Wait for it to finish or use Fork.');
  }
}

// Called only after obtaining the dashboard lease and verifying the source.
// A previously confirmed terminal must not be silently replaced or skipped.
async function prepareResume(row,owner,valid,home,store = new Store()) {
  if (handoff.ownerFor(await handoff.owners(home,'editor'),row)) {
    throw new Error('Another Pioneer window already owns this session.');
  }
  const current = handoff.ownerFor(await handoff.owners(home),row);
  if (current?.file !== owner?.file) throw new Error('Terminal ownership changed. Confirm the session again.');
  if (!valid()) throw new Error('The selected session changed. Nothing was sent.');
  if (owner) throw new Error('Terminal active. Connect instead.');
  await assertNoBackgroundWork(row,store);
  await verifySource(row);
  return row;
}

// Exclusive to dashboard processes sharing this profile.
async function lease(dir,id) {
  await fs.mkdir(dir,{recursive:true});
  const file = path.join(dir,`${createHash('sha256').update(id).digest('hex')}.lock`);
  try {
    await fs.writeFile(file,String(process.pid),{flag:'wx',mode:0o600});
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
    throw new Error(`This session is open in another window. After a crash, check the lock file: ${file}`);
  }
  let released;
  return () => released ??= fs.unlink(file).catch(() => {});
}

module.exports = {rpcArgs,verifySource,lease,prepareResume,assertNoBackgroundWork};
