#!/usr/bin/env python3
"""Links from the format bar, redo, and the keys a field keeps (richtext.test.ts, fieldKeys.test.ts).

    python3 -I blood/e2e/p-texts.py --app PATH [--out DIR] [SCENARIO...]
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import drive
from drive import check, read_doc, scenario

LEFT, TOP = 51, 74


def open_text(s, name, source):
    p = s.write_doc(name, [{"id": "t0", "kind": "text", "at": [0, 0], "width": 640, "text": source}])
    s.start(p)
    s.click(LEFT + 500, TOP)
    s.key("Return")
    s.settle(0.5)
    return p


def saved(s, p):
    s.key("Escape")
    s.key("s", ctrl=True)
    s.must_live("saving")
    return next(r for r in read_doc(p)["regions"] if r["id"] == "t0")["text"]


@scenario
def texts_redo(s):
    """Ctrl+Z in a text being edited undoes a letter; Ctrl+Shift+Z and Ctrl+Y put it back."""
    p = open_text(s, "r.quire", "beam")
    s.key("End")
    s.type("s")
    s.key("z", ctrl=True)
    s.key("z", ctrl=True, shift=True)
    s.type("!")
    s.key("z", ctrl=True)
    s.key("y", ctrl=True)
    got = saved(s, p)
    check(got == "beams!", "redo: %r" % got)


@scenario
def texts_link_field(s):
    """The link box: Backspace and Select All work in its field, the address is made a web one."""
    p = open_text(s, "l.quire", "see docs")
    s.key("End")
    s.key("Left", shift=True, times=4)
    s.shot("selected")
    s.click(*LINK)
    s.settle(0.5)
    s.shot("ask")
    s.type("wrongg")
    s.key("BackSpace")
    s.key("a", ctrl=True)
    s.type("example.com")
    s.shot("typed")
    s.key("Return")
    s.settle(0.5)
    got = saved(s, p)
    check(got == "see [docs](https://example.com)", "link: %r" % got)


@scenario
def texts_select_all_outside_a_field(s):
    """With no field focused, after a toolbar button, Ctrl+A is the page's own Select All."""
    p = s.write_doc("a.quire", [{"id": "t0", "kind": "text", "at": [0, 0], "text": "one"},
                                {"id": "t1", "kind": "text", "at": [0, 90], "text": "two"}])
    s.start(p)
    s.click(1144, 19)
    s.click(1144, 19)
    s.key("a", ctrl=True)
    s.key("Delete")
    s.key("s", ctrl=True)
    s.must_live("saving")
    got = read_doc(p)["regions"]
    check(got == [], "select all and delete: %r" % [r["id"] for r in got])


@scenario
def texts_formula_keys(s):
    """Into a formula with the arrows and Backspace, out with Escape, undone with Ctrl+Z."""
    p = open_text(s, "f.quire", "x $`a/b` y")
    s.key("Home")
    s.key("Right", times=3)
    s.type("c")
    s.shot("inside")
    s.key("Escape")
    s.type("!")
    got = saved(s, p)
    check(got == "x $`c*(a/b)`! y", "typed in: %r" % got)
    p = open_text(s, "f2.quire", "x $`a/b` y")
    s.key("End")
    s.key("Left", times=2)
    s.key("BackSpace")
    s.type("d")
    s.shot("denominator")
    s.key("Return")
    s.type(".")
    got = saved(s, p)
    check(got == "x $`a/d`. y", "backspace into it: %r" % got)


@scenario
def texts_formula_new(s):
    """Two dollars open a formula, typed as in a math line; left empty it is not written."""
    p = open_text(s, "n.quire", "so ")
    s.key("End")
    s.type("$$")
    s.shot("empty")
    s.type("q*L^2/8")
    s.shot("typed")
    s.key("Return")
    s.type(" $$")
    s.key("Escape")
    s.type("end")
    s.shot("after")
    got = saved(s, p)
    check(got == "so $`q*L^2/8` end", "new: %r" % got)


@scenario
def texts_formula_click(s):
    """A click on a formula opens it; a click on the words leaves it."""
    p = open_text(s, "k.quire", "Area $`b*h` here")
    s.click(*FORMULA)
    s.settle(0.5)
    s.shot("clicked")
    s.type("2")
    s.click(LEFT + 3, TOP)
    s.shot("left")
    s.type("X")
    s.shot("x")
    got = saved(s, p)
    check(got.startswith("XArea $`") and "2" in got and got.endswith("` here"), "click: %r" % got)


FORMULA = (101, 75)


LINK = (571, 69)

if __name__ == "__main__":
    for name in list(drive.SCENARIOS):
        if not name.startswith("texts-"):
            del drive.SCENARIOS[name]
    sys.exit(drive.main())
