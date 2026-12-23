#!/usr/bin/env python3
"""Regions between two windows, what other programs put on the clipboard, and share links, on
drive.py's private X server.

    python3 -I blood/e2e/parity_clip.py --app PATH
"""
import base64
import json
import os
import subprocess
import sys
import time
import zlib

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import drive
from drive import X, check
from clipboard import Other

PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==")


def saved(s, path):
    s.key("s", ctrl=True)
    s.settle(1.0)
    return drive.read_doc(path)["regions"]


def paste_from(s, other, text):
    other.own()
    s._tap(s._code(ord("v"))[0], [s.d.keysym_to_keycode(drive.XK.XK_Control_L)])
    check(other.serve(text), "the app never asked for the clipboard")
    s.settle(1.0)


def two_windows(s):
    """A line with a note and a picture copied in one window arrive whole in another."""
    line = dict(drive.math(0, "alpha := 12"), note="from the first")
    picture = {"id": "pic", "kind": "image", "at": [40, 120], "src": "assets/0123456789abcdef.png", "size": [80, 80]}
    one = s.write_doc("one.quire", [line, picture])
    os.makedirs(os.path.join(one, "assets"))
    with open(os.path.join(one, "assets", "0123456789abcdef.png"), "wb") as f:
        f.write(PNG)
    two = s.write_doc("two.quire", [drive.math(0, "beta := 34")])
    s.start(one)
    s.key("a", ctrl=True)
    s.key("c", ctrl=True)
    s.settle(1.0)
    old = s.win
    first, s.proc = s.proc, None
    try:
        s.start(two)
        # start() took the first window it saw, which is the older one: take the other
        windows = [w for w in s.d.screen().root.query_tree().children
                   if w.get_attributes().map_state == X.IsViewable and w.get_geometry().width > 200 and w.id != old.id]
        check(windows, "no second window")
        s.win = windows[-1]
        time.sleep(1.0)
        s.win.configure(stack_mode=X.Above)
        s.win.set_input_focus(X.RevertToParent, X.CurrentTime)
        g = s.win.get_geometry()
        s.move(g.x + 9, g.y + 9)
        s.settle(0.5)
        s.key("v", ctrl=True)
        s.settle(1.5)
        s.shot("second-window")
        got = saved(s, two)
        notes = [r.get("note") for r in got]
        pictures = [r["src"] for r in got if r["kind"] == "image"]
        check(len(got) == 3 and "from the first" in notes, "the second window saved %r" % got)
        check(pictures and os.path.exists(os.path.join(two, pictures[0])), "the picture did not come: %r" % got)
    finally:
        first.kill()
        first.wait()
    return "pasted %d regions with their picture in a second window" % (len(got) - 1)


def cells_and_lines(s):
    """A spreadsheet's cells make a table; lines pasted into a line of math go below it."""
    path = s.write_doc("cells.quire", [])
    s.start(path)
    other = Other(s.display)
    paste_from(s, other, "Load\tq\nDead\t4.5 kN/m")
    s.shot("table")
    got = saved(s, path)
    check(len(got) == 1 and got[0]["kind"] == "table" and got[0]["rows"][1] == ["Dead", "4.5 kN/m"], "cells gave %r" % got)
    other.d.close()
    path = s.write_doc("lines.quire", [drive.math(0, "a := 1")])
    s.start(path)
    other = Other(s.display)
    s.click(*s.region_at(0, 1), times=2)
    s.key("End")
    s.settle()
    paste_from(s, other, "+1\nb := 2\nc := 3")
    s.shot("lines")
    s.key("Return")
    s.settle()
    got = drive.exprs({"regions": saved(s, path)})
    check("b:=2" in got and "c:=3" in got and any(g.startswith("a:=") for g in got), "lines gave %r" % got)
    other.d.close()
    return "table from cells; %r from lines" % got


def share_link(s):
    """A link as the web version makes one opens a copy of its document."""
    doc = {"format": "quire/1", "meta": {"title": "Shared"}, "regions": [drive.math(0, "shared := 7")]}
    c = zlib.compressobj(9, zlib.DEFLATED, -15)
    packed = c.compress(json.dumps(doc).encode()) + c.flush()
    link = "https://guidofraga.github.io/quire/app/#doc=" + base64.urlsafe_b64encode(packed).decode().rstrip("=")
    s.start(link)
    s.shot("argument")
    s.start(s.write_doc("empty.quire", []))
    other = Other(s.display)
    paste_from(s, other, link)
    s.shot("pasted-link")
    s.key("a", ctrl=True)
    s.key("c", ctrl=True)
    s.settle(1.0)
    got = other.read()
    check(got is not None and "shared" in got, "after pasting the link the document said %r" % got)
    s.must_live("opening a link")
    other.d.close()
    return "opened from the command line and by pasting"


if __name__ == "__main__":
    drive.SCENARIOS.clear()
    drive.scenario(two_windows)
    drive.scenario(cells_and_lines)
    drive.scenario(share_link)
    sys.exit(drive.main())
