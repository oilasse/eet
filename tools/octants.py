# Add 256 "octant" glyphs (2 columns x 4 rows of solid sub-cells) to DejaVu Sans Mono at
# U+E000 + bits, bit = row*2 + col (row 0 at top). Each glyph fills the full 1.3em line box
# so rows tile with no gaps.
import sys
from fontTools.ttLib import TTFont
from fontTools.pens.ttGlyphPen import TTGlyphPen
LINE = 1.3
def add(src, out):
    m = TTFont(src)
    adv = m['hmtx'][m.getBestCmap()[ord('A')]][0]
    upm = m['head'].unitsPerEm
    asc, desc = m['hhea'].ascent, m['hhea'].descent
    box = LINE * upm
    half = (box - (asc - desc)) / 2
    top, bot = asc + half, desc - half
    cw, rh = adv / 2, (top - bot) / 4
    glyf, hmtx = m['glyf'], m['hmtx']
    for bits in range(256):
        pen = TTGlyphPen(None)
        for b in range(8):
            if not bits >> b & 1: continue
            r, c = divmod(b, 2)
            x0, x1 = round(c * cw), round((c + 1) * cw)
            y1, y0 = round(top - r * rh), round(top - (r + 1) * rh)
            pen.moveTo((x0, y0)); pen.lineTo((x0, y1)); pen.lineTo((x1, y1)); pen.lineTo((x1, y0)); pen.closePath()
        name = f'oct{bits:02X}'
        glyf[name] = pen.glyph()
        hmtx[name] = (adv, 0)
        for t in m['cmap'].tables:
            if t.isUnicode(): t.cmap[0xE000 + bits] = name
    m.setGlyphOrder(list(glyf.glyphOrder))
    m.save(out)
if __name__ == '__main__':
    add(sys.argv[1], sys.argv[2])
