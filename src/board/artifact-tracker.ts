import fs from 'node:fs/promises';
import { constants, FSWatcher, Stats, watch } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { decode } from './formats';

export const directories = new Set([
  'artifacts',
  'output',
  'outputs',
  'figures',
  'plots',
  'reports',
  'results',
]);
export const extensions = /\.(?:png|jpe?g|svg|pdf|md|markdown|html|xlsx|csv|json)$/i;
export const sensitive =
  /(?:credential|secret|password|token|keychain|cookie|auth|config|settings|package(?:-lock)?\.json|private|session|id_rsa|\.env)/i;
export const version = (s: Stats) => [s.dev, s.ino, s.size, s.mtimeMs, s.ctimeMs].join(':');
const sizeLimit = (name: string) => (/\.(html|pdf)$/i.test(name) ? 8 * 1024 * 1024 : 2 * 1024 * 1024);
// Narrow exceptions for experiment labels, not arbitrary config or session files.
const experimentFolder = /^config-(?:[a-z]|\d{1,6})$/i;
const measurementName =
  /^(?:per[_-]token[_-](?:f1|loss|accuracy|score|latency)|session[_-]summary)\.(?:csv|json)$/i;
function safePart(part: string, folder: boolean, inResults: boolean) {
  if (!/^[\p{L}\d][\p{L}\d_ .()-]{0,159}$/u.test(part)) return false;
  if (!sensitive.test(part)) return true;
  return inResults && (folder ? experimentFolder : measurementName).test(part);
}
export function allowedOutput(name: string) {
  const parts = name.split('/');
  return (
    extensions.test(name) &&
    (parts.length === 1 || directories.has(parts[0])) &&
    parts.every((part, i) => safePart(part, i < parts.length - 1, i > 0))
  );
}
function usable(info: Stats, name: string) {
  return (
    info.isFile() &&
    info.nlink === 1 &&
    info.uid === process.getuid() &&
    info.size > 0 &&
    info.size <= sizeLimit(name)
  );
}

// A path is always generated on the host. Pin the observed version through
// the read, including the parent directories (O_NOFOLLOW covers only the leaf).
export async function inspect(root: string, name: string, recorded = false) {
  // Successful write/edit receipts may describe source files outside output
  // folders. These paths are never used to broaden the directory scan.
  if (!allowedOutput(name)) {
    if (!recorded || name.length>1024 || !name.split('/').every(part=>safePart(part,false,false))) return;
    if (!extensions.test(name) && !/\.(?:txt|log|py|r|jl|go|rs|js|ts|tsx|jsx|sql|tex|css|sh|java|cpp|h|c|diff|patch)$/i.test(name)) return;
  }
  const full = path.join(root, name);
  const stat = await fs.lstat(full);
  if (!usable(stat, name) || (await fs.realpath(full)) !== full) return;
  const rev = version(stat);
  async function read() {
    if ((await fs.realpath(full)) !== full) throw new Error('Artifact unavailable.');
    const fd = await fs.open(full, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const latest = await fd.stat();
      if (!usable(latest, name) || version(latest) !== rev) throw new Error('Artifact changed.');
      const bytes = Buffer.alloc(latest.size);
      const { bytesRead } = await fd.read(bytes, 0, bytes.length, 0);
      if (
        bytesRead !== bytes.length ||
        version(await fd.stat()) !== rev ||
        (await fs.realpath(full)) !== full
      )
        throw new Error('Artifact changed.');
      return await decode(name, bytes);
    } finally {
      await fd.close();
    }
  }
  return { stat, rev, read, name };
}
export type OutputFile = NonNullable<Awaited<ReturnType<typeof inspect>>>;
type RecordFile = { file: OutputFile; since: number; stable: boolean };
const MAX_DIRS = 80,
  MAX_FILES = 2048,
  SETTLE = 450,
  RECONCILE = 5000;

// No recursive watch on the project itself. Watch notifications are hints:
// the directory snapshot, not an event filename, is the source of truth.
// A graph refresh drives reconciliation even on hosts without fs.watch.
export class ArtifactTracker {
  private watchers = new Map<string, FSWatcher>();
  private records = new Map<string, RecordFile>();
  filtered = 0;
  private dirty = true;
  private settling = false;
  private last = 0;
  private active = true;
  private pending?: Promise<void>;
  constructor(
    readonly root: string,
    private clock: () => number = Date.now
  ) {}

  private listen(folder: string) {
    if (!this.active || this.watchers.has(folder)) return;
    try {
      const watcher = watch(folder, { persistent: false }, (_event, file) => {
        if (folder !== this.root || !file || directories.has(file) || extensions.test(file))
          this.dirty = true;
      });
      watcher.on('error', () => {
        watcher.close();
        if (this.watchers.get(folder) === watcher) this.watchers.delete(folder);
        this.dirty = true;
      });
      this.watchers.set(folder, watcher);
    } catch {
      /* Polling also covers mounts without native notifications. */
    }
  }

  private async scan() {
    const now = this.clock();
    this.dirty = false;
    const queue = [...directories];
    // Do not enumerate a user's home directory or the filesystem root.
    if (this.root !== os.homedir() && this.root !== path.parse(this.root).root) queue.push('');
    const present = new Set<string>(),
      names: string[] = [];
    let budget = 8192,
      filtered = 0;
    for (const dir of queue) {
      if (!this.active || budget <= 0 || names.length >= MAX_FILES) break;
      const folder = path.join(this.root, dir);
      try {
        const stat = await fs.lstat(folder);
        if (!stat.isDirectory() || stat.uid !== process.getuid() || (await fs.realpath(folder)) !== folder)
          continue;
        present.add(folder);
        this.listen(folder);
        for await (const entry of await fs.opendir(folder)) {
          if (!this.active || --budget < 0 || names.length >= MAX_FILES) break;
          if (!safePart(entry.name, entry.isDirectory(), !!dir)) {
            if (dir && (entry.isDirectory() || (entry.isFile() && extensions.test(entry.name)))) filtered++;
            continue;
          }
          const relative = dir ? `${dir}/${entry.name}` : entry.name;
          if (dir && entry.isDirectory() && queue.length < MAX_DIRS && relative.split('/').length <= 6)
            queue.push(relative);
          // Project manifests and documentation aren't outputs by default.
          if (
            entry.isFile() &&
            extensions.test(entry.name) &&
            (dir || !/\.(json|md|markdown|html)$/i.test(entry.name))
          )
            names.push(relative);
        }
      } catch {
        /* Missing, moved or inaccessible directory. */
      }
    }
    for (const [folder, w] of this.watchers)
      if (!present.has(folder)) {
        w.close();
        this.watchers.delete(folder);
      }
    const next = new Map<string, RecordFile>();
    let pending = false;
    for (let i = 0; i < names.length && this.active; i += 16) {
      const files = await Promise.all(
        names.slice(i, i + 16).map(name => inspect(this.root, name).catch(() => undefined))
      );
      for (const file of files) {
        if (!file) continue;
        const old = this.records.get(file.name);
        const since = old?.file.rev === file.rev ? old.since : now;
        const stable = now - since >= SETTLE;
        if (!stable) pending = true;
        next.set(file.name, { file, since, stable });
      }
    }
    if (!this.active) return;
    this.filtered = filtered;
    this.records = next;
    this.settling = pending;
    this.last = now;
  }

  async files() {
    if (!this.active) return [];
    const elapsed = this.clock() - this.last;
    if (this.dirty || (this.settling && elapsed >= SETTLE) || elapsed >= RECONCILE) {
      this.pending ??= this.scan().finally(() => {
        this.pending = undefined;
      });
    }
    await this.pending;
    return Array.from(this.records.values())
      .filter(r => r.stable)
      .map(r => r.file);
  }

  close() {
    this.active = false;
    for (const watcher of this.watchers.values()) watcher.close();
    this.watchers.clear();
    this.records.clear();
  }
}
