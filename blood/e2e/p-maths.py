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


if __name__ == "__main__":
    for name in list(drive.SCENARIOS):
        if name != "text-backslash-list":
            del drive.SCENARIOS[name]
    sys.exit(drive.main())
