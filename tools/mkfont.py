#!/usr/bin/env python3
"""Rebuild vendor/fonts/DejaVuSansMono.woff2: the same character set as before, plus 256
solid "octant" glyphs at U+E000-U+E0FF (2 columns x 4 rows of sub-cells, bit = row*2 + col)
used by the shutter logo.

Usage: tools/mkfont.py /path/to/DejaVuSansMono.ttf
Needs: pip install fonttools brotli
"""
import os, sys, tempfile
from fontTools.ttLib import TTFont
from fontTools import subset
sys.path.insert(0, os.path.dirname(__file__))
from octants import add

here = os.path.dirname(os.path.abspath(__file__))
dst = os.path.join(here, '..', 'vendor', 'fonts', 'DejaVuSansMono.woff2')
keep = sorted(cp for cp in TTFont(dst).getBestCmap() if not 0xE000 <= cp <= 0xE0FF)
tmp = os.path.join(tempfile.mkdtemp(), 'mono.ttf')
add(sys.argv[1], tmp)
f = TTFont(tmp)
opts = subset.Options()
opts.flavor = 'woff2'
opts.layout_features = ['*']
opts.name_IDs = ['*']
opts.notdef_outline = True
s = subset.Subsetter(opts)
s.populate(unicodes=keep + list(range(0xE000, 0xE100)))
s.subset(f)
f.flavor = 'woff2'
f.save(dst)
print('wrote', dst, os.path.getsize(dst), 'bytes,', len(keep), '+ 256 glyphs')
