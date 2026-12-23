#!/usr/bin/env python3
"""A WebP picture in the built app: shown on the page, and in the PDF and the Word file.

    python3 -I blood/e2e/webp.py --app PATH --out DIR
"""
import base64
import os
import sys
import zipfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import drive
from drive import check

# 120x80, lossy with alpha: red on the left, green on the right, fading towards the bottom
PICTURE = "UklGRsAAAABXRUJQVlA4WAoAAAAQAAAAdwAATwAAQUxQSBsAAAABuYzof0BNAAKM/qFJ4FsREzABCq7p/rv/ghAAVlA4IH4AAADQBgCdASp4AFAAPm02mEkkIqKhJNK4AIANiWcA1fEANAB8gAAHhkYSUTHZOxeLAj7YHa/Xk4SzFtO3uzWVcgAA/u3O39B2Lra5f/uDj2BfYF/NBuKv/rT//N8n/6b911/+b5P/025s2DN05AhGFUXwTsxWdY7SAxJjarUAAAA="


def webp_word(s):
    out, _ = run(s, "docx", drive.EXPORT_WORD)
    with zipfile.ZipFile(out) as z:
        media = [z.read(n) for n in z.namelist() if n.startswith("word/media/")]
    check(len(media) == 1 and media[0][1:4] == b"PNG", "the Word file holds %r" % [m[:4] for m in media])
    size = (int.from_bytes(media[0][16:20], "big"), int.from_bytes(media[0][20:24], "big"))
    check(size == (120, 80), "the picture in Word is %r" % (size,))
    return "a 120x80 PNG in the Word file"


def webp_pdf(s):
    out, data = run(s, "pdf", drive.EXPORT_PDF)
    check(b"/Subtype /Image" in data or b"/Subtype/Image" in data, "no picture in the PDF")
    return "a picture in the PDF"


def run(s, ext, item):
    p = s.write_doc("x.quire", [{"id": "i1", "kind": "image", "at": [40, 40], "size": [240, 160], "src": "assets/p.webp"}])
    os.makedirs(os.path.join(p, "assets"), exist_ok=True)
    with open(os.path.join(p, "assets", "p.webp"), "wb") as f:
        f.write(base64.b64decode(PICTURE))
    s.start(p)
    s.settle(1.0)
    s.shot("shown")
    s.click(*drive.MENUS["file"])
    s.click(*item)
    out = s.path("out." + ext)
    s.key("a", ctrl=True)
    s.type(out)
    s.key("Return")
    s.must_live("export")
    s.settle(2)
    with open(out, "rb") as f:
        return out, f.read()


if __name__ == "__main__":
    drive.SCENARIOS.clear()
    drive.scenario(webp_word)
    drive.scenario(webp_pdf)
    sys.exit(drive.main())
