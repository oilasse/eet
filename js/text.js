// Text layout primitives. A "line" is an array of segments {t, c, a}:
// t = text, c = CSS class, a = action string fired when the segment is clicked.

export const seg = (t, c = '', a = '') => ({ t: String(t ?? ''), c, a });

// Build a line from strings and segments.
export const L = (...parts) => parts.map(p => (typeof p === 'object' && p !== null && 't' in p ? p : seg(p)));

export const blank = () => [seg('')];

export function len(line) {
  let n = 0;
  for (const s of line) n += s.t.length;
  return n;
}

// Keep only printable 7-bit ASCII.
export function ascii(s) {
  return String(s ?? '')
    .replace(/[‘’]/g, "'").replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-').replace(/…/g, '...').replace(/°/g, '')
    .replace(/ /g, ' ').replace(/\t/g, '    ')
    .normalize('NFKD').replace(/[^\x20-\x7E\n]/g, '');
}

// Truncate or pad a line to exactly w columns.
export function fit(line, w, align = 'l') {
  const out = [];
  let n = 0;
  for (const s of line) {
    if (n >= w) break;
    const t = s.t.slice(0, w - n);
    if (t) out.push({ ...s, t });
    n += t.length;
  }
  if (n < w) {
    const pad = seg(' '.repeat(w - n));
    if (align === 'r') out.unshift(pad);
    else out.push(pad);
  }
  return out;
}

// Greedy word wrap. Leading indentation of each paragraph line is kept and
// continuation lines are indented to match.
export function wrap(text, w, c = '', a = '') {
  const out = [];
  w = Math.max(4, w);
  for (const raw of ascii(text).split('\n')) {
    if (!raw.trim()) { out.push([seg('', c, a)]); continue; }
    const indent = raw.match(/^ */)[0].slice(0, Math.floor(w / 2));
    const words = raw.trim().split(/ +/);
    let cur = indent;
    for (let word of words) {
      while (word.length > w - indent.length) {
        if (cur.trim()) { out.push([seg(cur, c, a)]); cur = indent; }
        out.push([seg(indent + word.slice(0, w - indent.length), c, a)]);
        word = word.slice(w - indent.length);
      }
      if (!word) continue;
      if (cur.trim() && cur.length + 1 + word.length > w) {
        out.push([seg(cur, c, a)]);
        cur = indent + word;
      } else {
        cur = cur.trim() ? `${cur} ${word}` : indent + word;
      }
    }
    if (cur.trim()) out.push([seg(cur, c, a)]);
  }
  return out;
}

// Wrap a label/value pair: "Label      value..." with the value column aligned.
export function kv(label, value, labelW, w, vc = '') {
  const lines = wrap(value, w - labelW, vc);
  return lines.map((ln, i) => [seg(i === 0 ? label.padEnd(labelW) : ' '.repeat(labelW), 'mid'), ...ln]);
}

export function btn(label, act, active = false, cls = 'btn') {
  return seg(`[ ${label} ]`, active ? 'inv' : cls, act);
}

// Pack segments (usually buttons) into lines no wider than w.
export function flow(items, w, gap = 1) {
  const lines = [];
  let cur = [];
  let n = 0;
  for (const it of items) {
    const l = it.t.length;
    if (n && n + gap + l > w) { lines.push(cur); cur = []; n = 0; }
    if (n) { cur.push(seg(' '.repeat(gap))); n += gap; }
    cur.push(it);
    n += l;
  }
  if (cur.length) lines.push(cur);
  return lines;
}

// ASCII table with +---+ borders.
//   cols: [{h, w, align, flex, min}]  (one column may be flex: it takes the remaining width)
//   rows: [{cells: [cell...], a, c}] or {span: text|lines, a, c} or {rule: true}
//   cell: string, or array of [text, cls] pairs (each becomes its own wrapped line group)
export function table(cols, rows, w, { header = true } = {}) {
  const n = cols.length;
  const fixed = cols.reduce((s, c) => s + (c.flex ? 0 : c.w), 0);
  const avail = w - fixed - (3 * n + 1);
  const widths = cols.map(c => (c.flex ? Math.max(c.min || 4, avail) : c.w));
  const inner = widths.reduce((s, x) => s + x, 0) + 3 * (n - 1);
  const B = 'line';
  const rule = () => [seg('+' + widths.map(x => '-'.repeat(x + 2)).join('+') + '+', B)];
  const out = [rule()];
  const rowLines = (cells, c = '', a = '') => {
    const blocks = cells.map((cell, i) => {
      const parts = Array.isArray(cell) ? cell : [[cell, c]];
      const lines = [];
      for (const [t, pc] of parts) lines.push(...wrap(t, widths[i], pc ?? c, a));
      return lines.length ? lines : [[seg('', c, a)]];
    });
    const h = Math.max(...blocks.map(b => b.length));
    for (let r = 0; r < h; r++) {
      const line = [seg('| ', B, a)];
      blocks.forEach((b, i) => {
        const cell = b[r] || [seg('', c, a)];
        line.push(...fit(cell, widths[i], cols[i].align).map(s => ({ ...s, a: s.a || a })));
        line.push(seg(i < n - 1 ? ' | ' : ' |', B, a));
      });
      out.push(line);
    }
  };
  if (header) {
    rowLines(cols.map(c => c.h), 'mid');
    out.push(rule());
  }
  for (const row of rows) {
    if (row.rule) { out.push(rule()); continue; }
    if (row.span != null) {
      const lines = typeof row.span === 'string' ? wrap(row.span, inner, row.c || '', row.a || '') : row.span;
      for (const ln of lines) out.push([seg('| ', B), ...fit(ln, inner), seg(' |', B)]);
      continue;
    }
    rowLines(row.cells, row.c || '', row.a || '');
  }
  out.push(rule());
  return out;
}
