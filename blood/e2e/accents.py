#!/usr/bin/env python3
"""Typing Portuguese on a Brazilian ABNT2 keyboard: dead keys, the Compose key, ç, AltGr and key
repeat, on drive.py's private X server (the layout is set there only).

    python3 -I blood/e2e/accents.py [--app PATH] [--out DIR] [br|nodeadkeys ...]
"""
import os
import subprocess
import sys
import tempfile
import time
import unicodedata

from Xlib import X, XK
from Xlib.ext import xtest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import drive  # noqa: E402
from drive import check, read_doc  # noqa: E402

XK.load_keysym_group("xkb")
TEXT = "ação, você, à noite, pinguim, São João, área², ü"
# combining mark: the dead key of `br`, and what follows Compose on `br nodeadkeys`
MARKS = {"\u0301": ("dead_acute", "'"), "\u0303": ("dead_tilde", "~"), "\u0302": ("dead_circumflex", "^"),
         "\u0300": ("dead_grave", "`"), "\u0308": ("dead_diaeresis", '"')}


class Brazilian(drive.Session):
    dead = True

    def env(self):
        env = super().env()
        env["LANG"] = "en_US.UTF-8"
        return env

    def __enter__(self):
        super().__enter__()
        cmd = ["setxkbmap", "-display", self.display, "br"]
        if not self.dead:
            cmd += ["-variant", "nodeadkeys", "-option", "compose:rwin"]
        subprocess.run(cmd, check=True, timeout=20)
        time.sleep(0.5)
        return self

    def stroke(self, keysym):
        """Presses what gives `keysym` on the layout, never remapping a key."""
        self.d._update_keymap(self.d.display.info.min_keycode,
                              self.d.display.info.max_keycode - self.d.display.info.min_keycode + 1)
        order = (0, 1, 4, 5, 2, 3)
        found = sorted(self.d.keysym_to_keycodes(keysym), key=lambda c: order.index(c[1]) if c[1] in order else 9)
        check(found, "the layout has no key for %#x" % keysym)
        code, level = found[0]
        mods = []
        if level in (2, 3, 4, 5):
            mods.append(self.d.keysym_to_keycode(XK.string_to_keysym("ISO_Level3_Shift")))
        if level in (1, 3, 5):
            mods.append(self.d.keysym_to_keycode(XK.XK_Shift_L))
        self._tap(code, mods)

    def type(self, text):
        for ch in text:
            parts = unicodedata.normalize("NFD", ch)
            if len(parts) == 2 and parts[1] in MARKS:
                dead, mark = MARKS[parts[1]]
                if self.dead:
                    self.stroke(XK.string_to_keysym(dead))
                else:
                    self.stroke(XK.string_to_keysym("Multi_key"))
                    self.stroke(ord(mark))
                self.stroke(ord(parts[0]))
            else:
                self.stroke(ord(ch))
        self.settle()

    def hold(self, ch, seconds):
        code = self.d.keysym_to_keycode(ord(ch))
        xtest.fake_input(self.d, X.KeyPress, code)
        self.d.sync()
        time.sleep(seconds)
        xtest.fake_input(self.d, X.KeyRelease, code)
        self.settle()


def formula(s):
    p = s.write_doc("f.quire", [])
    s.start(p)
    s.click(*drive.MATH)
    s.type("tensão:=5 MPa")
    s.key("Return")
    s.shot("formula")
    saved = drive.exprs(drive.saved_in(s, p))
    check(any(e.replace(" ", "").replace("'", "").startswith("tensão:=5") for e in saved), "formula %r" % saved)


def text_region(s):
    p = s.write_doc("x.quire", [])
    s.start(p)
    s.click(*drive.BLANK)
    s.type('"' + TEXT + " ")
    s.hold("x", 1.2)
    s.shot("text")
    s.click(*drive.OUTSIDE)
    regions = drive.saved_in(s, p)["regions"]
    got = str([r.get("text") for r in regions])
    check(TEXT in got, "text %s" % got)
    check("xxxx" in got, "key repeat %s" % got)


def table(s):
    p = s.write_doc("t.quire", [])
    s.start(p)
    s.key("k", ctrl=True)
    s.click(*drive.PALETTE_FIELD)
    s.type("table")
    s.key("Return")
    s.click(*drive.CELL_A1)
    s.type(TEXT)
    s.click(*drive.OUTSIDE)
    d = drive.saved_in(s, p)
    check(d["regions"][0]["rows"][0][0] == TEXT, "cell %r" % d["regions"][0]["rows"][0])


def note(s):
    p = s.write_doc("m.quire", [drive.math(1, "a := 1")])
    s.start(p)
    s.click(*s.region_at(0, 1))
    s.key("Escape")
    s.key("k", ctrl=True)
    s.click(*drive.PALETTE_FIELD)
    s.type("add note")
    s.key("Return")
    s.shot("box")
    s.type(TEXT)
    s.key("Return")
    s.shot("done")
    d = drive.saved_in(s, p)
    check(d["regions"][0].get("note") == TEXT, "note %r" % d["regions"][0].get("note"))


def find_box(s):
    s.start(s.write_doc("n.quire", []))
    s.key("f", ctrl=True)
    s.type(TEXT)
    s.shot("find")


def main():
    args = sys.argv[1:]
    opt = {"--app": os.path.join(HERE, "..", "build", "quire-app"), "--out": tempfile.mkdtemp(prefix="quire-accents-")}
    layouts = []
    while args:
        a = args.pop(0)
        if a in opt:
            opt[a] = args.pop(0)
        else:
            layouts.append(a)
    os.environ.pop("WAYLAND_DISPLAY", None)
    os.makedirs(opt["--out"], exist_ok=True)
    failures = 0
    for layout in layouts or ["br", "nodeadkeys"]:
        for f in (formula, text_region, table, note, find_box):
            name = "%s-%s" % (layout, f.__name__)
            try:
                with Brazilian(os.path.abspath(opt["--app"]), opt["--out"], name) as s:
                    s.dead = layout == "br"
                    if not s.dead:
                        subprocess.run(["setxkbmap", "-display", s.display, "br", "-variant", "nodeadkeys",
                                        "-option", "compose:rwin"], check=True, timeout=20)
                        time.sleep(0.5)
                    f(s)
                print("PASS " + name, flush=True)
            except Exception as e:  # noqa: BLE001
                failures += 1
                print("FAIL %s: %s" % (name, str(e)[:300]), flush=True)
    print("pictures in", opt["--out"])
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
