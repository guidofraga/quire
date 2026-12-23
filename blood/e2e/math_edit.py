#!/usr/bin/env python3
"""Math typed into the drawn formula, after app/e2e/math-in-place, unit-entry, rename and clipboard.

    python3 -I blood/e2e/math_edit.py --app PATH [--out DIR] [SCENARIO...]

The expected expressions are those the original's specs expect (spaces apart).
Not named math.py: every script here puts this folder first on the path, and it would hide `math`.
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import drive
from drive import check, exprs, math, saved_in, scenario

HERE_NAMES = set(drive.SCENARIOS)
FIRST_ROW = (186, 167)
RESULT_ITEM = (585, 385)


def empty(s):
    """An empty canvas with a math line being typed, and the file Ctrl+S writes."""
    p = s.write_doc("m.quire", [])
    s.start(p)
    s.click(*drive.MATH)
    return p


def stored(s, p):
    """Ends the edit and returns what the file keeps."""
    s.key("Escape")
    s.key("Escape")
    s.shot("done")
    return exprs(saved_in(s, p))


def expect(s, p, *want):
    got = stored(s, p)
    want = [w.replace(" ", "") for w in want]
    check(got == want, "saved %r, the spec has %r" % (got, want))


def dark(s, x0, y0, x1, y1):
    """The near-black pixels of a box."""
    g = s.win.get_geometry()
    w = min(g.width, 1600)
    data = s.pixels()
    out = []
    for y in range(max(y0, 0), min(y1, min(g.height, 1000))):
        for x in range(max(x0, 0), min(x1, w)):
            at = (y * w + x) * 4
            if data[at] < 110 and data[at + 1] < 110 and data[at + 2] < 110:
                out.append((x, y))
    return out


def ink(s):
    """The box of everything drawn below the toolbars."""
    p = dark(s, 4, 45, 500, 500)
    check(p, "nothing is drawn")
    return min(x for x, _ in p), min(y for _, y in p), max(x for x, _ in p), max(y for _, y in p)


@scenario
def math_fraction(s):
    """M:=q*L^2/8= typed key by key."""
    p = empty(s)
    for line in ["q:=10", "L:=2"]:
        s.type(line)
        s.key("Return")
    s.type("M:=q*L^2/8=")
    expect(s, p, "q:=10", "L:=2", "M := q*L^2/8")


@scenario
def math_roots(s):
    """sqrt( opens a root, → leaves it."""
    p = empty(s)
    s.type("r:=sqrt(16")
    s.key("Right")
    s.type("+1")
    expect(s, p, "r := sqrt(16) + 1")


@scenario
def math_powers_subscripts(s):
    """A subscript and a power on one name, over a denominator."""
    p = empty(s)
    s.type("y:=A.n^2/d")
    expect(s, p, "y := A.n^2/d")


@scenario
def math_units(s):
    """A unit after a number, and one chosen in the list by ↓."""
    p = empty(s)
    s.type("F:=12 kN")
    s.key("Return")
    s.type("T:=20 C")
    s.shot("list")
    # the second row of the list: °C
    s.key("Down", times=2)
    s.key("Return")
    s.shot("picked")
    got = stored(s, p)
    check(got == ["F:=12kN", "T:=20°C"], "saved %r" % got)


@scenario
def math_symbols(s):
    """\\alpha by Tab."""
    p = empty(s)
    s.type("\\alp")
    s.shot("list")
    s.key("Tab")
    s.type(":=1")
    expect(s, p, "α := 1")


@scenario
def math_completion_tab(s):
    """A name looked at with ↓ goes in with Tab."""
    p = empty(s)
    s.type("width:=2")
    s.key("Return")
    s.type("y:=wi")
    s.shot("list")
    s.key("Down")
    s.key("Tab")
    expect(s, p, "width := 2", "y := width")


@scenario
def math_completion_click(s):
    """A name clicked in the list goes in."""
    p = empty(s)
    s.type("width:=2")
    s.key("Return")
    s.type("wi")
    s.shot("list")
    # the list's first row, under the caret of the second line of the canvas
    s.click(*FIRST_ROW)
    s.shot("clicked")
    expect(s, p, "width := 2", "width")


@scenario
def math_matrix(s):
    """A matrix typed with , and ; """
    p = empty(s)
    s.type("K:=[1,2;3,4]")
    expect(s, p, "K := [1, 2; 3, 4]")


@scenario
def math_click_denominator(s):
    """A click right of the b of a/b+c puts the caret in the denominator."""
    p = empty(s)
    s.type("x:=a/b+c")
    s.shot("typed")
    x0, y0, x1, y1 = ink(s)
    low = dark(s, x0, y1 - 8, x1, y1 + 1)
    right = max(x for x, _ in low)
    s.click(right + 1, y1 - 5)
    s.type("+1")
    expect(s, p, "x := a/(b + 1) + c")


@scenario
def math_shift_selection(s):
    """Shift and the arrows select; typing replaces."""
    p = empty(s)
    s.type("ab+cd")
    s.key("Home")
    s.key("Right", shift=True, times=2)
    s.type("z")
    expect(s, p, "z + cd")


@scenario
def math_drag_selection(s):
    """A drag across the formula selects it; typing replaces."""
    p = empty(s)
    s.type("ab+cd")
    x0, y0, x1, y1 = ink(s)
    y = (y0 + y1) // 2
    s.drag(x0 + 1, y, x1 + 2, y)
    s.shot("selected")
    s.type("z")
    expect(s, p, "z")


@scenario
def math_clipboard(s):
    """Copy and cut inside the formula, paste at the caret."""
    p = empty(s)
    s.type("ab+cd")
    s.key("Home")
    s.key("Right", shift=True, times=2)
    s.key("x", ctrl=True)
    s.key("End")
    s.key("v", ctrl=True)
    s.key("v", ctrl=True)
    expect(s, p, "+ cdabab")


@scenario
def math_undo_redo(s):
    """Undo and redo step through what was typed."""
    p = empty(s)
    s.type("a:=1/2")
    s.key("z", ctrl=True, times=2)
    s.key("z", ctrl=True, shift=True, times=2)
    expect(s, p, "a := 1/2")


@scenario
def math_rename_everywhere(s):
    """A renamed definition is offered to its uses, and Tab takes it."""
    p = s.write_doc("r.quire", [math(0, "z := 2", 0, 40), math(1, "A := z*3", 0, 140)])
    s.start(p)
    s.click(*s.region_at(0, 2))
    s.key("Return")
    s.key("Home")
    s.key("Right")
    s.type(".t")
    s.key("Escape")
    s.shot("offered")
    s.key("Tab")
    s.shot("renamed")
    got = exprs(saved_in(s, p))
    check(got == ["z.t:=2", "A:=z.t*3"], "saved %r" % got)


@scenario
def math_result_at_click(s):
    """Insert Result of a Variable goes where the text was clicked."""
    words = "aaaaaaaaaaaaaaaaaaaa bbbbbbbbbbbbbbbbbbbb"
    text = {"id": "t", "kind": "text", "at": [0, 0], "width": 640, "text": words}
    p = s.write_doc("t.quire", [text, math(1, "q := 2", 0, 140)])
    s.start(p)
    s.click(51 + 200, 74)
    s.key("Return")
    s.click(51 + 60, 74)
    s.shot("clicked")
    s.click(*drive.MENUS["insert"])
    s.shot("menu")
    s.click(*RESULT_ITEM)
    s.shot("picker")
    s.key("Return")
    s.shot("inserted")
    s.key("Escape")
    got = saved_in(s, p)["regions"][0]["text"]
    at = got.find("{= q}")
    check(0 < at < 20 and got.replace("{= q}", "") == words, "saved %r" % got)


MINE = [n for n in drive.SCENARIOS if n not in HERE_NAMES]

if __name__ == "__main__":
    if not [a for a in sys.argv[1:] if a in drive.SCENARIOS] and "--list" not in sys.argv:
        sys.argv += MINE
    sys.exit(drive.main())
