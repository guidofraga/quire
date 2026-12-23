#!/usr/bin/env python3
"""Hinted advances of the text faces, as the original app's page view sets them on screen
(FreeType's hinting): one `NAME.hint` per face, records of size*100 (u32), count (u32), then
(code point u16, advance in 1/64 px u16). Needs Pillow; run once when the fonts change."""
import os, struct
from PIL import ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
SIZES = [9.8, 10, 10.6667, 11.2, 11.3333, 11.9, 12, 12.2669, 12.2667, 12.6667, 12.88, 13.3333, 14, 16, 18.6667, 21.3333, 26.6667]
CHARS = [*range(0x20, 0x7F), *range(0xA0, 0x180), *range(0x370, 0x400), *range(0x2010, 0x2070), *range(0x2190, 0x2200), *range(0x2200, 0x2270)]
for family in ("Text", "Sans"):
    for style in ("Regular", "Italic", "Bold", "BoldItalic"):
        name = f"Quire{family}-{style}"
        out = bytearray()
        for size in SIZES:
            f = ImageFont.truetype(os.path.join(HERE, name + ".ttf"), size, layout_engine=ImageFont.Layout.BASIC)
            out += struct.pack(">II", round(size * 100), len(CHARS))
            for c in CHARS:
                out += struct.pack(">HH", c, min(65535, round(f.getlength(chr(c)) * 64)))
        open(os.path.join(HERE, name + ".hint"), "wb").write(out)
