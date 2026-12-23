#!/usr/bin/env python3
"""store.ts by keys: Ctrl+A then Delete, and Ctrl+Enter's page break at the insertion point.

    python3 -I blood/e2e/store1.py --app PATH [--out DIR] [SCENARIO...]
"""
import os
import sys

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


if __name__ == "__main__":
    for name in list(drive.SCENARIOS):
        if not name.startswith("store1-"):
            del drive.SCENARIOS[name]
    sys.exit(drive.main())
