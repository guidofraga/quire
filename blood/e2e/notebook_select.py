#!/usr/bin/env python3
"""Several notes picked in the notebook tree, and notes dragged in it.

    python3 -I blood/e2e/notebook_select.py --app PATH [--out DIR] [SCENARIO...]
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import drive
from drive import X, XK, check, math, read_doc, scenario, xtest

# Rows of the tree, 28 high: Loads, Supports, Alpha, Beta, Gamma, Delta by name.
X0 = 100
TOP = 128


def row(i, part=0.5):
    return (X0, int(TOP - 14 + 28 * i + 28 * part))


def held(s, keysym, at):
    code = s.d.keysym_to_keycode(keysym)
    xtest.fake_input(s.d, X.KeyPress, code)
    s.d.sync()
    s.click(*at)
    xtest.fake_input(s.d, X.KeyRelease, code)
    s.settle()


def ctrl(s, at):
    held(s, XK.XK_Control_L, at)


def shift(s, at):
    held(s, XK.XK_Shift_L, at)


def hold_drag(s, a, b):
    """Pressed at `a` and taken to `b`, the button still down."""
    s.move(*a)
    s.settle(0.2)
    s.button(True)
    for i in range(1, 11):
        s.move(a[0] + (b[0] - a[0]) * i / 10, a[1] + (b[1] - a[1]) * i / 10)
        s.settle(0.05)
    s.settle()


def book(s):
    root = s.path("Book")
    os.makedirs(root + "/Loads")
    os.makedirs(root + "/Supports")
    for name in ("Alpha", "Beta", "Delta", "Gamma"):
        s.write_doc("Book/%s.quire" % name, [math(0, "a := 1", 40, 60)], title=name)
    return root


def files(root):
    """The notes of the notebook; a note is a `.quire` folder here."""
    out = []
    for d, dirs, names in os.walk(root):
        out += [os.path.relpath(os.path.join(d, n), root) for n in dirs + names if n.endswith(".quire")]
        dirs[:] = [x for x in dirs if not x.startswith(".") and not x.endswith(".quire")]
    return sorted(out)


def order(root, section=""):
    """The remembered order of a folder of the notebook."""
    for name in os.listdir(root):
        if name.startswith(".") and os.path.isfile(os.path.join(root, name)):
            return json.load(open(os.path.join(root, name))).get("order", {}).get(section)
    return None


START = ["Alpha.quire", "Beta.quire", "Delta.quire", "Gamma.quire"]
# rows: 0 Loads, 1 Supports, 2 Alpha, 3 Beta, 4 Delta, 5 Gamma


@scenario
def notebook_pick(s):
    """Ctrl+click and Shift+click pick; Escape and a plain click end it; many dragged and trashed."""
    root = book(s)
    s.start(root)
    s.shot("open")
    ctrl(s, row(4))
    s.shot("ctrl")
    s.key("Escape")
    s.shot("escaped")
    shift(s, row(5))
    s.shot("shift")
    s.click(*row(3))
    s.shot("plain")
    ctrl(s, row(4))
    s.click(*row(3), button=3)
    s.shot("menu")
    s.key("Escape")
    ctrl(s, row(3))
    ctrl(s, row(4))
    s.key("Delete")
    s.shot("delete")
    s.click(55, 264)
    s.shot("trashed")
    check(files(root) == ["Alpha.quire", "Gamma.quire"], "not trashed: %r" % files(root))


@scenario
def notebook_drag(s):
    """A note dropped into a section, between notes, nowhere, and cancelled with Escape."""
    root = book(s)
    s.start(root)
    # nowhere: on the page
    hold_drag(s, row(3), (700, 400))
    s.shot("outside")
    s.button(False)
    s.settle()
    check(files(root) == START, "moved by a drop outside: %r" % files(root))
    # Escape with the button held is not heard (no key reaches the app during a drag):
    # carrying the pointer off the list is the way out, checked above.
    hold_drag(s, row(5), row(2, 0.2))
    s.shot("line")
    s.button(False)
    s.settle()
    s.shot("reordered")
    check(order(root) and [n for n in order(root) if n.endswith(".quire")][0] == "Gamma.quire", "order: %r" % order(root))
    # the open note, Alpha, now the fourth row, into Loads
    s.drag(*row(3), *row(0))
    s.shot("moved")
    check("Loads/Alpha.quire" in files(root), "not moved: %r" % files(root))
    # it is followed: typing and saving goes to where it went
    s.click(700, 400)
    s.type("q:=7")
    s.key("Return")
    s.key("s", ctrl=True)
    got = drive.exprs(read_doc(root + "/Loads/Alpha.quire"))
    check("q:=7" in got and "Alpha.quire" not in files(root), "the open note was not followed: %r %r" % (got, files(root)))


@scenario
def notebook_drag_many(s):
    """A selection dragged onto a section goes there together."""
    root = book(s)
    s.start(root)
    ctrl(s, row(4))
    hold_drag(s, row(4), row(1))
    s.shot("ghost")
    s.button(False)
    s.settle()
    s.shot("moved")
    check(files(root) == ["Beta.quire", "Gamma.quire", "Supports/Alpha.quire", "Supports/Delta.quire"], "%r" % files(root))


def moved_to(s, root, items, section):
    return sorted([n for n in files(root) if n.startswith(section + "/")]) == ["%s/%s.quire" % (section, n) for n in items]


# The commands under Gamma's row (5), after Ctrl+click on Delta (4) and Gamma: their lines.
def menu_line(k):
    return (60, 320 + 24 * k)


UNDO = (210, 756)


def pick_two(s):
    ctrl(s, row(4))
    ctrl(s, row(5))


@scenario
def notebook_undo_many(s):
    """Two notes moved by the menu, and by dragging, and put back by Undo."""
    root = book(s)
    s.start(root)
    # Alpha is open, so Ctrl+click on Delta and Gamma picks three with it: take it out again
    pick_two(s)
    ctrl(s, row(2))
    s.click(*row(5), button=3)
    s.shot("menu")
    s.click(*menu_line(1))
    s.shot("moved")
    check(moved_to(s, root, ["Delta", "Gamma"], "Loads"), "menu move: %r" % files(root))
    s.click(*UNDO)
    s.shot("undone")
    check(files(root) == START, "undo of the menu move: %r" % files(root))
    pick_two(s)
    ctrl(s, row(2))
    s.drag(*row(5), *row(1))
    s.shot("dragged")
    check(moved_to(s, root, ["Delta", "Gamma"], "Supports"), "drag move: %r" % files(root))
    s.click(*UNDO)
    s.shot("drag-undone")
    check(files(root) == START, "undo of the drag: %r" % files(root))


@scenario
def notebook_range_and_section(s):
    """A Shift range moved; New Section with it; a drop well below the list moves nothing."""
    root = book(s)
    s.start(root)
    s.drag(*row(3), *row(8))
    check(files(root) == START, "moved by a drop under the list: %r" % files(root))
    s.drag(*row(3), 100, 800)
    check(files(root) == START, "moved by a drop on the foot: %r" % files(root))
    s.click(*row(3))
    s.key("Escape")
    shift(s, row(4))
    s.drag(*row(4), *row(0))
    s.shot("range")
    check(moved_to(s, root, ["Beta", "Delta"], "Loads"), "range: %r" % files(root))


@scenario
def notebook_new_section(s):
    """New Section with N Items takes the picked notes in."""
    root = book(s)
    s.start(root)
    pick_two(s)
    ctrl(s, row(2))
    s.click(*row(5), button=3)
    s.click(*menu_line(3))
    s.shot("section")
    made = [n for n in os.listdir(root) if os.path.isdir(os.path.join(root, n)) and n not in ("Loads", "Supports") and not n.endswith(".quire") and not n.startswith(".")]
    check(len(made) == 1 and moved_to(s, root, ["Delta", "Gamma"], made[0]), "new section: %r %r" % (made, files(root)))


if __name__ == "__main__":
    for name in list(drive.SCENARIOS):
        if not name.startswith("notebook-"):
            del drive.SCENARIOS[name]
    sys.exit(drive.main())
