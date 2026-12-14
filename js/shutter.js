// Six-blade camera shutter drawn in characters: used as the loading spinner and the clock's
// idle mark. rows x (2*rows+1) cells, since a character cell is about twice as tall as wide.

const cache = new Map();

export function shutter(rows, rotDeg = 15, ch = '%') {
  const rot = ((Math.round(rotDeg) % 60) + 60) % 60;
  const key = `${rows}|${rot}|${ch}`;
  if (cache.has(key)) return cache.get(key);
  const cols = rows * 2 + 1;
  const r = 0.38, g = rows > 11 ? 0.075 : 0.09, R = 1;
  const V = [];
  for (let k = 0; k < 6; k++) {
    const a = ((60 * k + rot) * Math.PI) / 180;
    V.push([r * Math.cos(a), r * Math.sin(a)]);
  }
  const rays = V.map((b, k) => {
    const a = V[(k + 5) % 6];
    const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy);
    return [b, dx / L, dy / L];
  });
  const inHex = (x, y) => V.every((b, k) => {
    const a = V[(k + 5) % 6];
    return (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]) >= 0;
  });
  const on = (x, y) => {
    if (x * x + y * y > R * R || inHex(x, y)) return false;
    for (const [p, ux, uy] of rays) {
      const t = (x - p[0]) * ux + (y - p[1]) * uy;
      if (t > -0.02 && Math.abs((x - p[0]) * uy - (y - p[1]) * ux) < g) return false;
    }
    return true;
  };
  const out = [];
  for (let i = 0; i < rows; i++) {
    let line = '';
    for (let j = 0; j < cols; j++) {
      let n = 0;
      for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) {
        const x = ((j + (b + 0.5) / 3) / cols) * 2 - 1;
        const y = -(((i + (a + 0.5) / 3) / rows) * 2 - 1);
        if (on(x, y)) n++;
      }
      line += n >= 5 ? ch : ' ';
    }
    out.push(line);
  }
  if (cache.size > 400) cache.clear();
  cache.set(key, out);
  return out;
}
