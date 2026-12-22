// Colors of the national radar mosaic back to dBZ. No imports, so the push server uses it too.

// Echo intensity 0..1. The IEM N0Q mosaic colors each 0.5 dBZ step from -32 to +95 dBZ
// with a known palette (pyIEM's composite_n0q ramp), so a pixel maps back to an exact dBZ.
// Weak returns below 15 dBZ (clear air, insects, ground clutter) count as nothing; that
// palette draws them in pale greys and yellows that a hue guess would read as heavy.
// Colors not in that palette (single-site RIDGE products) fall back to a hue reading of
// the usual NWS scale.
const N0Q_HEX = '85718f85728f86738d87758b87768b887789897987897a878a7b858b7d848b7e848c7f828d81808d82808e837e8f847c8f857c90877b918879918979928b77938d759691539894579b975b9d9a60a09d64a3a068a5a36da8a671aaa976adac7ab0af7eb2b283b7b88cbabb90bdbe94bfc199c2c49dc4c7a2c7caa6cacdaaccd0afd2d4b4cfd2b4c9ccb4c6c9b4c3c7b4c0c4b4bdc1b4b9beb4b6bbb4b3b9b4b0b6b4adb3b4aab0b4a4abb4a0a8b49da5b49aa2b497a0b4949db4919ab4949bb59098b48c95b38892b2808cb07c89af7886ae7483ac7080ab6c7daa6779a96376a85f73a75b70a6576da44f67a24b64a14761a0435e9f415b9e4361a24568a6486faa4a76ae4d7db24f84b6518bbb5699c3599fc75ba6cb5eadcf60b4d462bbd865c2dc67c9e06ad0e46fd6e868d6d759d6b352d6a24bd69043d67e3cd66d35d65b11d51811d11710cd1710c81610c4160fbc150fb7140eb3140eaf130eab130da6120da2120d9e110c99110c95100c91100b880f0b840e0a800e0a7c0d0a770d09730c096f0c096b0b08660b08620a095e09327308467d085b88076f9207849d0698a806adb205c1bd05d6c704ead204ffe200ffd800ffd300ffce00ffc900ffc400ffc000ffbb00ffb600ffb100ffac00ffa700ffa200ff9900ff9400ff8f00ff8a00ff8500ff8000ff0000f80000f10000ea0000e30000d50000cd0000c60000bf0000b80000b10000aa0000a300009b00009400008d00007f0000780000710000fffffffff5ffffeaffffdfffffd4ffffc9ffffbeffffb3ffff9dffff92ffff75fffc6bfdf960faf656f7f34bf4f040f1ed36efea2bece720e9e10be3b200ffac00fca400f79b00f49300ef8800ea8300e87900e27200dd6900db05ecf005ebf005eaf005dde005dce005dbe005cdd005ccd004bdc004bcc004bbc004aeb004adb0049ea0049da0049ca0038e90038d90038c90037e80037d80036f70036e70036d70025f60025e60024f50024e50024d50023f40023e40023d40013030012f30012020011f20011e203a67b53a66b53a65b53a64b53a63b53a62b5';
const N0Q = new Map();
for (let i = 0; i < N0Q_HEX.length / 6; i++) N0Q.set(parseInt(N0Q_HEX.slice(i * 6, i * 6 + 6), 16), -32 + i * 0.5);
const N0Q_RGB = [...N0Q.keys()].map(k => [k >> 16, (k >> 8) & 255, k & 255, N0Q.get(k)]);
const K_PTS = [[15, 0.12], [20, 0.2], [30, 0.35], [40, 0.5], [50, 0.7], [55, 0.8], [60, 0.9], [65, 1]];
export function dbzToK(dbz) {
  if (!(dbz >= 15)) return 0;
  const pts = K_PTS;
  for (let i = 1; i < pts.length; i++) {
    if (dbz <= pts[i][0]) { const [a, ka] = pts[i - 1], [b, kb] = pts[i]; return ka + (kb - ka) * (dbz - a) / (b - a); }
  }
  return 1;
}
export function mosaicDbz(r, g, b) {
  const exact = N0Q.get((r << 16) | (g << 8) | b);
  if (exact !== undefined) return exact;
  let best = null, bd = 13;
  for (const [R, G, B, d] of N0Q_RGB) {
    const e = Math.abs(R - r) + Math.abs(G - g) + Math.abs(B - b);
    if (e < bd) { bd = e; best = d; }
  }
  return best;
}
// dBZ of a mosaic pixel, 0 when the color is not in the palette
const dCache = new Map();
export function dbzOf(r, g, b) {
  const key = (r << 16) | (g << 8) | b;
  let d = dCache.get(key);
  if (d === undefined) { d = mosaicDbz(r, g, b) ?? 0; dCache.set(key, d); }
  return d;
}
