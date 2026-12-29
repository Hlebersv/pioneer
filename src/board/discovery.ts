import fs from 'node:fs/promises';
import path from 'node:path';
import { ArtifactTracker, allowedOutput, inspect, OutputFile } from './artifact-tracker';
import { digest, EVIDENCE, Evidence, Owner, Previews, RunTracker } from './run-tracker';
import type { EditorFile } from './editor';
import { printedTable } from './formats';
export { EVIDENCE };

function kind(name: string) {
  if (/\.(png|jpe?g|svg|pdf)$/i.test(name)) return 'Figure';
  if (/\.(md|markdown)$/i.test(name)) return 'Report';
  if (/(?:\.plotly\.json|\.html)$/i.test(name)) return 'Plotly';
  return /\.(csv|json|xlsx)$/i.test(name) ? 'Table' : 'File';
}

// Supplemental attribution for a literal save. Log text, chat messages and
// browser requests cannot add paths to the filesystem watch list.
export function outputNames(cmd: Evidence) {
  const paths = new Set<string>();
  if (
    !['bash', 'codemode', 'bg_run'].includes(cmd.tool) ||
    cmd.status !== 'completed' ||
    !cmd.at ||
    !cmd.ended
  )
    return paths;
  const calls =
    /\b(?:savefig|save|to_csv|to_json|to_excel|to_markdown|write_html|write_image|write_json|write_text|write_bytes|writeFileSync|writeFile|Path)\s*\(\s*(?:\w+\s*=\s*)?["']([^"'\r\n]{1,160})["']/g;
  for (const match of cmd.command.matchAll(calls)) {
    if (
      match[0].startsWith('Path') &&
      !/^\s*\)\s*\.write_(text|bytes)\s*\(/.test(cmd.command.slice(match.index + match[0].length))
    )
      continue;
    const name = match[1].replace(/^\.\//, '');
    if (!allowedOutput(name) || name.split('/').length > 2) continue;
    paths.add(name);
    if (paths.size >= 12) break;
  }
  return paths;
}

interface Interval {
  owner: Owner;
  start: number;
  end: number;
}
interface Claim {
  cmd: Evidence;
  owner: Owner;
  ref: string;
}
interface Scope {
  root: string;
  id: string;
  artifacts: ArtifactTracker;
  jobs: RunTracker;
}

// One tracker per graph. Closing a tab, losing the connection or changing
// session disposes the watches. The idle guard also covers suspended webviews.
export class BoardTracker {
  private scope?: Scope;
  private timer?: NodeJS.Timeout;
  private disposed = false;
  constructor(private clock: () => number = Date.now) {}
  bind(root: string, id: string) {
    if (this.disposed) return;
    if (this.scope?.root !== root || this.scope?.id !== id) this.reset();
    if (!root || !id) return;
    this.scope ??= { root, id, artifacts: new ArtifactTracker(root, this.clock), jobs: new RunTracker(root) };
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.reset(), 20000);
    this.timer.unref();
    return this.scope;
  }
  reset() {
    clearTimeout(this.timer);
    this.scope?.artifacts.close();
    this.scope = undefined;
  }
  close() {
    this.disposed = true;
    this.reset();
  }
}

function intervals(owners: Owner[], now: number) {
  const calls: Interval[] = [],
    runs: Interval[] = [];
  for (const owner of owners) {
    if (owner.started && (owner.ended || owner.status === 'running')) {
      runs.push({ owner, start: owner.started, end: owner.ended || now });
    }
    for (const entry of owner.artifacts) {
      const cmd = entry[EVIDENCE];
      if (!cmd?.at || ['read', 'subagent', 'bg_status', 'bg_logs', 'bg_result', 'bg_kill'].includes(cmd.tool))
        continue;
      if (!['running', 'completed', 'finished', 'failed', 'killed', 'stopped'].includes(entry.status))
        continue;
      const end = cmd.ended || (entry.status === 'running' ? now : 0);
      if (end >= cmd.at) calls.push({ owner, start: cmd.at, end });
    }
  }
  return { calls, runs };
}

function timedOwners(windows: Interval[], at: number) {
  const owners = new Set<Owner>();
  for (const w of windows) if (at >= w.start - 1 && at <= w.end + 1) owners.add(w.owner);
  return owners;
}

function attach(file: OutputFile, owner: Owner, ref: string, previews: Previews, targets: Map<string,EditorFile>) {
  const { name, stat, rev, read } = file;
  const source={name,revision:digest(rev),recorded:!allowedOutput(name)};
  // A journal snapshot is historical. Suppress only the disk version
  // attributable to that same write, never a later overwrite.
  if (owner.artifacts.some(a => a.name === name && a.type === 'Write snapshot')) {
    const at = stat.mtimeMs;
    const sameWrite = owner.artifacts.some(item => {
      const cmd = item[EVIDENCE];
      return (
        cmd?.tool === 'write' &&
        cmd.command.split('\n', 1)[0] === name &&
        cmd.at > 0 &&
        cmd.ended >= cmd.at &&
        at >= cmd.at - 1 &&
        at <= cmd.ended + 1
      );
    });
    if (sameWrite) {
      const snapshot=owner.artifacts.find(item=>item.name===name && item.type==='Write snapshot');
      targets.set(snapshot.key,source);
      return;
    }
  }
  const key = digest(JSON.stringify([owner.key, ref, name, rev]));
  targets.set(key,source);
  previews.set(key, read);
  owner.artifacts.push({ key, name, type: kind(name), at: stat.mtimeMs, revision: digest(rev) });
}

function indexEvidence(owners: Owner[], previews: Previews, root?:string) {
  const claims = new Map<string, Claim[]>();
  for (const owner of owners) {
    for (const artifact of owner.artifacts.slice().reverse()) {
      const cmd = artifact[EVIDENCE];
      if (!cmd) continue;
      const names=outputNames(cmd);
      if(root && cmd.status==='completed' && cmd.outputPath && cmd.at && cmd.ended &&
          ['write','edit'].includes(cmd.tool) && !cmd.outputPath.split('/').includes('..')){
        const name=path.relative(root,path.resolve(root,cmd.outputPath));
        if(name && !name.startsWith('.') && !path.isAbsolute(name))names.add(name);
      }
      for (const name of names) {
        if (!claims.has(name)) {
          if (claims.size >= 64) continue;
          claims.set(name, []);
        }
        claims.get(name).push({ cmd, owner, ref: artifact.key });
      }
      if (cmd.body && ['bash', 'codemode'].includes(cmd.tool) && previews.size < 64) {
        const body = printedTable(cmd.body);
        if (!body) continue;
        const key = digest(JSON.stringify([owner.key, artifact.key, body]));
        previews.set(key, async () => ({ text: body, clipped: false }));
        owner.artifacts.push({ key, type: 'Table', name: 'Output table', at: cmd.at });
      }
    }
  }
  return claims;
}

export async function discover(state, workspace?: string, tracker?: BoardTracker) {
  const previews: Previews = new Map();
  const targets=new Map<string,EditorFile>();
  const nodes = state.nodes.map(n => ({ ...n, artifacts: [...(n.artifacts || [])] }));
  const groups = (state.contributions || []).map(n => ({ ...n, artifacts: [...n.artifacts] }));
  const folder =
    workspace && path.isAbsolute(workspace) ? await fs.realpath(workspace).catch(() => null) : null;
  const root = folder && folder !== path.parse(folder).root ? folder : undefined;
  const scope = tracker?.bind(root, state.id);
  if (scope) await scope.jobs.project(state.id, nodes, groups, previews);
  const owners: Owner[] = [...nodes, ...groups];
  const claims = indexEvidence(owners, previews, root);
  if (root) {
    const attached = new Set<string>();
    const shared: Owner = { key: 'shared-outputs', title: 'Shared · unassigned', artifacts: [] };
    // An explicit successful save is stronger evidence than scheduling overlap.
    await Promise.all(
      [...claims].map(async ([name, candidates]) => {
        const recorded=candidates.some(({cmd})=>Boolean(cmd.outputPath));
        const file = await inspect(root, name, recorded).catch(() => null);
        if (!file) return;
        const matches = candidates.filter(
          ({ cmd }) => file.stat.mtimeMs >= cmd.at - 1 && file.stat.mtimeMs <= cmd.ended + 1
        );
        if (matches.length !== 1) return;
        const { owner, ref } = matches[0];
        attach(file, owner, ref, previews, targets);
        attached.add(name);
      })
    );
    const { calls, runs } = intervals(owners, Date.now());
    if (scope && (calls.length || runs.length)) {
      const files = await scope.artifacts.files();
      let count = 0;
      for (const file of files.sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs)) {
        if (attached.has(file.name)) continue;
        const at = file.stat.mtimeMs;
        let writers = timedOwners(calls, at);
        if (!writers.size) writers = timedOwners(runs, at);
        if (!writers.size) continue;
        const target = writers.size === 1 ? [...writers][0] : shared;
        attach(file, target, 'observed', previews, targets);
        if (++count >= 128) break;
      }
    }
    if (shared.artifacts.length) groups.push(shared);
    for (const owner of [...nodes, ...groups]) {
      owner.artifacts = owner.artifacts.map(item => targets.has(item.key) ? {...item, onDisk:true} : item);
      owner.artifacts.sort((a, b) => (b.at || 0) - (a.at || 0) || a.name.localeCompare(b.name));
    }
  }
  return {
    state: { ...state, nodes, contributions: groups, filteredOutputs: scope?.artifacts.filtered || 0 },
    previews, targets, root,
  };
}
