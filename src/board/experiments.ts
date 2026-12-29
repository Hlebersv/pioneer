import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';

export const limit = 2 * 1024 * 1024;
const prefix = 'DESK_METRIC:';
const safeKey = /^[\p{L}][\p{L}\d_./-]{0,62}$/u;
const privateField = /(?:password|passwd|secret|authorization|cookie|api[_-]?key|token)$/i;
const maxPoints = 512;

interface MetricWindow {
  rows: Record<string, number>[];
  clipped: boolean;
  ignored: number;
  omitted: number;
  conflicts: number;
}

// Reduce reported numeric values separately from human-readable log previews.
// Never retain raw command output or arbitrary strings as metric metadata.
export function metricWindow(sources: (string | MetricWindow)[]): MetricWindow {
  const points = new Map<number, Record<string, number>>();
  let clipped = false,
    ignored = 0,
    omitted = 0,
    conflicts = 0;
  function merge(sample: Record<string, unknown>) {
    const step = sample?.step;
    if (typeof step !== 'number' || !Number.isSafeInteger(step) || step < 0) {
      ignored++;
      return;
    }
    const row = points.get(step) || { step };
    let accepted = false;
    for (const [key, value] of Object.entries(sample)) {
      if (key === 'step') continue;
      if (
        !safeKey.test(key) ||
        privateField.test(key) ||
        typeof value !== 'number' ||
        !Number.isFinite(value) ||
        (!Object.hasOwn(row, key) && Object.keys(row).length >= 17)
      ) {
        omitted++;
        continue;
      }
      if (Object.hasOwn(row, key) && row[key] !== value) conflicts++;
      row[key] = value;
      accepted = true;
    }
    if (!accepted) {
      ignored++;
      return;
    }
    points.set(step, row);
    if (points.size > maxPoints) {
      points.delete(points.keys().next().value);
      clipped = true;
    }
  }
  for (const source of sources) {
    if (!source) continue;
    if (typeof source !== 'string') {
      clipped ||= source.clipped;
      ignored += source.ignored;
      omitted += source.omitted;
      conflicts += source.conflicts;
      for (const row of source.rows) merge(row);
      continue;
    }
    if (!source.includes(prefix)) continue;
    for (const match of source.matchAll(/^[ \t]*DESK_METRIC:([^\r\n]*)/gm)) {
      if (match[1].length > 2048) {
        ignored++;
        continue;
      }
      try {
        merge(JSON.parse(match[1]));
      } catch {
        ignored++;
      }
    }
  }
  return { rows: [...points.values()].sort((a, b) => a.step - b.step), clipped, ignored, omitted, conflicts };
}

export function measurements(sources: (string | MetricWindow)[], partial = false) {
  const { rows, clipped, ignored, omitted, conflicts } = metricWindow(sources);
  if (!rows.length) return;
  const body = JSON.stringify(rows);
  const stats = { clipped: clipped || partial || !!(ignored || omitted), ignored, omitted, conflicts };
  const revision = createHash('sha256').update(body).update(JSON.stringify(stats)).digest('hex').slice(0, 20);
  return {
    type: 'Metrics',
    name: 'Recorded steps',
    body,
    ...stats,
    meta: { revision, ignored, omitted, conflicts },
  };
}

export const filePattern = /^desk-(\d{1,9})-([A-Za-z0-9][A-Za-z0-9_.-]{0,119}\.(png|svg|csv|json))$/i;
export async function published(dir: string) {
  const files = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  return files
    .flatMap(file => {
      const match = file.isFile() && filePattern.exec(file.name);
      if (!match) return [];
      return [{ index: Number(match[1]), file: file.name, name: match[2], ext: match[3].toLowerCase() }];
    })
    .slice(0, 64);
}

export async function register(
  dir: string,
  index: number,
  entries: Awaited<ReturnType<typeof published>>,
  add,
  readFile,
  clean
) {
  for (const item of entries) {
    if (item.index !== index) continue;
    const { name, ext, file } = item;
    const png = ext === 'png',
      figure = png || ext === 'svg';
    const max = png ? limit : 65536;
    const stat = await fs.lstat(path.join(dir, file)).catch(() => null);
    if (!stat?.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid() || stat.size > max) continue;
    const revision = stat.ino + ':' + stat.size + ':' + stat.mtimeMs;
    add(
      name,
      figure ? 'Figure' : 'Table',
      async () => {
        const data = await readFile(dir, file, max, false, 0, png);
        if (!data) throw new Error('Artifact unavailable.');
        if (png) return { png: data.body };
        return { text: clean(data.body), clipped: false };
      },
      file,
      { at: stat.mtimeMs, revision }
    );
  }
}
