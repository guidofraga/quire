#!/usr/bin/env python3
"""What an edit changed, said after real keys in the formula (changes.ts).

    python3 -I blood/e2e/p-plots.py --app PATH [--out DIR]
"""
import os
import sys
import time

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


def tint(s):
    """The blue of the definition's tint, beside its `L`: how far the pixel is from grey."""
    w = min(s.win.get_geometry().width, 1600)
    at = (124 * w + 130) * 4
    px = s.pixels()[at:at + 3]
    return px[0] - px[2]


def cpu(s):
    """The app's processor seconds so far."""
    with open("/proc/%d/stat" % s.proc.pid) as f:
        fields = f.read().rsplit(")", 1)[1].split()
    return (int(fields[11]) + int(fields[12])) / os.sysconf("SC_CLK_TCK")


@scenario
def changes_fade(s):
    """The tint fades over 1.6 s, and then nothing keeps the app busy."""
    p = s.write_doc("f.quire", [math(0, "L := 6", 40, 60), math(1, "M := L*9 =", 40, 120)])
    s.start(p)
    s.click(127, 135, times=2)
    s.key("End")
    s.key("BackSpace")
    s.type("8")
    start = time.time()
    s.key("Escape")
    seen = []
    while time.time() - start < 4.0:
        seen.append((round(time.time() - start, 2), tint(s)))
        time.sleep(0.15)
    print(seen)
    low = min(v for _, v in seen)
    early = max(v for _, v in seen)
    held = [v for t, v in seen if 0.6 < t < 0.95]
    gone = [t for t, v in seen if v <= low + 2]
    check(early - low > 10 and held and min(held) > low + 3, "gone too soon: %r" % seen)
    check(gone and gone[0] < 2.5, "still tinted after 2.5 s: %r" % seen)
    time.sleep(2.0)
    was = cpu(s)
    time.sleep(3.0)
    busy = cpu(s) - was
    print("idle cpu %.2f s in 3 s" % busy)
    time.sleep(3.0)
    was = cpu(s)
    time.sleep(3.0)
    print("later: %.2f" % (cpu(s) - was))
    check(cpu(s) - was < 0.05, "busy when nothing fades")


LOCKED = "Before the table.\n\n| a   | b |\n|-----|---|\n| one | 2 |\n\n```\ncode here\n```\n\nAfter it."


@scenario
def locked_text(s):
    """A text with a table and code opens as shown: typing beside them stores them as they were."""
    p = s.write_doc("t.quire", [{"id": "t", "kind": "text", "at": [40, 60], "text": LOCKED}])
    s.start(p)
    s.shot("before")
    s.click(150, 135, times=2)
    s.shot("editing")
    s.key("End")
    s.type("Z")
    # into the paragraph above the table, then between the two cells
    s.click(199, 137)
    s.key("End")
    s.type("Y")
    s.click(125, 181)
    s.shot("typed")
    s.key("Escape")
    s.key("Escape")
    got = saved_in(s, p)["regions"][0]["text"]
    want = LOCKED.replace("table.", "table.Y", 1).replace("After it.", "After it.Z")
    check(got == want, "saved %r" % got)


@scenario
def locked_block(s):
    """A table in a text is one thing: clicked, removed, put back, cut and pasted elsewhere."""
    table = "| a   | b |\n|-----|---|\n| one | 2 |"
    text = "Before the table.\n\n" + table + "\n\nAfter it."
    p = s.write_doc("l.quire", [{"id": "t", "kind": "text", "at": [40, 60], "text": text}])

    without = "Before the table.\n\nAfter it."

    def edit():
        s.stop_app()
        s.write_doc("l.quire", [{"id": "t", "kind": "text", "at": [40, 60], "text": text}])
        s.start(p)
        s.click(150, 135, times=2)

    def saved():
        return saved_in(s, p)["regions"][0]["text"]

    edit()
    s.click(125, 181)
    s.shot("selected")
    s.key("Delete")
    s.shot("deleted")
    check(saved() == without, "Delete on the selected table: %r" % saved())
    edit()
    s.click(125, 181)
    s.key("BackSpace")
    check(saved() == without, "Backspace on the selected table: %r" % saved())
    edit()
    s.click(125, 181)
    s.key("Delete")
    s.key("z", ctrl=True)
    s.shot("undone")
    check(saved() == text, "undo: %r" % saved())
    edit()
    s.key("a", ctrl=True)
    s.key("Delete")
    check(saved() == "", "Ctrl+A, Delete: %r" % saved())
    edit()
    s.click(125, 181)
    s.key("x", ctrl=True)
    s.shot("cut")
    s.key("End", ctrl=True)
    s.click(150, 160)
    s.key("End")
    s.key("v", ctrl=True)
    time.sleep(0.5)
    s.shot("pasted")
    got = saved()
    check(got == without + "\n\n" + table, "moved by cut and paste: %r" % got)
    # a text of nothing but a table opens as shown too
    s.stop_app()
    s.write_doc("l.quire", [{"id": "t", "kind": "text", "at": [40, 60], "text": table}])
    s.start(p)
    s.click(125, 150, times=2)
    s.click(125, 150)
    s.shot("alone")
    s.key("Delete")
    check(saved() == "", "a table alone: %r" % saved())


MINE = [n for n in drive.SCENARIOS if n not in HERE_NAMES]

if __name__ == "__main__":
    if not [a for a in sys.argv[1:] if a in drive.SCENARIOS] and "--list" not in sys.argv:
        sys.argv += MINE
    sys.exit(drive.main())
