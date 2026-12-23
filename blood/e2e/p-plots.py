#!/usr/bin/env python3
"""What an edit changed, said after real keys in the formula (changes.ts).

    python3 -I blood/e2e/p-plots.py --app PATH [--out DIR]
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import drive
from drive import check, exprs, math, saved_in, scenario

HERE_NAMES = set(drive.SCENARIOS)


def toast(s):
    """Whether the dark pill shows at the foot of the window."""
    w = min(s.win.get_geometry().width, 1600)
    data = s.pixels()
    dark = 0
    for x in range(500, 780):
        at = (770 * w + x) * 4
        dark += data[at] < 120 and data[at + 1] < 120 and data[at + 2] < 120
    return dark > 200


@scenario
def changes_said(s):
    """Typing in a definition says nothing until the edit ends, then names it and counts."""
    p = s.write_doc("c.quire", [math(0, "L := 6", 40, 60), math(1, "M := L*9 =", 40, 120), math(2, "M <= 60", 40, 180)])
    s.start(p)
    s.shot("before")
    s.click(127, 135, times=2)
    s.shot("editing")
    s.key("End")
    s.shot("end")
    s.key("BackSpace")
    s.shot("erased")
    s.type("8")
    s.shot("typed")
    check(not toast(s), "said before the edit ended")
    s.key("Escape")
    s.key("Escape")
    s.shot("said")
    check(toast(s), "nothing said after the edit")
    s.key("s", ctrl=True)
    got = exprs(saved_in(s, p))
    check(got[0] == "L:=8", "saved %r" % (got,))


MINE = [n for n in drive.SCENARIOS if n not in HERE_NAMES]

if __name__ == "__main__":
    if not [a for a in sys.argv[1:] if a in drive.SCENARIOS] and "--list" not in sys.argv:
        sys.argv += MINE
    sys.exit(drive.main())
