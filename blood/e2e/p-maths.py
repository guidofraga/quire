#!/usr/bin/env python3
"""The `\\` list of a text, by real keys and clicks.

    python3 -I blood/e2e/p-maths.py --app PATH [--out DIR] [SCENARIO...]
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import drive
from drive import check, read_doc, saved_in, scenario

LEFT, TOP = 51, 74


@scenario
def text_backslash_list(s):
    """`\\alp` in a text lists symbols; Enter puts the letter where the name stood."""
    p = s.write_doc("t.quire", [{"id": "t", "kind": "text", "at": [0, 0], "width": 640, "text": "angle "}])
    s.start(p)
    s.click(LEFT + 200, TOP)
    s.key("Return")
    s.key("End")
    s.type("\\alp")
    s.settle(1.0)
    s.shot("list")
    s.key("Return")
    s.settle(0.5)
    s.shot("picked")
    s.click(LEFT + 300, TOP + 300)
    saved_in(s, p)
    got = read_doc(p)["regions"][0]["text"]
    check("α" in got and "alp" not in got, "the text is %r" % got)


TYPED = [
    ("+x", "\\+x"),
    ("1.x", "1\\.x"),
    ("***", "\\*\\*\\*"),
    ("``` a", "\\`\\`\\` a"),
    ("- x", "\\- x"),
    ("1. x", "1\\. x"),
    ("# x", "\\# x"),
    ("> x", "\\> x"),
    ("| x |", "\\| x \\|"),
    ("[^1]: x", "\\[\\^1\\]: x"),
]


@scenario
def text_typed_stays(s):
    """What would start a block or mark words is stored escaped: nothing typed is lost."""
    for n, (typed, stored) in enumerate(TYPED):
        p = s.write_doc("k%d.quire" % n, [{"id": "t", "kind": "text", "at": [0, 0], "width": 640, "text": "start"}])
        s.start(p)
        s.click(LEFT + 200, TOP)
        s.key("Return")
        s.key("a", ctrl=True)
        s.type(typed)
        s.settle(0.4)
        if n == 0:
            s.shot("typed")
        s.key("s", ctrl=True)
        s.settle(0.8)
        got = read_doc(p)["regions"][0]["text"]
        check(got == stored, "typed %r, saved %r" % (typed, got))


@scenario
def text_deletes_exactly(s):
    """Ctrl+Backspace, Delete and Ctrl+Delete take what stood beside the caret, no more."""
    p = s.write_doc("d.quire", [{"id": "t", "kind": "text", "at": [0, 0], "width": 640, "text": "start"}])
    s.start(p)
    s.click(LEFT + 200, TOP)
    s.key("Return")
    s.key("a", ctrl=True)

    s.type("-x one two")
    s.key("BackSpace", ctrl=True)
    s.key("Home")
    s.key("Right")
    s.key("Delete")
    s.type(" ")
    s.key("Delete", ctrl=True)
    s.shot("deleted")
    s.key("s", ctrl=True)
    s.settle(0.8)
    got = read_doc(p)["regions"][0]["text"]
    # "-x one " lost "two" and the x, a space was typed, then " one" went
    check(got == "\\-  ", "saved %r" % got)


if __name__ == "__main__":
    for name in list(drive.SCENARIOS):
        if name not in ("text-backslash-list", "text-typed-stays", "text-deletes-exactly"):
            del drive.SCENARIOS[name]
    sys.exit(drive.main())
