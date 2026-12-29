import fs from 'node:fs/promises';
import { constants, Stats } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { version } from './artifact-tracker';
const { cleanCommand } = require('../shared/tool-display');
const { taskInfo } = require('../workspace/activity');

// Private evidence is never serialized into the board snapshot.
export const EVIDENCE = Symbol.for('pi-desk.output-evidence');
export interface Evidence {
  tool: string;
  command: string;
  outputPath?: string;
  body: string;
  status: string;
  at: number;
  ended?: number;
  taskId?: string;
}
export interface Item {
  key: string;
  name: string;
  type: string;
  at?: number;
  revision?: string | number;
  status?: string;
  tool?: string;
  pid?: number;
  exitCode?: number;
  ended?: number;
  taskId?: string;
  [EVIDENCE]?: Evidence;
}
export interface Owner {
  key: string;
  title: string;
  artifacts: Item[];
  agentId?: string;
  active?: boolean;
  started?: number;
  ended?: number;
  status?: string;
}
export type Previews = Map<string, () => Promise<unknown>>;
export const digest = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 24);
const safeId = /^[a-zA-Z0-9_-]{1,160}$/;
const maxLog = 32768;

function owned(s: Stats) {
  return s.isFile() && s.nlink === 1 && s.uid === process.getuid();
}

async function snapshot(file: string, stat: Stats, limit: number, tail = false) {
  if (!owned(stat) || (!tail && stat.size > limit) || (await fs.realpath(file)) !== file)
    throw new Error('Task file unavailable.');
  const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await handle.stat();
    // A live log may grow after the scan. Never follow a replacement inode.
    if (
      !owned(info) ||
      info.ino !== stat.ino ||
      info.dev !== stat.dev ||
      (!tail && version(info) !== version(stat))
    )
      throw new Error('Task file changed.');
    const buffer = Buffer.alloc(Math.min(limit, info.size));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, info.size - buffer.length);
    return { text: buffer.toString('utf8', 0, bytesRead), clipped: info.size > limit };
  } finally {
    await handle.close();
  }
}

function statusOf(job: Job) {
  if (job.status !== 'running') return job.status;
  if (!Number.isSafeInteger(job.pid) || job.pid <= 0) return 'unknown';
  try {
    process.kill(job.pid, 0);
    return 'running';
  } catch (e) {
    return e.code === 'ESRCH' ? 'unknown' : 'running';
  }
}

async function localDir(folder: string) {
  const info = await fs.lstat(folder).catch(() => null);
  return (
    info?.isDirectory() &&
    info.uid === process.getuid() &&
    (await fs.realpath(folder).catch(() => null)) === folder
  );
}

function receipt(item: Item) {
  const cmd = item[EVIDENCE];
  if (!cmd || !['bg_run', 'bg_delegate', 'bg_run_pi_attested'].includes(cmd.tool)) return;
  return cmd.taskId || cmd.body.match(/^Started background task [^\n]*\(([a-zA-Z0-9_-]{1,160})\)\s*$/m)?.[1];
}

interface Job {
  id: string;
  title: string;
  status: string;
  startTime: number;
  endTime: number;
  pid?: number;
  exitCode?: number;
  command: string;
  error?: string;
}
interface JobRecord {
  job: Job;
  folder: string;
  session: string;
  revision: string;
}

// Read only Pi task records belonging to this session. No process enumeration,
// shell execution or use of cwd/outputPath fields supplied by a task.
export class RunTracker {
  private cache = new Map<string, JobRecord>();
  constructor(readonly root: string) {}
  private async records(owners: Map<string, Owner>) {
    const base = path.join(this.root, '.pi', 'tasks');
    if (!(await localDir(base))) return [];
    const next = new Map<string, JobRecord>();
    const folders = await fs.readdir(base, { withFileTypes: true }).catch(() => []);
    for (const dir of folders) {
      const session = dir.name.replace(/-\d+$/, '');
      if (!dir.isDirectory() || session === dir.name || !owners.has(session)) continue;
      const folder = path.join(base, dir.name);
      if (!(await localDir(folder))) continue;
      const entries = await fs.readdir(folder, { withFileTypes: true }).catch(() => []);
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
        const id = entry.name.slice(0, -5);
        if (!safeId.test(id)) continue;
        const file = path.join(folder, entry.name);
        try {
          const info = await fs.lstat(file);
          if (!owned(info)) continue;
          const revision = version(info);
          let record = this.cache.get(file);
          if (record?.revision !== revision) {
            const raw = JSON.parse((await snapshot(file, info, 256 * 1024)).text);
            const job = taskInfo(raw);
            if (!job || job.id !== id || !Number.isFinite(job.startTime) || job.startTime <= 0) continue;
            job.command = cleanCommand(raw.command).slice(0, 32768);
            record = { job, folder, session, revision };
          }
          next.set(file, record);
        } catch {
          /* Atomic status replacement or a partially written record. */
        }
        if (next.size >= 512) break;
      }
      if (next.size >= 512) break;
    }
    this.cache = next;
    return [...next.values()].sort((a, b) => b.job.startTime - a.job.startTime);
  }

  async project(session: string, nodes: Owner[], groups: Owner[], previews: Previews) {
    if (!safeId.test(session) || !session) return;
    const main = groups.find(n => n.key === 'main-tools') || {
      key: 'main-tools',
      title: 'Main',
      artifacts: [],
    };
    const owners = new Map<string, Owner>([[session, main]]);
    // Task IDs are local to the launching session, not unique across a swarm.
    for (const node of nodes) {
      if (node.agentId && safeId.test(node.agentId) && node.agentId !== session)
        owners.set(node.agentId, node);
    }
    const receipts = new Map<Owner, Map<string, Item>>();
    for (const owner of owners.values()) {
      const items = new Map<string, Item>();
      for (const item of owner.artifacts) {
        const id = receipt(item);
        if (id) items.set(id, item);
      }
      receipts.set(owner, items);
    }
    const records = await this.records(owners);
    let completed = 0;
    for (const { job, folder, session: ownerId, revision } of records) {
      const status = statusOf(job);
      if (status !== 'running' && completed++ >= 48) continue;
      const launcher = owners.get(ownerId);
      const items = receipts.get(launcher);
      const source = items.get(job.id);
      items.delete(job.id);
      const agent = ownerId === session && nodes.find(n => n.key === `bg:${job.id}`);
      const owner = agent || launcher;
      const file = path.join(folder, `${job.id}.output`);
      const stat = await fs.lstat(file).catch(() => null);
      const log = stat && owned(stat) ? stat : undefined;
      const key = (!agent && source?.key) || digest(JSON.stringify([folder, job.id, job.startTime]));
      const tool = source?.tool || 'bg_run';
      const command = job.command || source?.[EVIDENCE]?.command || '';
      const item: Item = {
        key,
        type: 'Command',
        name: job.title,
        at: job.startTime,
        ended: job.endTime || undefined,
        pid: job.pid,
        exitCode: job.exitCode,
        taskId: job.id,
        tool,
        status,
        revision: digest([revision, status, log && version(log)].join(':')),
        [EVIDENCE]: {
          tool,
          command,
          body: '',
          status,
          at: job.startTime,
          ended: job.endTime,
          taskId: job.id,
        },
      };
      if (source) launcher.artifacts.splice(launcher.artifacts.indexOf(source), 1);
      owner.artifacts.push(item);
      previews.set(key, async () => {
        const tail = log ? await snapshot(file, log, maxLog, true) : undefined;
        const output = tail?.text && !tail.text.includes('\0') ? cleanCommand(tail.text) : '';
        const text = [
          command && `$ ${command}`,
          cleanCommand(job.error),
          output || (status === 'running' ? 'Waiting for output…' : 'No text output recorded.'),
        ];
        return { text: text.filter(Boolean).join('\n\n'), clipped: !!tail?.clipped };
      });
    }
    if (main.artifacts.length && !groups.includes(main)) groups.push(main);
  }
}
