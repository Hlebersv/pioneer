import { inflateRawSync } from 'node:zlib';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
const { clean, secretKey } = require('../shared/tool-display');

export function printedTable(text: string) {
  const lines = text.split('\n').slice(-700);
  for (let i = 1; i < lines.length; i++) {
    const md = /^\s*\|? *:?-{2,}:? *(?:\| *:?-{2,}:? *)+\|?\s*$/.test(lines[i]);
    if (!md && !/^\s*0\s{2,}\S/.test(lines[i])) continue;
    const split = (s: string) =>
      md
        ? s
            .trim()
            .replace(/^\||\|$/g, '')
            .split('|')
            .map(v => v.trim())
        : s.trim().split(/\s{2,}/);
    const columns = split(lines[i - 1]);
    if (!md) columns.unshift('index');
    if (
      columns.length < 2 ||
      columns.length > 32 ||
      columns.some(c => !c) ||
      new Set(columns).size !== columns.length
    )
      continue;
    const rows = [];
    for (let j = md ? i + 1 : i; j < lines.length && rows.length < 250; j++) {
      const values = split(lines[j]);
      if (values.length !== columns.length || (!md && !/^\d+$/.test(values[0]))) break;
      rows.push(Object.fromEntries(columns.map((c, k) => [c, values[k]])));
    }
    if (rows.length) return JSON.stringify(rows);
  }
}

// Read two specific ZIP members in memory. Never unpack paths, resolve
// relationships, evaluate spreadsheet formulas or fetch linked workbooks.
function xmlEntry(zip: Buffer, name: string) {
  const tail = zip.lastIndexOf(Buffer.from([80, 75, 5, 6]));
  if (tail < 0 || tail + 22 > zip.length) throw new Error('Invalid workbook.');
  let offset = zip.readUInt32LE(tail + 16);
  const count = zip.readUInt16LE(tail + 10);
  if (count > 2048) throw new Error('Workbook has too many members.');
  for (let i = 0; i < count; i++) {
    if (offset + 46 > tail || zip.readUInt32LE(offset) !== 0x02014b50)
      throw new Error('Invalid workbook directory.');
    const length = zip.readUInt16LE(offset + 28);
    if (zip.toString('utf8', offset + 46, offset + 46 + length) === name) {
      const size = zip.readUInt32LE(offset + 20),
        method = zip.readUInt16LE(offset + 10);
      const local = zip.readUInt32LE(offset + 42);
      if (local + 30 > tail || zip.readUInt32LE(local) !== 0x04034b50) throw new Error('Invalid member.');
      const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
      if (start + size > tail || ![0, 8].includes(method)) throw new Error('Unsupported workbook encoding.');
      const bytes = zip.subarray(start, start + size);
      return (method === 8 ? inflateRawSync(bytes, { maxOutputLength: 2 * 1024 * 1024 }) : bytes).toString(
        'utf8'
      );
    }
    offset += 46 + length + zip.readUInt16LE(offset + 30) + zip.readUInt16LE(offset + 32);
  }
  return '';
}
function plain(xml: string) {
  return xml
    .replace(/<[^>]{0,512}>/g, '')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&amp;', '&')
    .slice(0, 512);
}
export function workbook(zip: Buffer) {
  const values = xmlEntry(zip, 'xl/sharedStrings.xml').split('</si>').slice(0, 20000).map(plain);
  const sheet = xmlEntry(zip, 'xl/worksheets/sheet1.xml');
  if (!sheet) throw new Error('No first worksheet found.');
  const rows: string[][] = [];
  let width = 0;
  for (const line of sheet.split('</row>', 252)) {
    const row: string[] = [];
    for (const chunk of line.split('</c>')) {
      const cell = /<c\b([^>]{0,512})>/.exec(chunk);
      if (!cell || cell[1].endsWith('/')) continue;
      const ref = /\br="([A-Z]+)\d+"/.exec(cell[1])?.[1];
      if (!ref) continue;
      const col = [...ref].reduce((n, c) => 26 * n + c.charCodeAt(0) - 64, 0) - 1;
      if (col < 0 || col >= 32) continue;
      const t = /\bt="(\w+)"/.exec(cell[1])?.[1];
      const v = plain(/<v>([^<]*)<\/v>/.exec(chunk)?.[1] || '');
      row[col] = t === 's' ? values[Number(v)] || '' : v;
      if (t === 'inlineStr') row[col] = plain(chunk.slice(cell.index));
      width = Math.max(width, col + 1);
    }
    if (row.length) rows.push(row);
  }
  const header = rows.shift() || [];
  const labels = Array.from({ length: width }, (_, i) =>
    header[i] && header.indexOf(header[i]) === i ? header[i] : `Column ${i + 1}`
  );
  return {
    text: JSON.stringify(
      rows
        .slice(0, 250)
        .map(row => Object.fromEntries(labels.map((label, i) => [clean(label), clean(row[i] || '')])))
    ),
    clipped: rows.length > 250 || sheet.split('</row>', 253).length > 252,
  };
}

// Only accept literal JSON arrays in Plotly exports, never execute a script.
function numericArray(input) {
  if (Array.isArray(input)) return input.slice(0, 512);
  if (typeof input?.bdata !== 'string') return [];
  const constructors = {
    f8: Float64Array,
    f4: Float32Array,
    i4: Int32Array,
    i2: Int16Array,
    i1: Int8Array,
    u1: Uint8Array,
    u2: Uint16Array,
    u4: Uint32Array,
  };
  if (!Object.hasOwn(constructors, input.dtype)) return [];
  const bytes = Uint8Array.from(Buffer.from(input.bdata.slice(0, 5500), 'base64'));
  const View = constructors[input.dtype];
  return Array.from(
    new View(bytes.buffer, 0, Math.min(512, Math.floor(bytes.length / View.BYTES_PER_ELEMENT)))
  );
}
export function plotly(text: string) {
  let traces: unknown;
  if (text.trimStart().startsWith('{')) traces = JSON.parse(text).data;
  else {
    const start = text.lastIndexOf('Plotly.newPlot(');
    if (start < 0) throw new Error('Expected a Plotly export.');
    const from = text.indexOf('[', start);
    let quoted = false,
      level = 0;
    for (let i = from; i >= 0 && i < text.length; i++) {
      const c = text[i];
      if (quoted && c === '\\') {
        i++;
        continue;
      }
      if (c === '"') quoted = !quoted;
      if (quoted) continue;
      if (c === '[') level++;
      if (c === ']' && --level === 0) {
        traces = JSON.parse(text.slice(from, i + 1));
        break;
      }
    }
  }
  if (!Array.isArray(traces)) throw new Error('No literal Plotly data.');
  const rows = new Map<number, Record<string, number>>();
  for (const [i, t] of traces.slice(0, 16).entries()) {
    const x = numericArray(t?.x),
      y = numericArray(t?.y);
    const label = clean(t?.name).slice(0, 60) || 'Trace';
    y.forEach((value, j) => {
      const step = typeof x[j] === 'number' ? x[j] : j;
      if (!Number.isFinite(step) || !Number.isFinite(value)) return;
      const row = rows.get(step) || { step };
      row[`${i + 1}. ${label}`] = value;
      rows.set(step, row);
    });
  }
  if (!rows.size) throw new Error('No numeric Plotly series.');
  return JSON.stringify([...rows.values()].slice(0, 512));
}

let converting = false;
async function pdf(bytes: Buffer) {
  if (bytes.toString('ascii', 0, 5) !== '%PDF-') throw new Error('Invalid PDF.');
  if (converting) throw new Error('Another PDF preview is loading. Try again.');
  const paths = ['/usr/bin/pdftoppm', '/opt/homebrew/bin/pdftoppm', '/usr/local/bin/pdftoppm'];
  const found = await Promise.all(paths.map(p => fs.stat(p).catch(() => null)));
  const binary = paths[found.findIndex(s => s?.isFile())];
  if (!binary) throw new Error('PDF preview requires Poppler on the run host.');
  if (converting) throw new Error('Another PDF preview is loading. Try again.');
  converting = true;
  try {
    return await new Promise<{ png: string }>((resolve, reject) => {
      const child = spawn(binary, ['-f', '1', '-l', '1', '-singlefile', '-scale-to', '1400', '-png', '-'], {
        cwd: '/',
        env: { PATH: '/usr/bin:/bin', HOME: '/' },
        timeout: 8000,
        killSignal: 'SIGKILL',
        stdio: ['pipe', 'pipe', 'ignore'],
      });
      const chunks: Buffer[] = [];
      let size = 0;
      child.stdout.on('data', (buf: Buffer) => {
        size += buf.length;
        if (size > 2097152) child.kill('SIGKILL');
        else chunks.push(buf);
      });
      child.once('error', () => reject(new Error('Cannot start PDF renderer.')));
      child.once('close', code => {
        if (code !== 0 || !size || size > 2097152) reject(new Error('PDF preview failed.'));
        else resolve({ png: Buffer.concat(chunks).toString('base64') });
      });
      child.stdin.on('error', () => {});
      child.stdin.end(bytes);
    });
  } finally {
    converting = false;
  }
}
// Window only on record boundaries. Quoted newlines are part of a field,
// not row breaks. Keep the original row offset for implicit x coordinates.
function csvPreview(text: string) {
  const records: string[] = [];
  let quoted = false,
    start = 0,
    count = 0,
    header = '';
  for (let i = 0; i <= text.length; i++) {
    if (text[i] === '"') {
      if (quoted && text[i + 1] === '"') i++;
      else quoted = !quoted;
    }
    if (quoted || (i < text.length && text[i] !== '\n' && text[i] !== '\r')) continue;
    const line = text.slice(start, i);
    start = i + 1;
    if (!line) continue;
    if (!header) header = line;
    else records[count++ % 512] = line;
  }
  if (quoted) throw new Error('Incomplete quoted CSV field.');
  const offset = Math.max(0, count - 512);
  const pivot = count % 512;
  const rows = [...records.slice(pivot), ...records.slice(0, pivot)];
  if (
    rows.some(row => row.length > 65536) ||
    header.length > 65536 ||
    rows.reduce((size, row) => size + row.length + 1, header.length) > 512 * 1024
  )
    throw new Error('CSV preview is too wide. Export fewer columns.');
  const body = [clean(header), ...rows.map(row => clean(row))].join('\n');
  return offset ? { text: body, clipped: true, rowOffset: offset } : { text: body, clipped: false };
}

function jsonPreview(text: string) {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('Invalid JSON dataset.');
  }
  const offset = Array.isArray(data) ? Math.max(0, data.length - 512) : 0;
  const body = JSON.stringify(Array.isArray(data) ? data.slice(offset) : data, (key, value) => {
    if (secretKey.test(key) || /token$/i.test(key)) return '[redacted]';
    if (typeof value !== 'string') return value;
    if (value.length > 65536) throw new Error('JSON field exceeds the preview limit.');
    return clean(value);
  });
  if (body.length > 512 * 1024) throw new Error('JSON preview is too wide. Export fewer fields.');
  return offset ? { text: body, clipped: true, rowOffset: offset } : { text: body, clipped: false };
}

export async function decode(name: string, bytes: Buffer) {
  const ext = name.split('.').pop().toLowerCase();
  if (ext === 'png') return { png: bytes.toString('base64') };
  if (ext === 'jpg' || ext === 'jpeg') return { jpeg: bytes.toString('base64') };
  if (ext === 'pdf') return pdf(bytes);
  if (ext === 'xlsx') return workbook(bytes);
  const text = bytes.toString('utf8');
  if (ext === 'html' || name.toLowerCase().endsWith('.plotly.json'))
    return { text: plotly(text), clipped: false };
  if (ext === 'csv') {
    if (/PRIVATE KEY/.test(text)) throw new Error('Cannot preview this data.');
    return csvPreview(text.replace(/^\uFEFF/, ''));
  }
  if (ext === 'json') return jsonPreview(text.replace(/^\uFEFF/, ''));
  return { text: clean(text), clipped: text.length > 65536 };
}
