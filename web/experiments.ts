'use strict';

type LabRow = Record<string, unknown>;
type LabSource = {
  owner: string;
  key: string;
  label: string;
  name: string;
  type: string;
  revision?: string;
  group: string;
  ignored?: number;
  omitted?: number;
  conflicts?: number;
};
type LabSeries = {
  key: string;
  label: string;
  rows: LabRow[];
  clipped: boolean;
  offset?: number;
  ignored?: number;
  omitted?: number;
  conflicts?: number;
};
const hasStep = (s: LabSeries) => s.rows.some(row => Object.hasOwn(row, 'step'));

function compareRows(series: LabSeries[]) {
  // Give every run a place in the bounded table, including shorter runs.
  const rows: LabRow[] = [];
  const steps = series.map(hasStep);
  const sorted = series.map((s, i) =>
    steps[i] ? [...s.rows].sort((a, b) => labNumber(a.step) - labNumber(b.step)) : s.rows
  );
  const length = Math.max(...sorted.map(r => r.length));
  for (let i = 0; i < length && rows.length < 250; i++) {
    series.forEach((s, j) => {
      const row = sorted[j][i];
      if (!row) return;
      const { Run: originalRun, ...fields } = row;
      if (originalRun !== undefined) fields['Source run'] = originalRun;
      rows.push({ Run: s.label, ...fields, ...(!steps[j] ? { Row: (s.offset || 0) + i } : {}) });
    });
  }
  return rows.slice(0, 250);
}
function labRows(text: string, csv: boolean): LabRow[] {
  if (!csv) {
    const value = JSON.parse(text);
    const rows = Array.isArray(value) ? value : [value];
    if (rows.some(r => !r || typeof r !== 'object' || Array.isArray(r)))
      throw new Error('Expected JSON records.');
    return rows;
  }
  const lines: string[][] = [];
  let row: string[] = [],
    field = '',
    quoted = false,
    hasQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      hasQuotes = true;
      if (quoted && text[i + 1] === '"') {
        field += '"';
        i++;
      } else quoted = !quoted;
    } else if (!quoted && (c === ',' || c === '\n' || c === '\r')) {
      row.push(field);
      field = '';
      if (c !== ',') {
        if (row.length > 1 || row[0] || hasQuotes) lines.push(row);
        row = [];
        hasQuotes = false;
        if (c === '\r' && text[i + 1] === '\n') i++;
      }
    } else field += c;
  }
  if (quoted) throw new Error('Incomplete CSV field.');
  if (row.length || field || hasQuotes) lines.push([...row, field]);
  const headers = (lines.shift() || []).map(h => h.trim());
  if (!headers.length || headers.some(h => !h) || new Set(headers).size !== headers.length)
    throw new Error('Invalid column names.');
  return lines.map(cells => {
    if (cells.length !== headers.length) throw new Error('Inconsistent CSV columns.');
    return Object.fromEntries(headers.map((h, i) => [h, cells[i]]));
  });
}
function labNumber(v: unknown) {
  if (typeof v === 'number' || (typeof v === 'string' && v.trim() !== '')) {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return NaN;
}
function labSVG(tag: string, attrs: Record<string, string | number> = {}, text = '') {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (text) node.textContent = text;
  return node;
}
// Never import arbitrary SVG nodes, styles, handlers, links or external resources.
function jpegDimensions(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer);
  if (view.getUint16(0) !== 0xffd8) throw new Error('Invalid JPEG.');
  for (let i = 2; i + 9 < bytes.length;) {
    if (bytes[i++] !== 255) break;
    while (bytes[i] === 255) i++;
    const type = bytes[i++];
    if ([192, 193, 194].includes(type)) return [view.getUint16(i + 5), view.getUint16(i + 3)];
    const length = view.getUint16(i);
    if (type === 218 || length < 2) break;
    i += length;
  }
  throw new Error('Unsupported JPEG.');
}
async function labFigure(data: { png?: string; jpeg?: string; text?: string }) {
  if (data.png || data.jpeg) {
    const bytes = Uint8Array.from(atob(data.png || data.jpeg), c => c.charCodeAt(0));
    const header = new DataView(bytes.buffer);
    if (
      data.png &&
      (bytes.length < 24 || header.getUint32(0) !== 0x89504e47 || header.getUint32(4) !== 0x0d0a1a0a)
    )
      throw new Error('Invalid PNG.');
    const [w, h] = data.jpeg ? jpegDimensions(bytes) : [header.getUint32(16), header.getUint32(20)];
    if (!w || !h || w > 8192 || h > 8192 || w * h > 16000000) throw new Error('Invalid or oversized image.');
    const bitmap = await createImageBitmap(
      new Blob([bytes], { type: data.jpeg ? 'image/jpeg' : 'image/png' })
    );
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext('2d').drawImage(bitmap, 0, 0);
    bitmap.close();
    return canvas;
  }
  if (!data.text || /<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i.test(data.text))
    throw new Error('Expected a static SVG.');
  const source = new DOMParser().parseFromString(data.text, 'image/svg+xml').documentElement;
  if (source.localName !== 'svg') throw new Error('Invalid SVG.');
  const unsupported = () => new Error('Unsupported SVG features. Export a PNG for an accurate preview.');
  const paths = new Map<string, Element>();
  for (const path of source.querySelectorAll('defs path[id]')) paths.set(path.getAttribute('id'), path);
  let budget = 2500;
  function copy(node: Element, depth = 0) {
    if (depth > 32 || --budget < 0) throw new Error('SVG is too complex.');
    if (node.localName === 'use') {
      const ref = node.getAttribute('href') || node.getAttribute('xlink:href') || '';
      const shape = ref.startsWith('#') && paths.get(ref.slice(1));
      if (!shape) throw unsupported();
      const group = labSVG('g');
      const transform = node.getAttribute('transform') || '';
      const x = node.getAttribute('x') || '0',
        y = node.getAttribute('y') || '0';
      if (!/^[a-z0-9., +()-]*$/i.test(transform) || ![x, y].every(v => Number.isFinite(Number(v))))
        throw unsupported();
      group.setAttribute('transform', `${transform} translate(${Number(x)} ${Number(y)})`);
      group.append(copy(shape, depth + 1));
      return group;
    }
    const target = labSVG(node.localName);
    for (const a of node.attributes) {
      if (a.name === 'clip-path' || a.name === 'mask' || /url\s*\(/i.test(a.value)) throw unsupported();
      if (
        /^(viewBox|x|y|x1|x2|y1|y2|cx|cy|r|rx|ry|width|height|points|d|transform|stroke-width|stroke-dasharray|opacity|font-size|text-anchor|fill|stroke)$/.test(
          a.name
        ) &&
        /^[a-z0-9., +%#()\s-]+$/i.test(a.value) &&
        !/url/i.test(a.value)
      )
        target.setAttribute(a.name, a.value);
    }
    for (const part of (node.getAttribute('style') || '').split(';')) {
      if (!part.trim()) continue;
      const [key, value] = part.split(':').map(v => v.trim());
      if (
        !/^(?:stroke|fill|stroke-width|stroke-linecap|stroke-linejoin|stroke-dasharray|opacity|fill-opacity|stroke-opacity|font-size|font-weight|text-anchor)$/.test(
          key
        ) ||
        !value ||
        !/^[a-z0-9., +%#()-]+$/i.test(value) ||
        /url/i.test(value)
      )
        throw unsupported();
      target.setAttribute(key, value);
    }
    if (node.localName === 'text') target.textContent = node.textContent;
    else
      for (const child of node.children) {
        if (/^(defs|metadata|desc|title)$/.test(child.localName)) continue;
        if (!/^(g|path|circle|ellipse|rect|line|polyline|polygon|text|use)$/.test(child.localName))
          throw unsupported();
        target.append(copy(child, depth + 1));
      }
    return target;
  }
  return copy(source);
}

function createExperiments({ $, ask }) {
  const modal: HTMLElement = $('lab'),
    plot: HTMLElement = $('lab-chart'),
    legend: HTMLElement = $('lab-legend'),
    note: HTMLElement = $('lab-note');
  const metric: HTMLSelectElement = $('lab-metric'),
    style: HTMLSelectElement = $('lab-style'),
    range: HTMLSelectElement = $('lab-zoom');
  const colors = ['#255d9a', '#148069', '#aa5e17', '#7b50a4', '#ae4568', '#338198', '#6b7234', '#595770'];
  const disabled = new Set<string>(),
    cache = new Map<string, LabSeries>();
  let tab = 'charts',
    session,
    stamp = '',
    generation = 0,
    zoom = 1,
    agent = '',
    selected = '',
    field = '',
    format = 'line';
  let sources: LabSource[] = [],
    series: LabSeries[] = [],
    usage: LabSeries[] = [];
  function el(tag: string, text = '') {
    const node = document.createElement(tag);
    node.textContent = text;
    return node;
  }
  function category(item) {
    if (['Metrics', 'Plotly'].includes(item?.type)) return 'charts';
    if (item?.type === 'Table') return 'tables';
    if (!['Write snapshot', 'Figure', 'Table'].includes(item?.type)) return '';
    if (/\.(csv|json)$/i.test(item.name)) return 'tables';
    return /\.svg$/i.test(item.name) || item.type === 'Figure' ? 'figures' : '';
  }
  function options(box: HTMLSelectElement, entries: string[][], preferred: string) {
    const current = entries.some(([v]) => v === preferred) ? preferred : entries[0]?.[0] || '';
    box.replaceChildren(
      ...entries.map(([value, title]) => {
        const o = document.createElement('option');
        o.value = value;
        o.textContent = title;
        o.selected = value === current;
        return o;
      })
    );
    return current;
  }
  let comparison = new Set<string>();
  function compare(keys: string[]) {
    comparison = new Set(keys);
    if (selected === 'compare' && !modal.hidden) refresh();
  }
  function relevantSources() {
    return sources.filter(
      s =>
        (!agent || s.owner === agent) && (selected === 'compare' ? comparison.has(s.key) : s.key === selected)
    );
  }

  let unavailable = 0;
  function describe(message: string) {
    const total = (key: 'ignored' | 'omitted' | 'conflicts') => series.reduce((n, s) => n + (s[key] || 0), 0);
    const count = (n: number, noun: string, verb: string) => n && `${n} ${noun}${n === 1 ? '' : 's'} ${verb}`;
    const warnings = [
      series.some(s => s.clipped) && 'partial preview',
      count(total('ignored'), 'metric line', 'ignored'),
      count(total('omitted'), 'field', 'skipped'),
      count(total('conflicts'), 'value', 'replaced'),
      unavailable && `${unavailable} datasets not shown · filter by file or agent (limit 8)`,
    ];
    note.textContent = [message, ...warnings].filter(Boolean).join(' · ');
  }
  function table(data: LabSeries) {
    const grid = el('table'),
      head = el('tr');
    const columns = [...new Set(data.rows.flatMap(row => Object.keys(row)))].slice(0, 32);
    for (const key of columns) head.append(el('th', key));
    grid.append(head);
    for (const row of data.rows.slice(0, 250)) {
      const tr = el('tr');
      for (const key of columns) {
        const value = Object.hasOwn(row, key) ? row[key] : null;
        const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
        tr.append(el('td', value == null ? '—' : text));
      }
      grid.append(tr);
    }
    plot.append(grid);
    const total = series.reduce((n, s) => n + s.rows.length, 0);
    describe(`Showing ${Math.min(250, data.rows.length)} of ${total} loaded rows · up to 32 columns`);
  }
  function chart() {
    plot.replaceChildren();
    legend.replaceChildren();
    const isUsage = selected === 'usage';
    const keys = new Set<string>();
    for (const s of series)
      for (const row of s.rows)
        for (const [k, v] of Object.entries(row)) {
          if (k !== 'step' && Number.isFinite(labNumber(v)) && keys.size < 64) keys.add(k);
        }
    field = options(
      metric,
      [...keys].map(k => [k, k]),
      field
    );
    const all = series
      .map((s, i) => {
        const explicit = hasStep(s);
        // A missing value is a break in the line, never a zero or an interpolation.
        let segment = 0;
        const points = s.rows
          .map((row, j) => {
            const x = isUsage ? i + 1 : explicit ? labNumber(row.step) : (s.offset || 0) + j;
            const y = labNumber(row[field]);
            if (!Number.isFinite(x) || !Number.isFinite(y)) segment++;
            return { x, y, segment };
          })
          .filter(p => Number.isFinite(p.x) && Number.isFinite(p.y))
          .sort((a, b) => a.x - b.x);
        return { ...s, explicit, points, color: colors[i % colors.length] };
      })
      .filter(s => s.points.length);
    for (const s of all) {
      const b = el('button', `${s.label} · ${s.points.at(-1).y}`);
      b.setAttribute('aria-pressed', String(!disabled.has(s.key)));
      const swatch = labSVG('svg', { width: 14, height: 14 });
      swatch.append(labSVG('circle', { cx: 7, cy: 7, r: 5, fill: s.color }));
      b.prepend(swatch);
      b.onclick = () => {
        if (disabled.has(s.key)) disabled.delete(s.key);
        else disabled.add(s.key);
        chart();
      };
      legend.append(b);
    }
    const shown = all.filter(s => !disabled.has(s.key));
    if (new Set(shown.map(s => s.explicit)).size > 1) {
      describe('Cannot overlay Step and Row. Hide a series or add a step column.');
      return;
    }
    const xs = shown.flatMap(s => s.points.map(p => p.x));
    if (!xs.length) {
      describe(all.length ? 'Select a series below.' : 'No numeric data yet.');
      return;
    }
    const bars = format === 'bars' || isUsage;
    const maxX = Math.max(...xs),
      minX = maxX - (maxX - Math.min(...xs)) / zoom;
    const visible = shown.map(s => ({ ...s, points: s.points.filter(p => p.x >= minX) }));
    const ys = visible.flatMap(s => s.points.map(p => p.y));
    if (bars) ys.push(0);
    const low = Math.min(...ys),
      high = Math.max(...ys);
    const pad = (high - low || Math.abs(low) || 1) * 0.08;
    const bottom = low - pad,
      top = high + pad;
    const X = x => (maxX === minX ? 472 : 100 + (744 * (x - minX)) / (maxX - minX));
    const Y = y => 308 - (280 * (y - bottom)) / (top - bottom);
    const svg = labSVG('svg', { viewBox: '0 0 920 356', role: 'img', 'aria-label': field });
    const number = (n: number) => String(Number(n.toPrecision(4)));
    for (let i = 0; i <= 4; i++) {
      const y = bottom + ((top - bottom) * i) / 4;
      svg.append(
        labSVG('line', { x1: 80, x2: 880, y1: Y(y), y2: Y(y), stroke: '#e8e8e6' }),
        labSVG('text', { x: 72, y: Y(y) + 5, 'text-anchor': 'end' }, number(y))
      );
    }
    const ticks = [...new Set(visible.flatMap(s => s.points.map(p => p.x)))].sort((a, b) => a - b);
    const labels =
      ticks.length <= 8
        ? ticks
        : Array.from({ length: 6 }, (_, i) => ticks[Math.round((i * (ticks.length - 1)) / 5)]);
    for (const x of labels)
      svg.append(labSVG('text', { x: X(x), y: 333, 'text-anchor': 'middle' }, number(x)));
    const axis = shown[0].explicit ? 'Step' : 'Row (zero-based)';
    svg.append(labSVG('text', { x: 470, y: 353, 'text-anchor': 'middle' }, isUsage ? 'Agent' : axis));
    for (const [i, s] of visible.entries()) {
      if (!bars && format === 'line') {
        let start = 0;
        for (let j = 1; j <= s.points.length; j++) {
          if (j < s.points.length && s.points[j].segment === s.points[j - 1].segment) continue;
          if (j - start > 1)
            svg.append(
              labSVG('polyline', {
                points: s.points
                  .slice(start, j)
                  .map(p => `${X(p.x)},${Y(p.y)}`)
                  .join(' '),
                fill: 'none',
                stroke: s.color,
                'stroke-width': 2.4,
              })
            );
          start = j;
        }
      }
      const group = isUsage ? 1 : visible.length,
        width = Math.min(32, 640 / ticks.length) / group;
      for (const p of s.points) {
        const mark = bars
          ? labSVG('rect', {
              x: X(p.x) + (isUsage ? -0.5 : i - group / 2) * width,
              y: Math.min(Y(p.y), Y(0)),
              width,
              height: Math.max(1, Math.abs(Y(p.y) - Y(0))),
              fill: s.color,
            })
          : labSVG('circle', { cx: X(p.x), cy: Y(p.y), r: s.points.length > 120 ? 2.3 : 4, fill: s.color });
        const title = `${s.label} · ${p.x} · ${field}: ${p.y}`;
        mark.append(labSVG('title', {}, title));
        mark.onpointerenter = () => {
          describe(title);
        };
        svg.append(mark);
      }
    }
    plot.append(svg);
    const help = isUsage
      ? 'Latest token counts'
      : `Latest ${number(100 / zoom)}% of the x-axis · hover for values`;
    const absent = series.length - all.length;
    describe(absent ? `${help} · ${absent} datasets without valid ${field} points` : help);
  }
  async function load() {
    const seq = ++generation;
    const charts = tab === 'charts';
    metric.hidden = !charts || selected === 'usage';
    range.hidden = metric.hidden;
    style.hidden = tab === 'figures' || selected === 'usage';
    unavailable = 0;
    if (selected === 'usage') {
      series = usage.filter(s => !agent || s.key === agent).slice(0, 32);
      chart();
      return;
    }
    const targets = relevantSources();
    if (!targets.length) {
      legend.replaceChildren();
      plot.replaceChildren();
      note.textContent = 'Artifact no longer available.';
      return;
    }
    if (!plot.childElementCount) note.textContent = 'Loading…';
    if (tab === 'figures') {
      const target = targets[0];
      try {
        const data = await ask('artifact', { key: target.owner, file: target.key });
        if (seq !== generation) return;
        if (data.clipped) throw new Error('Incomplete figure.');
        const image = await labFigure(data);
        if (seq === generation) {
          plot.replaceChildren(image);
          note.textContent = target.label;
        }
      } catch (e) {
        if (seq === generation) note.textContent = e.message;
      }
      return;
    }
    const results = await Promise.allSettled(
      targets.slice(0, 8).map(async s => {
        const id = JSON.stringify([s.key, s.revision, s.label]);
        if (cache.has(id)) return cache.get(id);
        const data = await ask('artifact', { key: s.owner, file: s.key });
        let rows: LabRow[];
        try {
          rows = labRows(data.text, /\.csv$/i.test(s.name));
        } catch {
          throw new Error(
            data.clipped
              ? 'Incomplete snapshot. Open the full dataset instead.'
              : 'Expected CSV with headers or JSON records.'
          );
        }
        const entry = {
          key: s.key,
          label: s.label,
          rows: rows.slice(-512),
          offset: (data.rowOffset || 0) + Math.max(0, rows.length - 512),
          clipped: data.clipped || rows.length > 512,
          ignored: s.ignored,
          omitted: s.omitted,
          conflicts: s.conflicts,
        };
        if (seq === generation) {
          cache.set(id, entry);
          if (cache.size > 24) cache.delete(cache.keys().next().value);
        }
        return entry;
      })
    );
    if (seq !== generation) return;
    series = results.flatMap(r => (r.status === 'fulfilled' ? [r.value] : []));
    legend.replaceChildren();
    plot.replaceChildren();
    unavailable = targets.length - series.length;
    if (!series.length) {
      note.textContent =
        results.find(r => r.status === 'rejected')?.reason?.message || 'Unable to read data.';
      return;
    }
    if (charts) chart();
    else if (selected === 'compare') {
      table({
        key: 'compare',
        label: 'Compare',
        rows: compareRows(series),
        clipped: series.some(s => s.clipped),
      });
    } else table(series[0]);
  }
  function close() {
    generation++;
    modal.hidden = true;
    stamp = '';
    selected = '';
    series = [];
    plot.replaceChildren();
    legend.replaceChildren();
    note.textContent = '';
  }
  function open(name: string, filter: string, key: string) {
    close();
    tab = name;
    agent = filter;
    selected = key;
    zoom = 1;
    disabled.clear();
    format = name === 'tables' ? 'table' : 'line';
    for (const option of style.options) option.selected = option.value === format;
    range.selectedIndex = 0;
    modal.hidden = false;
    refresh();
  }
  function reset() {
    close();
    stamp = '';
    cache.clear();
    sources = [];
    usage = [];
    field = '';
    agent = '';
  }
  function update(state) {
    if (state.id !== session) {
      reset();
      session = state.id;
    }
    const nodes = [...state.nodes, ...(state.contributions || [])];
    const label = n =>
      n.invocation
        ? n.title
        : [n.title, n.id, n.index == null ? '' : `#${n.index}`].filter(Boolean).join(' · ');
    sources = nodes.flatMap(n =>
      (n.artifacts || [])
        .filter(category)
        .map(f => ({ ...f, owner: n.key, label: `${label(n)} · ${f.name}`, group: category(f) }))
    );
    usage = nodes
      .map((n, i) => ({
        key: n.key,
        label: `${i + 1}. ${label(n)}`,
        rows: [{ tokens: n.tokens }],
        clipped: false,
      }))
      .filter(s => Object.values(s.rows[0]).some(Number.isFinite));
    if (!modal.hidden) refresh();
  }
  function refresh() {
    // Unrelated tool events and new agents must not reload the open chart.
    const relevant = relevantSources();
    const next = JSON.stringify(selected === 'usage' ? usage : relevant);
    if (next === stamp) return;
    stamp = next;
    void load();
  }
  metric.onchange = () => {
    field = metric.value;
    chart();
  };
  style.onchange = () => {
    format = style.value;
    tab = format === 'table' ? 'tables' : 'charts';
    void load();
  };
  range.onchange = () => {
    zoom = Number(range.value);
    chart();
  };
  return { update, reset, open, category, close, compare };
}
Object.assign(window, { piExperiments: createExperiments });
