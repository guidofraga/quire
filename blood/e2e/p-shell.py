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


if __name__ == "__main__":
    for name in list(drive.SCENARIOS):
        if name not in MINE:
            del drive.SCENARIOS[name]
    sys.exit(drive.main())
