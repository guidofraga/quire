#!/usr/bin/env python3
"""The free canvas goes on above and left of its start: a line dragged there shifts the document
back, in one undo step.

    python3 -I blood/e2e/p-store2.py --app PATH [--out DIR] [SCENARIO...]
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import drive
from drive import check, math, read_doc, scenario


def places(s, p):
    s.key("s", ctrl=True)
    at = {r["expr"][0]: r["at"] for r in read_doc(p)["regions"]}
    return [at["a"], at["b"]]


@scenario
def p_store2_drag_above_the_start(s):
    """b dragged above and left of a: the document shifts so nothing is negative; undo restores."""
    p = s.write_doc("s.quire", [math(0, "a := 2", 0, 0), math(1, "b := 3", 90, 90)])
    s.start(p)
    s.shot("open")
    s.drag(155, 160, 25, 40)
    s.shot("dragged")
    a, b = places(s, p)
    check(a[0] > 0 and a[1] > 0, "a was not shifted: %r %r" % (a, b))
    check(b[0] >= 0 and b[1] >= 0 and b[0] < a[0] and b[1] < a[1], "b not above and left: %r %r" % (a, b))
    check(a[0] - b[0] > 30 and a[1] - b[1] > 20, "b not where dropped: %r %r" % (a, b))
    s.key("z", ctrl=True)
    s.shot("undone")
    check(places(s, p) == [[0, 0], [90, 90]], "undo: %r" % places(s, p))


if __name__ == "__main__":
    for name in list(drive.SCENARIOS):
        if not name.startswith("p-store2-"):
            del drive.SCENARIOS[name]
    sys.exit(drive.main())
