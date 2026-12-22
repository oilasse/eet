// A small PNG reader for radar tiles: returns {w, h, px(i) -> 0xRRGGBB or -1 for transparent}.
// Handles grey, RGB, palette and alpha images at 1 to 8 bits. Interlaced files are refused.
export async function readPNG(buf) {
  const b = new Uint8Array(buf), v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length < 33 || v.getUint32(0) !== 0x89504e47) throw new Error('not a PNG');
  let w = 0, h = 0, depth = 0, type = 0, pal = null, trns = null;
  const parts = [];
  for (let p = 8; p + 8 <= b.length;) {
    const n = v.getUint32(p), name = String.fromCharCode(b[p + 4], b[p + 5], b[p + 6], b[p + 7]), d = b.subarray(p + 8, p + 8 + n);
    if (name === 'IHDR') {
      w = v.getUint32(p + 8); h = v.getUint32(p + 12); depth = d[8]; type = d[9];
      if (d[12]) throw new Error('interlaced PNG');
    } else if (name === 'PLTE') pal = d; else if (name === 'tRNS') trns = d; else if (name === 'IDAT') parts.push(d); else if (name === 'IEND') break;
    p += 12 + n;
  }
  const ch = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type];
  if (!ch || depth > 8 || (type === 3 && !pal) || w > 1024 || h > 1024) throw new Error('unsupported PNG');
  const raw = new Uint8Array(await new Response(new Blob(parts).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
  const bpp = Math.max(1, (ch * depth) >> 3), row = Math.ceil((w * ch * depth) / 8);
  if (raw.length < (row + 1) * h) throw new Error('short PNG');
  const out = new Uint8Array(row * h);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (row + 1)], s = y * (row + 1) + 1, o = y * row;
    for (let x = 0; x < row; x++) {
      const a = x >= bpp ? out[o + x - bpp] : 0, u = y ? out[o - row + x] : 0, c = x >= bpp && y ? out[o - row + x - bpp] : 0;
      let q = 0;
      if (f === 1) q = a; else if (f === 2) q = u; else if (f === 3) q = (a + u) >> 1;
      else if (f === 4) { const e = a + u - c, pa = Math.abs(e - a), pb = Math.abs(e - u), pc = Math.abs(e - c); q = pa <= pb && pa <= pc ? a : pb <= pc ? u : c; }
      out[o + x] = raw[s + x] + q;
    }
  }
  const max = (1 << depth) - 1;
  const key = trns && type === 0 ? (trns[0] << 8) | trns[1] : trns && type === 2 ? (trns[1] << 16) | (trns[3] << 8) | trns[5] : -1;
  return { w, h, px(i) {
    const y = (i / w) | 0, x = i - y * w;
    if (type === 3 || type === 0) {
      const bit = x * depth, k = (out[y * row + (bit >> 3)] >> (8 - depth - (bit & 7))) & max;
      if (type === 3) return trns && k < trns.length && trns[k] < 16 ? -1 : (pal[k * 3] << 16) | (pal[k * 3 + 1] << 8) | pal[k * 3 + 2];
      return k === key ? -1 : Math.round((k * 255) / max) * 0x10101;
    }
    const o = y * row + x * ch;
    if (type === 4) return out[o + 1] < 16 ? -1 : out[o] * 0x10101;
    const c = (out[o] << 16) | (out[o + 1] << 8) | out[o + 2];
    return (type === 6 && out[o + 3] < 16) || c === key ? -1 : c;
  } };
}
