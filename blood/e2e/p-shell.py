#!/usr/bin/env python3
"""Parity scenarios for the shell: recovery copies and what else only a running app shows.

    python3 -I blood/e2e/p-shell.py --app PATH [--out DIR] [SCENARIO...]
"""
import glob
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import drive
from drive import check, exprs, math, read_doc, scenario
from panels import notebook

MINE = []


def mine(f):
    MINE.append(f.__name__.replace("_", "-"))
    return scenario(f)


def copies(s):
    return sorted(glob.glob(os.path.join(s.tmp, "config", "quire", "recovery*")))


def kept(s):
    out = []
    for p in copies(s):
        with open(p) as f:
            out += exprs(json.load(f)["doc"])
    return out


def open_one(s):
    p = s.write_doc("r.quire", [math(0, "a := 2", 40, 60)])
    s.start(p)
    return p


@mine
def recovery_keeps_latest(s):
    """The copy follows later edits, not only the first, and goes once the document is saved."""
    p = open_one(s)
    s.click(*drive.OUTSIDE)
    check(not copies(s), "a clean document has a copy: %r" % copies(s))
    drive.add_math(s, "x:=2")
    s.settle(4.0)
    check("x:=2" in kept(s), "no copy of the first edit: %r" % kept(s))
    drive.add_math(s, "y:=3")
    s.settle(4.0)
    check("y:=3" in kept(s), "the copy did not follow: %r" % kept(s))
    s.key("s", ctrl=True)
    s.settle(1.0)
    check("y:=3" in exprs(read_doc(p)), "not saved")
    check(not copies(s), "the copy outlived the save: %r" % copies(s))


@mine
def recovery_waits_for_a_pause(s):
    """Nothing is written while the typing goes on; saved before the pause, nothing is left."""
    open_one(s)
    s.click(*drive.OUTSIDE)
    drive.add_math(s, "x:=4")
    s.settle(1.2)
    drive.add_math(s, "w:=5")
    s.settle(1.2)
    check(not copies(s), "written before the pause: %r" % copies(s))
    s.key("s", ctrl=True)
    s.settle(4.0)
    check(not copies(s), "a copy after the save: %r" % copies(s))


@mine
def recovery_old_copy_kept(s):
    """A copy an earlier run left and nobody answered about survives a clean run."""
    old = os.path.join(s.tmp, "config", "quire")
    os.makedirs(old, exist_ok=True)
    old = os.path.join(old, "recovery-blood-2000-01-01.json")
    with open(old, "w") as f:
        json.dump({"doc": {"format": "quire/1", "meta": {}, "regions": [math(0, "old := 1")]}}, f)
    p = open_one(s)
    s.settle(4.0)
    s.click(*drive.OUTSIDE)
    drive.add_math(s, "x:=2")
    s.settle(4.0)
    check(os.path.exists(old) and len(copies(s)) == 2, "own copy beside the old one: %r" % copies(s))
    s.key("s", ctrl=True)
    s.settle(1.0)
    check(copies(s) == [old], "after the save: %r" % copies(s))


def add_in_note(s, text):
    """The Math button, where it is with the notebook's tree open."""
    s.click(565, 20)
    s.type(text)
    s.key("Return")


def text_of(folder):
    with open(os.path.join(folder, "document.json")) as f:
        return f.read().replace(" ", "")


@mine
def note_saves_itself(s):
    """A note of a notebook is on disk shortly after a change, and when the window is closed."""
    book = notebook(s)
    note = os.path.join(book, "Alpha.quire")
    s.start(book)
    add_in_note(s, "q:=5")
    s.settle(2.0)
    s.shot("saved")
    check("q:=5" in text_of(note), "not written after the pause")
    check(not copies(s), "a recovery copy of a saved note: %r" % copies(s))
    add_in_note(s, "w:=6")
    s.close_window()
    check("w:=6" in text_of(note), "not written on closing")
    check(not s.alive(), "the window did not close")


@mine
def note_save_refused(s):
    """A note that cannot be written keeps its change, a copy of it, and is tried again."""
    book = notebook(s)
    note = os.path.join(book, "Alpha.quire")
    s.start(book)
    os.chmod(note, 0o500)
    try:
        add_in_note(s, "q:=5")
        s.settle(5.0)
        s.shot("refused")
        check("q:=5" not in text_of(note), "written into a read-only folder")
        check("q:=5" in kept(s), "no recovery copy: %r" % kept(s))
    finally:
        os.chmod(note, 0o700)
    s.settle(9.0)
    s.shot("retried")
    check("q:=5" in text_of(note), "not tried again")
    check(not copies(s), "the copy outlived the save: %r" % copies(s))


def disk_now(folder):
    with open(os.path.join(folder, "document.json")) as f:
        return exprs(json.load(f))


@mine
def conflict_takes_no_typed_key(s):
    """The changed-on-disk question opens while typing: no key of the burst answers it."""
    book = notebook(s)
    note = os.path.join(book, "Alpha.quire")
    s.start(book)
    with open(os.path.join(note, "document.json")) as f:
        theirs = json.load(f)
    theirs["regions"] = [math(0, "other := 7", 40, 60)]
    with open(os.path.join(note, "document.json"), "w") as f:
        json.dump(theirs, f)
    add_in_note(s, "q:=5")
    s.settle(2.0)
    s.shot("asked")
    asked = s.pixels()
    for text in ("w:=6", "e:=1"):
        s.type(text)
        for k in ("Return", "Return", "space", "Return"):
            s.key(k)
    s.settle(1.0)
    s.shot("after-burst")
    check(disk_now(note) == ["other:=7"], "a typed key answered: %r" % disk_now(note))
    check(s.pixels() == asked, "the question changed under the burst")
    check("q:=5" in kept(s), "what was typed is not kept: %r" % kept(s))
    s.key("Tab")
    s.shot("tabbed")
    check(s.pixels() != asked, "Tab focuses nothing")
    check(disk_now(note) == ["other:=7"], "Tab answered")
    s.key("Return")
    s.settle(1.0)
    s.shot("cancelled")
    check(disk_now(note) == ["other:=7"], "the first button is Cancel: %r" % disk_now(note))
    check("q:=5" in kept(s), "lost on cancel: %r" % kept(s))


@mine
def warnings_banner(s):
    """A document opened with a damaged part: the banner, its Details, Esc, and dismissing it."""
    p = s.write_doc("w.quire", [math(0, "a := 2", 40, 60)])
    with open(os.path.join(p, "results.json"), "w") as f:
        f.write("{")
    s.start(p)
    # still there after a while, and after something else is done
    s.settle(5.0)
    s.click(*drive.OUTSIDE)
    s.shot("banner")
    up = s.pixels()
    s.click(704, 73)
    s.shot("details")
    listed = s.pixels()
    check(listed != up, "Details opened nothing")
    s.key("Escape")
    s.click(*drive.OUTSIDE)
    s.click(759, 73)
    s.shot("dismissed")
    gone = s.pixels()
    check(gone != up and gone != listed, "the banner was not dismissed")


@mine
def note_breadcrumb(s):
    """The sections above the open note stand before its name; a click on the name renames it."""
    book = s.path("Book")
    os.makedirs(book)
    s.write_doc("Book/Mechanics/Friction.quire", [math(0, "a := 1", 40, 60)], title="Friction")
    s.start(book)
    s.shot("crumbs")
    plain = s.pixels()
    s.click(440, 20)
    s.shot("rename")
    check(s.pixels() != plain, "a click on the name did nothing")


@mine
def welcome_with_recovery(s):
    """Work left by a crash is offered at a start with no document, over or before Welcome."""
    old = os.path.join(s.tmp, "config", "quire")
    os.makedirs(old, exist_ok=True)
    with open(os.path.join(old, "recovery-blood-2000-01-01.json"), "w") as f:
        json.dump({"doc": {"format": "quire/1", "meta": {}, "regions": [math(0, "old := 1")]}}, f)
    s.start()
    s.settle(1.0)
    s.shot("start")


if __name__ == "__main__":
    for name in list(drive.SCENARIOS):
        if name not in MINE:
            del drive.SCENARIOS[name]
    sys.exit(drive.main())
