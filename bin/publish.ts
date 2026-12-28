import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { filePattern, limit } from '../src/board/experiments';
const { runIndex } = require('../src/board/run-index');

// Operator-only CLI. No viewer request can choose a local path, run a
// converter or change run contents. PDF is rasterized before sharing.
export async function publish(args: string[], root?: string) {
  const [id, step, input, page = '1'] = args;
  if (!input || args.length > 4 || !/^\d{1,9}$/.test(step) || !/^[1-9]\d{0,3}$/.test(page))
    throw new Error('Usage: pioneer publish RUN_ID STEP FILE [PDF_PAGE]');
  const matches = (await runIndex(root)()).filter(
    r => r.id === id && r.nodes.some(n => n.index === Number(step))
  );
  if (matches.length !== 1) throw new Error('Expected one retained local run and step.');
  const folder = matches[0].dir;
  const base = path.basename(input);
  const pdf = /\.pdf$/i.test(base);
  if (!pdf && args.length === 4) throw new Error('Page is for PDF only.');
  const name = 'desk-' + Number(step) + '-' + base + (pdf ? '-p' + page + '.png' : '');
  if (!filePattern.test(name))
    throw new Error(
      'Use a short filename with letters, digits, dot, dash or underscore: PNG, SVG, CSV, JSON or PDF.'
    );
  const stat = await fs.lstat(input);
  if (!stat.isFile() || stat.size > (pdf ? 16 * limit : limit))
    throw new Error('Expected a regular file within size limits.');
  let bytes = await fs.readFile(input);
  if (pdf) {
    const result = spawnSync(
      'pdftoppm',
      ['-f', page, '-l', page, '-singlefile', '-scale-to', '1600', '-png', '-'],
      { input: bytes, timeout: 15000, maxBuffer: limit }
    );
    if (result.status !== 0 || !result.stdout?.length)
      throw new Error('PDF preview failed. Check the page and install Poppler (pdftoppm).');
    bytes = result.stdout;
  }
  if (bytes.length > (/\.png$/i.test(name) ? limit : 65536))
    throw new Error('Maximum: PNG 2 MiB, text 64 KiB.');
  const tmp = path.join(folder, '.desk-' + randomUUID());
  await fs.writeFile(tmp, bytes, { flag: 'wx', mode: 0o600 });
  try {
    await fs.rename(tmp, path.join(folder, name));
  } finally {
    await fs.rm(tmp, { force: true });
  }
  return 'Published ' + base + ' to ' + id + ' · step ' + step;
}
