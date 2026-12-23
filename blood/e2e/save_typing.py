"""Saving in the middle of typing in a note, by Ctrl+S or by itself, takes no key away and closes no
editor. (In a document of its own Ctrl+S ends the edit, as the original: App.tsx `save`.)

python3 -I blood/e2e/save_typing.py [scenario ...] --app PATH
"""
import glob
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import drive  # noqa: E402
import text_clip as tc  # noqa: E402
from drive import check, math  # noqa: E402

PARTS = ["12", "34", "56", "78"]


def read(path):
    f = path if os.path.isfile(path) else os.path.join(path, "document.json")
    return [(r.get("expr") or r.get("text") or "").replace(" ", "") for r in json.load(open(f))["regions"]]


def note(s, body, start, ctrl_s):
    book = os.path.join(s.tmp, "book")
    os.makedirs(book)
    path = s.write_doc("n.quire", body)
    os.rename(path, os.path.join(book, "n.quire"))
    path = os.path.join(book, "n.quire")
    s.start(book)
    s.settle(0.5)
    s.click(110, 175)
    s.settle(0.8)
    s.shot("open")
    start(path)
    # long enough each time for the note to save itself
    for part in PARTS:
        s.type(part)
        if ctrl_s:
            s.key("s", ctrl=True)
        s.settle(0.5 if ctrl_s else 1.5)
    s.shot("typed")
    before = read(path)
    s.key("s", ctrl=True)
    s.settle(0.8)
    return before, read(path)


def formula(ctrl_s):
    def run(s):
        def start(path):
            s.click(800, 500)
            s.type("q:=")
        before, got = note(s, [math(0, "a := 2", 40, 60)], start, ctrl_s)
        check("q:=12345678" in before, "not on disk before the last Ctrl+S: %r" % before)
        check("q:=12345678" in got, "formula: %r, before the last Ctrl+S %r" % (got, before))
    run.__doc__ = "A formula typed while its note is saved."
    run.__name__ = "note_formula_" + ("ctrl_s" if ctrl_s else "by_itself")
    return run


def in_text(ctrl_s, inside):
    def run(s):
        def start(path):
            s.click(251 + 248, 74)
            s.key("Return")
            s.key("End")
            s.settle(0.5)
            if inside:
                s.type(" $$")
        before, got = note(s, [tc.text(0, "one")], start, ctrl_s)
        want = ["one$`12345678`" if inside else "one12345678"]
        check(before == want, "not on disk before the last Ctrl+S: %r" % before)
        check(got == want, "text: %r, before %r" % (got, before))
    run.__doc__ = "A text, or a formula inside it, typed while its note is saved."
    run.__name__ = "note_text_" + ("formula_" if inside else "") + ("ctrl_s" if ctrl_s else "by_itself")
    return run


def killed_with_a_line_open(s):
    """A document of its own: the recovery copy holds the open line, also after the app is killed."""
    p = s.write_doc("k.quire", [math(0, "a := 2", 40, 60)])
    s.start(p)
    s.click(800, 500)
    s.type("q:=1234")
    s.settle(5.0)
    s.proc.kill()
    s.proc.wait()
    copies = glob.glob(os.path.join(s.tmp, "config", "quire", "recovery*"))
    held = [r.get("expr", "").replace(" ", "") for c in copies for r in json.load(open(c))["doc"]["regions"]]
    check("q:=1234" in held, "the copy lacks the open line: %r" % held)
    check(read(p) == ["a:=2"], "the document itself was written: %r" % read(p))
    s.start(p)
    s.settle(1.5)
    s.shot("offered")


def escape_is_saved_again(s):
    """A line saved while open and then given up, erased or undone leaves the note again."""
    def start(path):
        s.click(800, 500)
        s.type("q:=")
    before, got = note(s, [math(0, "a := 2", 40, 60)], start, False)
    s.click(800, 560)
    s.type("z:=9")
    s.settle(2.0)
    path = os.path.join(s.tmp, "book", "n.quire")
    check("z:=9" in read(path), "the open line is not on disk: %r" % read(path))
    s.key("BackSpace", times=8)
    s.settle(2.0)
    check(read(path) == got, "the erased line stayed: %r, wanted %r" % (read(path), got))


ALL = [killed_with_a_line_open, escape_is_saved_again] + [formula(c) for c in (True, False)] + [in_text(c, i) for c in (True, False) for i in (True, False)]

if __name__ == "__main__":
    drive.SCENARIOS.clear()
    for f in ALL:
        drive.scenario(f)
    sys.exit(drive.main())
