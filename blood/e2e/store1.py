#!/usr/bin/env python3
"""store.ts by keys: Ctrl+Enter's page break makes room and takes the line below it along, and
Delete closes the gap a line leaves.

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


if __name__ == "__main__":
    for name in list(drive.SCENARIOS):
        if not name.startswith("store1-"):
            del drive.SCENARIOS[name]
    sys.exit(drive.main())
