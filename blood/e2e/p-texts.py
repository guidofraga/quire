#!/usr/bin/env python3
"""Links from the format bar, redo, and the keys a field keeps (richtext.test.ts, fieldKeys.test.ts).

    python3 -I blood/e2e/p-texts.py --app PATH [--out DIR] [SCENARIO...]
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import drive
from drive import KEEP, check, read_doc, scenario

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


# the format bar while a formula is open in the sentence
ROOT_X = (621, 69)
FRACTION = (665, 152)
SYMBOLS = (1095, 69)
ALPHA = (794, 177)
STRUCTURES = (990, 69)


@scenario
def texts_formula_galleries(s):
    """The Inline math button opens a formula; a fraction and a letter from the galleries go in it."""
    p = open_text(s, "g.quire", "so  end")
    s.key("Home")
    s.key("Right", times=3)
    s.click(*ROOT_X)
    s.settle(0.8)
    s.click(*STRUCTURES)
    s.settle(0.8)
    s.click(*FRACTION)
    s.settle(0.8)
    s.type("a")
    s.key("Down")
    s.type("2")
    s.key("Right")
    s.type("+")
    s.click(*SYMBOLS)
    s.settle(0.8)
    s.click(*ALPHA)
    s.settle(0.8)
    s.shot("made")
    s.type("1")
    got = saved(s, p)
    check(got.startswith("so $`(a)/(2) + ") and got.endswith("` end") and "1" in got and "\u03b1" in got, "galleries: %r" % got)


@scenario
def texts_formula_saved(s):
    """Ctrl+S with a formula open keeps what was typed."""
    p = open_text(s, "s.quire", "so ")
    s.key("End")
    s.type("$$a+b")
    s.key("s", ctrl=True)
    s.settle(0.8)
    s.shot("saved")
    got = read_doc(p)["regions"][0]["text"]
    check(got == "so $`a + b`", "save: %r" % got)


@scenario
def texts_formula_other_region(s):
    """A click on another region while a formula is open keeps the formula, and the other text."""
    p = s.write_doc("o.quire", [{"id": "t0", "kind": "text", "at": [0, 0], "width": 640, "text": "so "},
                                {"id": "t1", "kind": "text", "at": [0, 120], "width": 640, "text": "other"}])
    s.start(p)
    s.click(551, 74)
    s.key("Return")
    s.settle(0.5)
    s.key("End")
    s.type("$$a+b")
    s.click(300, 400)
    s.settle(0.8)
    s.click(551, 194)
    s.key("Return")
    s.settle(0.5)
    s.key("End")
    s.type("!")
    s.key("Escape")
    s.key("s", ctrl=True)
    s.settle(0.8)
    got = [r["text"] for r in read_doc(p)["regions"]]
    check(got == ["so $`a + b`", "other!"], "two regions: %r" % got)


@scenario
def texts_formula_close(s):
    """Closing the window with a formula open asks first, and nothing typed is lost."""
    p = open_text(s, "c.quire", "so ")
    s.key("End")
    s.type("$$a+b")
    s.close_window()
    s.shot("asked")
    check(s.alive(), "closed at once, losing the formula")
    s.click(*KEEP)
    got = saved(s, p)
    check(got == "so $`a + b`", "kept: %r" % got)


@scenario
def texts_formula_paste(s):
    """What was copied goes into the open formula."""
    p = open_text(s, "v.quire", "so ")
    s.key("End")
    s.type("$$ab")
    s.key("a", ctrl=True)
    s.key("c", ctrl=True)
    s.key("End")
    s.type("+")
    s.key("v", ctrl=True)
    s.settle(0.8)
    s.shot("pasted")
    got = saved(s, p)
    check(got == "so $`ab + ab`", "paste: %r" % got)


@scenario
def texts_formula_bold(s):
    """Ctrl+B on an open formula marks the formula; the words stay byte for byte."""
    p = open_text(s, "b.quire", "a *b*  $`x^2` d")
    s.key("Home")
    s.key("Right", times=6)
    s.shot("in")
    s.key("b", ctrl=True)
    s.settle(0.8)
    s.shot("bold")
    got = saved(s, p)
    check(got == "a *b*  *$`x^2`* d", "bold: %r" % got)


FORMULA = (101, 75)


LINK = (571, 69)

if __name__ == "__main__":
    for name in list(drive.SCENARIOS):
        if not name.startswith("texts-"):
            del drive.SCENARIOS[name]
    sys.exit(drive.main())
