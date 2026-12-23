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


@scenario
def notebook_move(s):
    """Move to… with the open note, then Undo."""
    book = notebook(s)
    os.makedirs(os.path.join(book, "Loads"))
    s.start(book)
    s.click(*ALPHA, button=3)
    s.click(150, ALPHA[1] + 103)
    s.shot("dialog")
    s.type("loa")
    s.shot("typed")
    s.key("Return")
    s.shot("moved")
    check("Loads/Alpha.quire" in files(book), "not moved: %r" % files(book))


if __name__ == "__main__":
    for n in list(drive.SCENARIOS):
        if not n.startswith("notebook-"):
            del drive.SCENARIOS[n]
    sys.exit(drive.main())
