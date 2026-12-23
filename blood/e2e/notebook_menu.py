#!/usr/bin/env python3
"""The notebook tree's menu: duplicate, a section's colour, Move to…, undo, the Trash.

    python3 -I blood/e2e/notebook_menu.py --app PATH [--out DIR] [SCENARIO...]
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import drive
from drive import check, scenario
from panels import notebook


def files(book):
    out = []
    for d, dirs, names in os.walk(book):
        # a note is a folder (.quire) or a file
        out += [os.path.relpath(os.path.join(d, n), book) for n in dirs + names if n.endswith(".quire")]
    return sorted(out)


LOADS, ALPHA, BETA = (100, 128), (100, 156), (100, 184)


@scenario
def notebook_duplicate(s):
    """Duplicate on a note's menu: the copy is written beside it."""
    book = notebook(s)
    os.makedirs(os.path.join(book, "Loads"))
    s.start(book)
    s.click(*BETA, button=3)
    s.shot("menu")
    s.click(150, BETA[1] + 75)
    s.shot("copy")
    check(files(book) == ["Alpha.quire", "Beta copy.quire", "Beta.quire"], "files: %r" % files(book))


def meta(book):
    if not os.path.exists(os.path.join(book, ".quire-notebook.json")):
        return ""  # removed once there is nothing to remember
    with open(os.path.join(book, ".quire-notebook.json")) as f:
        return f.read()


@scenario
def notebook_colour(s):
    """A section's colour: chosen from the dots, drawn in the tree, cleared."""
    book = notebook(s)
    os.makedirs(os.path.join(book, "Loads"))
    s.start(book)
    s.click(*LOADS, button=3)
    s.shot("menu")
    s.click(202, LOADS[1] + 152)
    s.shot("green")
    check("#30a46c" in meta(book), "no colour: %r" % meta(book))
    s.click(*LOADS, button=3)
    s.click(122, LOADS[1] + 152)
    s.shot("none")
    check("#30a46c" not in meta(book), "still coloured: %r" % meta(book))


@scenario
def notebook_move(s):
    """Move to… with the open note, then Undo."""
    book = notebook(s)
    os.makedirs(os.path.join(book, "Loads"))
    s.start(book)
    # work not yet written goes with the note
    s.click(600, 400)
    s.type("q:=5")
    s.shot("edited")
    s.click(*ALPHA, button=3)
    s.click(150, ALPHA[1] + 103)
    s.shot("dialog")
    s.type("loa")
    s.shot("typed")
    s.key("Return")
    s.shot("moved")
    check("Loads/Alpha.quire" in files(book), "not moved: %r" % files(book))
    with open(os.path.join(book, "Loads", "Alpha.quire", "document.json")) as f:
        text = f.read()
        check('q:=5' in text.replace(' ', ''), "the edit was lost: %r" % text)
    s.click(214, 755)
    s.shot("undone")
    check("Alpha.quire" in files(book) and "Loads/Alpha.quire" not in files(book), "not undone: %r" % files(book))


@scenario
def notebook_trash(s):
    """A section with the open note in it: asked first, then to the Trash."""
    book = notebook(s)
    os.makedirs(os.path.join(book, "Loads"))
    os.rename(os.path.join(book, "Alpha.quire"), os.path.join(book, "Loads", "Alpha.quire"))
    s.start(book)
    s.click(*LOADS, button=3)
    s.click(150, LOADS[1] + 180)
    s.shot("ask")
    check("Loads/Alpha.quire" in files(book), "gone before the answer: %r" % files(book))
    s.key("Escape")
    check("Loads/Alpha.quire" in files(book), "gone after Escape: %r" % files(book))
    s.click(*LOADS, button=3)
    s.click(150, LOADS[1] + 180)
    s.shot("ask2")
    s.click(769, 220)
    s.shot("trashed")
    check(files(book) == ["Beta.quire"], "still there: %r" % files(book))
    trash = os.path.join(s.tmp, "data", "Trash", "files")
    check(os.path.isdir(trash) and os.listdir(trash), "nothing in the Trash")


@scenario
def notebook_move_section(s):
    """A section holding the open, edited note moved into another: the note is followed."""
    book = notebook(s)
    os.makedirs(os.path.join(book, "Loads"))
    os.makedirs(os.path.join(book, "Zeta"))
    os.rename(os.path.join(book, "Alpha.quire"), os.path.join(book, "Loads", "Alpha.quire"))
    s.start(book)
    s.click(600, 400)
    s.type("q:=5")
    s.click(*LOADS, button=3)
    s.click(150, LOADS[1] + 104)
    s.type("zet")
    s.key("Return")
    s.shot("moved")
    moved = os.path.join(book, "Zeta", "Loads", "Alpha.quire")
    check(os.path.isdir(moved), "not moved: %r" % files(book))
    with open(os.path.join(moved, "document.json")) as f:
        check("q:=5" in f.read().replace(" ", ""), "the edit was lost")


if __name__ == "__main__":
    for n in list(drive.SCENARIOS):
        if not n.startswith("notebook-"):
            del drive.SCENARIOS[n]
    sys.exit(drive.main())
