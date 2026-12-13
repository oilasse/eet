// Strict character grid. The whole screen is rows x cols cells; each cell holds one
// character, a CSS class and an optional click action. Rows are rendered as runs of
// identical class/action, and only rows whose HTML changed are written to the DOM.

import { fit } from './text.js?v=2026121301';

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
const esc = s => s.replace(/[&<>"]/g, c => ESC[c]);

export class Grid {
  constructor(rows, cols) {
    this.rows = rows;
    this.cols = cols;
    this.ch = [];
    this.cl = [];
    this.ac = [];
    for (let r = 0; r < rows; r++) {
      this.ch.push(new Array(cols).fill(' '));
      this.cl.push(new Array(cols).fill(''));
      this.ac.push(new Array(cols).fill(''));
    }
  }

  put(r, c, text, cls = '', act = '') {
    if (r < 0 || r >= this.rows) return;
    const row = this.ch[r];
    for (let i = 0; i < text.length; i++) {
      const x = c + i;
      if (x < 0 || x >= this.cols) continue;
      row[x] = text[i];
      this.cl[r][x] = cls;
      this.ac[r][x] = act;
    }
  }

  // set class only (used for overlays such as inverse highlights)
  paint(r, c, w, cls) {
    if (r < 0 || r >= this.rows) return;
    for (let x = Math.max(0, c); x < Math.min(this.cols, c + w); x++) this.cl[r][x] = cls;
  }

  line(r, c, segs, w, align = 'l') {
    let x = c;
    for (const s of fit(segs, w, align)) {
      this.put(r, x, s.t, s.c, s.a);
      x += s.t.length;
    }
  }

  hline(r, c, w, cls = 'line', ends = '+') {
    this.put(r, c, ends + '-'.repeat(Math.max(0, w - 2)) + ends, cls);
  }

  vline(r, c, h, cls = 'line') {
    for (let i = 0; i < h; i++) this.put(r + i, c, '|', cls);
  }

  box(r, c, h, w, cls = 'line') {
    this.hline(r, c, w, cls);
    this.hline(r + h - 1, c, w, cls);
    this.vline(r + 1, c, h - 2, cls);
    this.vline(r + 1, c + w - 1, h - 2, cls);
  }

  rowHTML(r) {
    const ch = this.ch[r], cl = this.cl[r], ac = this.ac[r];
    let html = '';
    let i = 0;
    while (i < this.cols) {
      const c = cl[i], a = ac[i];
      let j = i;
      let text = '';
      while (j < this.cols && cl[j] === c && ac[j] === a) text += ch[j++];
      const t = esc(text);
      if (!c && !a) html += t;
      else html += `<span${c ? ` class="${c}"` : ''}${a ? ` data-a="${esc(a)}"` : ''}>${t}</span>`;
      i = j;
    }
    return html;
  }
}

export class Screen {
  constructor(el) {
    this.el = el;
    this.rowsEl = [];
    this.prev = [];
  }

  resize(rows) {
    this.el.textContent = '';
    this.rowsEl = [];
    this.prev = [];
    for (let r = 0; r < rows; r++) {
      const d = document.createElement('div');
      d.className = 'r';
      this.el.appendChild(d);
      this.rowsEl.push(d);
      this.prev.push(null);
    }
  }

  draw(grid) {
    for (let r = 0; r < grid.rows; r++) {
      const h = grid.rowHTML(r);
      if (h !== this.prev[r]) {
        this.rowsEl[r].innerHTML = h;
        this.prev[r] = h;
      }
    }
  }
}
