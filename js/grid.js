// Strict character grid. The whole screen is rows x cols cells; each cell holds one
// character, a CSS class and an optional click action. Rows are rendered as runs of
// identical class/action, and only rows whose HTML changed are written to the DOM.

import { fit } from './text.js?v=202612160127';

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
const esc = s => s.replace(/[&<>"]/g, c => ESC[c]);

export class Grid {
  constructor(rows, cols) {
    this.rows = rows;
    this.cols = cols;
    this.ch = [];
    this.cl = [];
    this.ac = [];
    this.rules = [];          // thin drawn lines, positioned on cell centers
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

  // Lines are drawn as thin rules through the middle of the cells they occupy,
  // so the cells themselves stay blank.
  hline(r, c, w) { this.rules.push(['h', r, c, w]); }
  vline(r, c, h) { this.rules.push(['v', r, c, h]); }
  box(r, c, h, w) { this.rules.push(['b', r, c, h, w]); }
  // box with a title in its top edge: the top rule stops either side of the text
  titledBox(r, c, h, w, title, cls = 'mid') {
    this.rules.push(['bt', r, c, h, w]);
    const t = ` ${title} `;
    this.hline(r, c, 3);
    this.hline(r, c + 2 + t.length, w - 2 - t.length);
    this.put(r, c + 2, t, cls);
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
  constructor(el, rulesEl) {
    this.el = el;
    this.rulesEl = rulesEl;
    this.rowsEl = [];
    this.prev = [];
    this.prevRules = '';
    this.cw = 10;
    this.lh = 20;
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

  drawRules(rules) {
    const key = JSON.stringify(rules) + this.cw + this.lh;
    if (key === this.prevRules) return;
    this.prevRules = key;
    const { cw, lh } = this;
    const X = c => Math.round((c + 0.5) * cw), Y = r => Math.round((r + 0.5) * lh);
    this.rulesEl.innerHTML = rules.map(([t, r, c, a, b]) => {
      if (t === 'h') return `<i class="rh" style="left:${X(c)}px;top:${Y(r)}px;width:${X(c + a - 1) - X(c)}px"></i>`;
      if (t === 'bt') return `<i class="rb" style="left:${X(c)}px;top:${Y(r)}px;width:${X(c + b - 1) - X(c)}px;height:${Y(r + a - 1) - Y(r)}px;border-top-color:transparent"></i>`;
      if (t === 'v') return `<i class="rv" style="left:${X(c)}px;top:${Y(r) - Math.round(lh / 2)}px;height:${a * lh}px"></i>`;
      return `<i class="rb" style="left:${X(c)}px;top:${Y(r)}px;width:${X(c + b - 1) - X(c)}px;height:${Y(r + a - 1) - Y(r)}px"></i>`;
    }).join('');
  }

  draw(grid) {
    this.drawRules(grid.rules);
    for (let r = 0; r < grid.rows; r++) {
      const h = grid.rowHTML(r);
      if (h !== this.prev[r]) {
        this.rowsEl[r].innerHTML = h;
        this.prev[r] = h;
      }
    }
  }
}
