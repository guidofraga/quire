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


LINK = (571, 69)

if __name__ == "__main__":
    for name in list(drive.SCENARIOS):
        if not name.startswith("texts-"):
            del drive.SCENARIOS[name]
    sys.exit(drive.main())
