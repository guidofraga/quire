#!/usr/bin/env python3
"""Spreadsheet tables in the built app, on drive.py's private X server.

    python3 -I blood/e2e/table.py --app PATH [--oracle PATH/quire] [--out DIR] [scenario ...]
"""
import argparse
import os
import subprocess
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import drive
from clipboard import Other
from drive import check

ROWS = [["1", "=A1*2", ""], ["2", "=A2*2", ""], ["3", "=A3*2", ""], ["4", "", ""]]
FONTS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "app", "fonts")


def doc(s):
    return s.write_doc("t.quire", [{"id": "t1", "kind": "table", "name": "g", "rows": ROWS,
                                    "columns": [{"width": 100}, {"width": 100}, {"width": 100}], "at": [0, 0]}])


ORACLE = None
# where things are in the 1280x820 window while a cell is edited
COL = [124, 224, 324]
ROW = [125, 149, 173, 197]
HEAD_Y, ROW_HEAD_X = 104, 62


def edit(s):
    """A fresh table with A1 being edited."""
    p = doc(s)
    s.start(p)
    s.click(100, 77)
    return p


def saved(s, p):
    s.key("s", ctrl=True)
    return drive.read_doc(p)


def rows(d):
    return [r for r in d["regions"] if r["kind"] == "table"][0]["rows"]


def values(s, d, cells):
    """What the Rust engine makes of cells ("C1") of the saved document."""
    if ORACLE is None:
        return None
    table = [r for r in d["regions"] if r["kind"] == "table"]
    names = ["g[%s,%d]" % (c[1:], ord(c[0]) - ord("A") + 1) for c in cells]
    asked = [drive.math(i, n + "=", y=300 + 40 * i) for i, n in enumerate(names)]
    q = s.write_doc("q.quire", table + asked)
    out = subprocess.run([ORACLE, "eval", q], capture_output=True, text=True, timeout=20).stdout
    got = {}
    for line in out.splitlines():
        left, eq, right = line.strip().partition("=")
        if eq:
            got[left.strip().replace(" ", "")] = right.strip()
    return [got.get(n) for n in names]


def expect(got, want, what):
    check(got == want, "%s: %r, expected %r" % (what, got, want))


def values_are(s, d, cells, want):
    got = values(s, d, cells)
    if got is not None:
        expect(got, want, "oracle " + ",".join(cells))


def fill(s):
    p = edit(s)
    s.click(COL[2], ROW[0])
    s.type("=B1+1")
    s.click(COL[0], ROW[3])
    s.click(COL[2], ROW[0])
    s.key("Down", shift=True, times=2)
    s.key("d", ctrl=True)
    d = saved(s, p)
    expect([r[2] for r in rows(d)[:3]], ["=B1+1", "=B2+1", "=B3+1"], "column C")
    values_are(s, d, ["C1", "C2", "C3"], ["3", "5", "7"])


def clipboard_inside(s):
    p = edit(s)
    s.click(COL[1], ROW[0])
    s.key("Down", shift=True)
    s.key("c", ctrl=True)
    expect(Other(s.display).read(), "=A1*2\n=A2*2", "another program reads")
    s.click(COL[2], ROW[2])
    s.key("v", ctrl=True)
    s.settle(1.0)
    d = saved(s, p)
    expect([rows(d)[2][2], rows(d)[3][2]], ["=B3*2", "=B4*2"], "pasted formulas")
    values_are(s, d, ["C3"], ["12"])
    s.key("z", ctrl=True)
    expect(rows(saved(s, p))[2][2], "", "one undo")


def paste_from_outside(s, text, want):
    p = edit(s)
    other = Other(s.display)
    other.own()
    # tapped without settling: the app waits only briefly for the answer
    s._tap(s._code(ord("v"))[0], [s.d.keysym_to_keycode(drive.XK.XK_Control_L)])
    check(other.serve(text), "the app did not ask for the clipboard")
    s.settle(1.0)
    expect([r[:2] for r in rows(saved(s, p))[:2]], want, "pasted " + repr(text))


def tsv_from_outside(s):
    paste_from_outside(s, "10\t20\n30\t40", [["10", "20"], ["30", "40"]])


def csv_from_outside(s):
    paste_from_outside(s, "7;8\n9;6", [["7", "8"], ["9", "6"]])


def cut(s):
    p = edit(s)
    s.click(COL[0], ROW[3])
    s.click(COL[0], ROW[0])
    s.key("Down", shift=True)
    s.key("x", ctrl=True)
    s.settle(1.0)
    expect(Other(s.display).read(), "1\n2", "another program reads")
    d = saved(s, p)
    expect([rows(d)[0][0], rows(d)[1][0]], ["", ""], "cut cells")


def drag_select(s):
    p = edit(s)
    s.click(COL[2], ROW[3])
    s.drag(COL[0], ROW[0], COL[1], ROW[2])
    s.shot("selected")
    s.key("Delete")
    d = saved(s, p)
    expect([r[:2] for r in rows(d)[:3]], [["", ""]] * 3, "cleared block")


def shift_click(s):
    p = edit(s)
    shift = s.d.keysym_to_keycode(drive.XK.XK_Shift_L)
    drive.xtest.fake_input(s.d, drive.X.KeyPress, shift)
    s.click(COL[1], ROW[2])
    drive.xtest.fake_input(s.d, drive.X.KeyRelease, shift)
    s.settle()
    s.shot("selected")
    s.key("Delete")
    d = saved(s, p)
    expect([r[:2] for r in rows(d)[:3]], [["", ""]] * 3, "cleared block")


def drag_reference(s):
    p = edit(s)
    s.click(COL[2], ROW[3])
    s.type("=SUM(")
    s.drag(COL[0], ROW[0], COL[0], ROW[2])
    s.type(")")
    s.key("Return")
    d = saved(s, p)
    expect(rows(d)[3][2], "=SUM(A1:A3)", "typed formula")
    values_are(s, d, ["C4"], ["6"])


def resize(s):
    p = edit(s)
    s.drag(COL[0] + 47, HEAD_Y, COL[0] + 97, HEAD_Y)
    d = saved(s, p)
    widths = [c.get("width") for c in [r for r in d["regions"] if r["kind"] == "table"][0]["columns"]]
    expect(widths, [150, 100, 100], "column widths")


def pick(s, label_y):
    """Right click on A2 and take the menu's entry drawn at `label_y`."""
    s.click(COL[0], ROW[1])
    s.click(COL[0], ROW[1], button=3)
    s.shot("menu")
    s.click(193, label_y)


def menu_insert_row(s):
    p = edit(s)
    pick(s, 167)
    d = saved(s, p)
    expect([r[:2] for r in rows(d)[:3]], [["1", "=A1*2"], ["", ""], ["2", "=A3*2"]], "row inserted above")
    values_are(s, d, ["B3"], ["4"])
    s.key("z", ctrl=True)
    expect(len(rows(saved(s, p))), 4, "one undo")


def menu_insert_column(s):
    p = edit(s)
    pick(s, 215)
    d = saved(s, p)
    expect(rows(d)[0][:3], ["", "1", "=B1*2"], "column inserted left")
    values_are(s, d, ["C3"], ["6"])


def menu_delete_row(s):
    p = edit(s)
    pick(s, 272)
    d = saved(s, p)
    expect([r[:2] for r in rows(d)[:2]], [["1", "=A1*2"], ["3", "=A2*2"]], "row deleted")
    values_are(s, d, ["B2"], ["6"])


def menu_delete_column(s):
    p = edit(s)
    pick(s, 296)
    d = saved(s, p)
    expect(rows(d)[0], ["=#REF!*2", ""], "column deleted")


SCENARIOS = {f.__name__.replace("_", "-"): f for f in
             (fill, clipboard_inside, tsv_from_outside, csv_from_outside, cut, drag_select, shift_click, drag_reference, resize, menu_insert_row,
              menu_insert_column, menu_delete_row, menu_delete_column)}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--app", required=True)
    ap.add_argument("--oracle")
    ap.add_argument("--out", default="e2e-out")
    ap.add_argument("names", nargs="*")
    a = ap.parse_args()
    global ORACLE
    ORACLE = a.oracle
    env = drive.Session.env
    drive.Session.env = lambda self: dict(env(self), QUIRE_FONTS=os.path.abspath(FONTS))
    os.makedirs(a.out, exist_ok=True)
    failed = 0
    for name in a.names or SCENARIOS:
        try:
            with drive.Session(os.path.abspath(a.app), os.path.abspath(a.out), name) as s:
                SCENARIOS[name](s)
            print("PASS", name)
        except Exception as e:  # a scenario's own failure, reported and counted
            failed += 1
            print("FAIL %s: %s" % (name, e))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
