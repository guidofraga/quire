#!/usr/bin/env python3
"""Text with attributes, code, math and references, edited as it is shown.

    python3 -I blood/e2e/text_marks.py --app PATH [--out DIR] [SCENARIO...]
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
    s.shot(name[:-6] + "-open")
    return p


def saved(s, p, name):
    s.shot(name)
    s.key("Escape")
    s.key("s", ctrl=True)
    s.must_live("saving")
    return next(r for r in read_doc(p)["regions"] if r["id"] == "t0")["text"]


@scenario
def marks_colour(s):
    """Open and close stores nothing new; typing inside a coloured word keeps the colour."""
    src = "A [red word]{color=red} and `code` end"
    p = open_text(s, "c.quire", src)
    got = saved(s, p, "c-untouched")
    check(got == src, "untouched: %r" % got)
    p = open_text(s, "c2.quire", src)
    s.key("End")
    s.key("Left", times=len(" word and code end"))
    s.type("X")
    got = saved(s, p, "c2-typed")
    check(got == "A [redX word]{color=red} and `code` end", "typed: %r" % got)


@scenario
def marks_title(s):
    """Typing in a title keeps the attribute line."""
    src = "{.title}\n# Beam"
    p = s.write_doc("h.quire", [{"id": "t0", "kind": "text", "at": [0, 0], "width": 640, "text": src}])
    s.start(p)
    s.click(LEFT + 500, TOP + 6)
    s.key("Return")
    s.key("End")
    s.type(" one")
    got = saved(s, p, "h-typed")
    check(got == "{.title}\n# Beam one", "title: %r" % got)


@scenario
def marks_math(s):
    """Typing beside a formula keeps it; the arrows walk through it; Backspace goes into it."""
    src = "Area $`b h` here"
    p = open_text(s, "m.quire", src)
    s.key("End")
    s.key("Left", times=len(" here"))
    s.type("X")
    got = saved(s, p, "m-beside")
    check(got == "Area $`b h`X here", "beside: %r" % got)
    p = open_text(s, "m2.quire", src)
    s.key("End")
    s.key("Left", times=len(" here") + 5)
    s.type("Y")
    got = saved(s, p, "m-before")
    check(got == "Area Y$`b h` here", "before: %r" % got)
    p = open_text(s, "m3.quire", src)
    s.key("End")
    s.key("Left", times=len(" here"))
    s.key("BackSpace", times=4)
    got = saved(s, p, "m-deleted")
    check(got == "Area  here", "deleted: %r" % got)


@scenario
def marks_field_and_reference(s):
    """A value and a reference are stepped over and deleted whole."""
    src = "M is {= M} see [](#ref:h) end"
    regions = [{"id": "t0", "kind": "text", "at": [0, 80], "width": 640, "text": src},
               {"id": "m1", "kind": "math", "at": [0, 0], "expr": "M:=12"},
               {"id": "h", "kind": "text", "at": [0, 240], "width": 640, "text": "# Loads"}]

    def opened(name):
        p = s.write_doc(name, regions)
        s.start(p)
        s.click(LEFT + 500, TOP + 80)
        s.key("Return")
        s.shot(name[:-6] + "-open")
        return p

    p = opened("r.quire")
    s.key("End")
    s.key("Left", times=len(" end"))
    s.type("X")
    got = saved(s, p, "r-after-ref")
    check(got == "M is {= M} see [](#ref:h)X end", "after ref: %r" % got)
    p = opened("r2.quire")
    s.key("End")
    s.key("Left", times=len(" end"))
    s.key("BackSpace")
    got = saved(s, p, "r-no-ref")
    check(got == "M is {= M} see  end", "ref deleted: %r" % got)
    p = opened("r3.quire")
    s.key("Home")
    s.key("Right", times=len("M is ") + 1)
    s.type("Y")
    got = saved(s, p, "r-after-value")
    check(got == "M is {= M}Y see [](#ref:h) end", "after value: %r" % got)


if __name__ == "__main__":
    mine = [n for n in drive.SCENARIOS if n.startswith("marks-")]
    for name in list(drive.SCENARIOS):
        if name not in mine:
            del drive.SCENARIOS[name]
    sys.exit(drive.main())
