#!/usr/bin/env python3
"""store.ts by keys: Ctrl+A then Delete, and Ctrl+Enter's page break at the insertion point.

    python3 -I blood/e2e/store1.py --app PATH [--out DIR] [SCENARIO...]
"""
import os
import subprocess
import sys
import time

from Xlib import X, XK
from Xlib.ext import xtest

XK.load_keysym_group("xkb")

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import drive
from drive import check, math, read_doc, scenario


def ys(s, p):
    s.key("s", ctrl=True)
    return [r["at"][1] for r in read_doc(p)["regions"]]


@scenario
def store1_select_all_delete_undo(s):
    """Ctrl+A, Delete, then one undo brings both lines back where they were."""
    p = s.write_doc("s.quire", [math(0, "a := 2", 0, 0), math(1, "b := 3", 0, 90)])
    s.start(p)
    s.shot("open")
    s.key("a", ctrl=True)
    s.key("Delete")
    s.shot("deleted")
    check(ys(s, p) == [], "not deleted: %r" % ys(s, p))
    s.key("z", ctrl=True)
    s.shot("undone")
    check(ys(s, p) == [0, 90], "undo: %r" % ys(s, p))


@scenario
def store1_page_break_at_insertion_point(s):
    """Ctrl+Enter on empty paper puts a page break there and moves the line below it down."""
    p = s.write_doc("b.quire", [math(0, "a := 2", 0, 0), math(1, "b := 3", 0, 54)])
    s.start(p)
    s.click(300, 100)
    s.key("Return", ctrl=True)
    s.shot("broken")
    s.key("s", ctrl=True)
    r = read_doc(p)["regions"]
    br = [x for x in r if x.get("kind") == "pagebreak"]
    check(len(br) == 1, "no page break: %r" % r)
    y = br[0]["at"][1]
    check(0 < y < 90, "break not at the point: %r" % r)
    below = [x for x in r if x.get("expr", "").startswith("b")][0]
    check(below["at"][1] >= y + 18, "line below not clear of the break: %r" % r)


def burst(s, at, text, gap=0.0):
    """A click and what follows it with no pause at all: nothing may be lost on the way."""
    s.move(*at)
    time.sleep(0.2)
    xtest.fake_input(s.d, X.ButtonPress, 1)
    xtest.fake_input(s.d, X.ButtonRelease, 1)
    for ch in text:
        code, shift = s._code(XK.XK_Return if ch == "\r" else ord(ch))
        mods = [s.d.keysym_to_keycode(XK.XK_Shift_L)] if shift else []
        for m in mods:
            xtest.fake_input(s.d, X.KeyPress, m)
        xtest.fake_input(s.d, X.KeyPress, code)
        xtest.fake_input(s.d, X.KeyRelease, code)
        for m in mods:
            xtest.fake_input(s.d, X.KeyRelease, m)
        if gap:
            s.d.sync()
            time.sleep(gap)
    s.d.sync()
    s.settle(1.0)


def typed(s, p):
    s.key("Escape")
    s.key("s", ctrl=True)
    return [(r["kind"], r.get("expr", r.get("text", "")).replace(" ", "")) for r in read_doc(p)["regions"]]


@scenario
def store1_burst_after_the_click(s):
    """`a:=2` typed the instant paper is clicked starts that line; a click alone changes nothing."""
    p = s.write_doc("c.quire", [math(0, "z := 1", 0, 0)])
    s.start(p)
    s.click(300, 300)
    s.shot("cross")
    s.key("s", ctrl=True)
    check(len(read_doc(p)["regions"]) == 1, "a click made a region: %r" % read_doc(p)["regions"])
    burst(s, (300, 400), "a:=2")
    s.shot("typed")
    got = typed(s, p)
    check(("math", "a:=2") in got, "lost keys: %r" % got)


@scenario
def store1_burst_text(s):
    """A quotation mark and words typed the instant paper is clicked make a text. The keys are
    5 ms apart: the text editor is another field than the one the insertion point has."""
    p = s.write_doc("q.quire", [math(0, "z := 1", 0, 0)])
    s.start(p)
    burst(s, (300, 300), '"hello')
    s.shot("typed")
    got = typed(s, p)
    check(("text", "hello") in got, "lost keys: %r" % got)


@scenario
def store1_typing_into_an_empty_document(s):
    """An empty document has the insertion point ready: typing needs no click."""
    p = s.write_doc("e.quire", [])
    s.start(p)
    s.shot("open")
    s.type("b:=3")
    got = typed(s, p)
    check(got == [("math", "b:=3")], "typed: %r" % got)


@scenario
def store1_burst_across_enter(s):
    """Line, Enter, and the next line typed with no pause: it goes through the insertion point."""
    p = s.write_doc("n.quire", [math(0, "z := 1", 0, 0)])
    s.start(p)
    burst(s, (300, 300), "a:=1\rb:=2")
    got = typed(s, p)
    check(("math", "a:=1") in got and ("math", "b:=2") in got, "lost keys: %r" % got)


def accented(s, layout, keys):
    """A click and then, with no pause, the keysyms `keys` on a Brazilian keyboard."""
    subprocess.run(["setxkbmap", "-display", s.display, "br"] + layout, check=True, timeout=20)
    time.sleep(0.5)
    p = s.write_doc("a.quire", [math(0, "z := 1", 0, 0)])
    s.start(p)
    s.d._update_keymap(s.d.display.info.min_keycode,
                       s.d.display.info.max_keycode - s.d.display.info.min_keycode + 1)
    strokes = []
    for name in keys:
        keysym = XK.string_to_keysym(name)
        check(keysym, "unknown key " + name)
        code, level = sorted(s.d.keysym_to_keycodes(keysym), key=lambda c: c[1])[0]
        strokes.append((code, level % 2 == 1))
    shift_key = s.d.keysym_to_keycode(XK.XK_Shift_L)
    s.move(300, 300)
    time.sleep(0.2)
    xtest.fake_input(s.d, X.ButtonPress, 1)
    xtest.fake_input(s.d, X.ButtonRelease, 1)
    for code, shift in strokes:
        if shift:
            xtest.fake_input(s.d, X.KeyPress, shift_key)
        xtest.fake_input(s.d, X.KeyPress, code)
        xtest.fake_input(s.d, X.KeyRelease, code)
        if shift:
            xtest.fake_input(s.d, X.KeyRelease, shift_key)
    s.d.sync()
    s.settle(1.0)
    s.shot("typed")
    got = typed(s, p)
    check(any(e.replace("'", "") == "\u00e9:=3" for _, e in got), "lost keys: %r" % got)


@scenario
def store1_burst_dead_key(s):
    """A dead key is the first thing typed after a click."""
    accented(s, [], ["dead_acute", "e", "colon", "equal", "3"])


@scenario
def store1_burst_composed_character(s):
    """A character made with the Compose key is the first thing typed after a click."""
    accented(s, ["-variant", "nodeadkeys", "-option", "compose:rwin"],
             ["Multi_key", "apostrophe", "e", "colon", "equal", "3"])


if __name__ == "__main__":
    for name in list(drive.SCENARIOS):
        if not name.startswith("store1-"):
            del drive.SCENARIOS[name]
    sys.exit(drive.main())
