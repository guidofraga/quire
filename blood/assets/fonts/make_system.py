#!/usr/bin/env python3
"""The system sans the original's page view falls back to (Noto Sans, SIL OFL), as four static
faces `System-*.ttf`, instanced from the variable fonts and cut to the characters documents use.
Usage: make_system.py [folder of NotoSans[wght].ttf]. Run when those change."""
import os, struct, sys

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = sys.argv[1] if len(sys.argv) > 1 else "/usr/share/fonts/google-noto-vf"
CHARS = [*range(0x20, 0x7F), *range(0xA0, 0x250), *range(0x370, 0x400), *range(0x2000, 0x2070),
         *range(0x2070, 0x20D0), *range(0x2100, 0x2200), *range(0x2200, 0x2300), *range(0x25A0, 0x2600)]
u16 = lambda d, o: struct.unpack_from(">H", d, o)[0]
s16 = lambda d, o: struct.unpack_from(">h", d, o)[0]
u32 = lambda d, o: struct.unpack_from(">I", d, o)[0]
f2 = lambda d, o: s16(d, o) / 16384

def tables(d):
    return {d[12 + 16 * i:16 + 16 * i].decode(): d[u32(d, 20 + 16 * i):u32(d, 20 + 16 * i) + u32(d, 24 + 16 * i)]
            for i in range(u16(d, 4))}

def cmap_of(c):
    out = {}
    for i in range(u16(c, 2)):
        o = u32(c, 8 + 8 * i)
        if u16(c, o) == 4:
            n = u16(c, o + 6) // 2
            for s in range(n):
                end, start = u16(c, o + 14 + 2 * s), u16(c, o + 16 + 2 * n + 2 * s)
                delta, at = u16(c, o + 16 + 4 * n + 2 * s), o + 16 + 6 * n + 2 * s
                ro = u16(c, at)
                for ch in range(start, min(end, 0xFFFE) + 1):
                    g = (ch + delta) & 0xFFFF if ro == 0 else u16(c, at + ro + 2 * (ch - start))
                    if ro and g: g = (g + delta) & 0xFFFF
                    if g: out.setdefault(ch, g)
    return out

def position(t, weight):
    f = t["fvar"]
    at, size = u16(f, 4), u16(f, 10)
    pos = []
    for a in range(u16(f, 8)):
        o = at + a * size
        lo, df, hi = (struct.unpack_from(">i", f, o + 4 + 4 * k)[0] / 65536 for k in range(3))
        v = weight if f[o:o + 4] == b"wght" else df
        v = max(lo, min(hi, v))
        pos.append(0 if v == df else (v - df) / (df - lo) if v < df else (v - df) / (hi - df))
    if "avar" in t:
        a, o = t["avar"], 8
        for i in range(len(pos)):
            n = u16(a, o); o += 2
            m = [(f2(a, o + 4 * k), f2(a, o + 4 * k + 2)) for k in range(n)]; o += 4 * n
            for (x0, y0), (x1, y1) in zip(m, m[1:]):
                if x0 <= pos[i] <= x1:
                    pos[i] = y0 if x1 == x0 else y0 + (y1 - y0) * (pos[i] - x0) / (x1 - x0)
                    break
    return pos

def packed_points(d, o):
    n = d[o]; o += 1
    if n & 0x80: n = ((n & 0x7F) << 8) | d[o]; o += 1
    if n == 0: return None, o
    pts, last = [], 0
    while len(pts) < n:
        c = d[o]; o += 1
        for _ in range((c & 0x7F) + 1):
            if c & 0x80: last += u16(d, o); o += 2
            else: last += d[o]; o += 1
            pts.append(last)
    return pts, o

def packed_deltas(d, o, n):
    out = []
    while len(out) < n:
        c = d[o]; o += 1
        for _ in range((c & 0x3F) + 1):
            if c & 0x80: out.append(0)
            elif c & 0x40: out.append(s16(d, o)); o += 2
            else: out.append(struct.unpack_from(">b", d, o)[0]); o += 1
    return out, o

def iup(coords, deltas, ends):
    """Deltas for the points a tuple leaves out, from their neighbours on the contour."""
    out, start = list(deltas), 0
    for end in ends:
        idx = [i for i in range(start, end + 1) if deltas[i] is not None]
        for i in range(start, end + 1):
            if deltas[i] is not None: continue
            if not idx: out[i] = (0, 0); continue
            p = max((j for j in idx if j < i), default=idx[-1])
            n = min((j for j in idx if j > i), default=idx[0])
            r = []
            for k in range(2):
                c, a, b, da, db = coords[i][k], coords[p][k], coords[n][k], deltas[p][k], deltas[n][k]
                if a == b: r.append(da if da == db else 0); continue
                if a > b: a, b, da, db = b, a, db, da
                r.append(da if c <= a else db if c >= b else da + (db - da) * (c - a) / (b - a))
            out[i] = tuple(r)
        start = end + 1
    return out

def variations(t, gid, coords, ends, pos):
    """The summed deltas of glyph `gid` at `pos`, one (dx, dy) per point, phantoms included."""
    total = [[0.0, 0.0] for _ in coords]
    g = t["gvar"]
    axes, shared_n, shared_at, count, flags, data_at = u16(g, 4), u16(g, 6), u32(g, 8), u16(g, 12), u16(g, 14), u32(g, 16)
    if flags & 1: a, b = u32(g, 20 + 4 * gid), u32(g, 24 + 4 * gid)
    else: a, b = 2 * u16(g, 20 + 2 * gid), 2 * u16(g, 22 + 2 * gid)
    if a == b: return total
    d = g[data_at + a:data_at + b]
    tuples, head, at = u16(d, 0), 4, u16(d, 2)
    shared_pts = None
    if tuples & 0x8000: shared_pts, at = packed_points(d, at)
    for _ in range(tuples & 0xFFF):
        size, index = u16(d, head), u16(d, head + 2); head += 4
        if index & 0x8000: peak = [f2(d, head + 2 * i) for i in range(axes)]; head += 2 * axes
        else: peak = [f2(g, shared_at + (index & 0xFFF) * axes * 2 + 2 * i) for i in range(axes)]
        lo = hi = None
        if index & 0x4000:
            lo = [f2(d, head + 2 * i) for i in range(axes)]; head += 2 * axes
            hi = [f2(d, head + 2 * i) for i in range(axes)]; head += 2 * axes
        k = 1.0
        for i, p in enumerate(peak):
            v = pos[i]
            if p == 0 or v == p: continue
            l, h = (lo[i], hi[i]) if lo else (min(p, 0), max(p, 0))
            if v <= l or v >= h: k = 0; break
            k *= (v - l) / (p - l) if v < p else (h - v) / (h - p)
        o, at = at, at + size
        if k == 0: continue
        pts = shared_pts
        if index & 0x2000: pts, o = packed_points(d, o)
        n = len(coords) if pts is None else len(pts)
        xs, o = packed_deltas(d, o, n)
        ys, o = packed_deltas(d, o, n)
        delta = [None] * len(coords)
        for j, p in enumerate(range(n) if pts is None else pts):
            if p < len(coords): delta[p] = (xs[j], ys[j])
        delta = iup(coords, delta, ends)
        for i, v in enumerate(delta):
            if v: total[i][0] += k * v[0]; total[i][1] += k * v[1]
    return total

def instance(path, weight, out_path):
    t = tables(open(path, "rb").read())
    pos = position(t, weight)
    long_loca = s16(t["head"], 50) == 1
    loca = lambda g: u32(t["loca"], 4 * g) if long_loca else 2 * u16(t["loca"], 2 * g)
    metrics = u16(t["hhea"], 34)
    hm = lambda g: (u16(t["hmtx"], 4 * min(g, metrics - 1)),
                    s16(t["hmtx"], 4 * g + 2) if g < metrics else s16(t["hmtx"], 4 * metrics + 2 * (g - metrics)))
    cmap = {c: g for c, g in cmap_of(t["cmap"]).items() if c in set(CHARS)}
    new, order, done = {0: 0}, [0], {}
    def take(g):
        if g not in new: new[g] = len(order); order.append(g)
        return new[g]
    for c in sorted(cmap): take(cmap[c])

    def build(gid):
        data = t["glyf"][loca(gid):loca(gid + 1)]
        adv = hm(gid)[0]
        nc = s16(data, 0) if data else 0
        if nc >= 0:
            coords, ends, on = [], [], []
            if data:
                ends = [u16(data, 10 + 2 * i) for i in range(nc)]
                npts = ends[-1] + 1 if ends else 0
                o = 12 + 2 * nc + u16(data, 10 + 2 * nc)
                flags = []
                while len(flags) < npts:
                    f = data[o]; o += 1
                    flags.append(f)
                    if f & 8: flags += [f] * data[o]; o += 1
                axes = []
                for short, same in ((2, 16), (4, 32)):
                    v, vals = 0, []
                    for f in flags:
                        if f & short: v += data[o] if f & same else -data[o]; o += 1
                        elif not f & same: v += s16(data, o); o += 2
                        vals.append(v)
                    axes.append(vals)
                coords, on = list(zip(*axes)), [f & 1 for f in flags]
            points = list(coords) + [(0, 0), (adv, 0), (0, 0), (0, 0)]
            d = variations(t, gid, points, ends, pos)
            adv = round(adv + d[len(coords) + 1][0] - d[len(coords)][0])
            pts = [(round(x + d[i][0] - d[len(coords)][0]), round(y + d[i][1])) for i, (x, y) in enumerate(coords)]
            done[gid] = (adv, pts)
            if not pts: return b"", adv, 0
            xs, ys = [p[0] for p in pts], [p[1] for p in pts]
            out = struct.pack(">hhhhh", nc, min(xs), min(ys), max(xs), max(ys))
            out += b"".join(struct.pack(">H", e) for e in ends) + b"\0\0" + bytes(on)
            px = py = 0
            for x, _ in pts: out += struct.pack(">h", x - px); px = x
            for _, y in pts: out += struct.pack(">h", y - py); py = y
            return out, adv, min(xs)
        parts, o = [], 10
        while True:
            flags, child = u16(data, o), u16(data, o + 2); o += 4
            if flags & 1: a, b = struct.unpack_from(">hh", data, o); o += 4
            else: a, b = struct.unpack_from(">bb", data, o); o += 2
            extra = 2 if flags & 8 else 4 if flags & 64 else 8 if flags & 128 else 0
            parts.append([flags, child, a, b, data[o:o + extra]]); o += extra
            if not flags & 32: break
        points = [(p[2], p[3]) for p in parts] + [(0, 0), (adv, 0), (0, 0), (0, 0)]
        d = variations(t, gid, points, [], pos) if True else None
        n = len(parts)
        adv = round(adv + d[n + 1][0] - d[n][0])
        out, pts = b"", []
        for i, (flags, child, a, b, extra) in enumerate(parts):
            x, y = (round(a + d[i][0]), round(b + d[i][1])) if flags & 2 else (a, b)
            if child not in done: build(child)
            pts += [(px + x, py + y) for px, py in done[child][1]]
            more = 32 if i + 1 < n else 0
            out += struct.pack(">HHhh", (flags & (2 | 4 | 8 | 64 | 128 | 512 | 1024)) | 1 | more, take(child), x, y) + extra
        done[gid] = (adv, pts)
        xs, ys = [p[0] for p in pts] or [0], [p[1] for p in pts] or [0]
        return struct.pack(">hhhhh", -1, min(xs), min(ys), max(xs), max(ys)) + out, adv, min(xs)

    glyf, locas, hmtx, i = b"", [0], b"", 0
    while i < len(order):
        data, adv, lsb = build(order[i])
        data += b"\0" * (-len(data) % 4)
        glyf += data
        locas.append(len(glyf))
        hmtx += struct.pack(">Hh", max(0, adv), lsb)
        i += 1
    codes = sorted(cmap)
    segs = []
    for c in codes:
        g = new[cmap[c]]
        if segs and c == segs[-1][1] + 1 and g - c == segs[-1][2]: segs[-1][1] = c
        else: segs.append([c, c, g - c])
    segs.append([0xFFFF, 0xFFFF, 1])
    n = len(segs)
    body = (b"".join(struct.pack(">H", s[1]) for s in segs) + b"\0\0" + b"".join(struct.pack(">H", s[0]) for s in segs)
            + b"".join(struct.pack(">H", s[2] & 0xFFFF) for s in segs) + b"\0\0" * n)
    sub = struct.pack(">HHHHHHH", 4, 14 + len(body), 0, 2 * n, 0, 0, 0) + body
    head = t["head"][:50] + struct.pack(">h", 1) + t["head"][52:]
    hhea = t["hhea"][:34] + struct.pack(">H", len(order))
    maxp = t["maxp"][:4] + struct.pack(">H", len(order)) + t["maxp"][6:]
    out = {"cmap": struct.pack(">HHHHI", 0, 1, 3, 1, 12) + sub, "glyf": glyf, "head": head, "hhea": hhea,
           "hmtx": hmtx, "loca": b"".join(struct.pack(">I", v) for v in locas), "maxp": maxp}
    offset = 12 + 16 * len(out)
    file = struct.pack(">IHHHH", 0x10000, len(out), 64, 2, len(out) * 16 - 64)
    for tag, data in out.items():
        file += struct.pack(">4sIII", tag.encode(), 0, offset, len(data))
        offset += len(data) + (-len(data) % 4)
    for data in out.values(): file += data + b"\0" * (-len(data) % 4)
    open(out_path, "wb").write(file)

for style, italic, weight in (("Regular", "", 400), ("Italic", "-Italic", 400), ("Bold", "", 700), ("BoldItalic", "-Italic", 700)):
    instance(os.path.join(SRC, f"NotoSans{italic}[wght].ttf"), weight, os.path.join(HERE, f"System-{style}.ttf"))
