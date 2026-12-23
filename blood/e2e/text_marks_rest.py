#!/usr/bin/env python3
"""A text looks the same while it is edited as at rest (only the caret is added)."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import drive
from drive import check, scenario

CASES = {"math": "Area $`b h` here", "frac": "Area $`a/b` here", "code": "A `code` end", "colour": "A [red]{color=red} end"}


@scenario
def rest_and_editing(s):
    worst = {}
    for name, src in CASES.items():
        p = s.write_doc(name + ".quire", [{"id": "t0", "kind": "text", "at": [0, 0], "width": 640, "text": src}])
        s.start(p)
        s.settle(1.0)
        s.shot(name + "-rest")
        a = s.pixels()
        s.click(51 + 500, 74)
        s.key("Return")
        s.settle(1.0)
        s.shot(name + "-edit")
        b = s.pixels()
        # the words only: x 45..230, y 60..92 of the 1280 wide window
        worst[name] = sum(1 for y in range(60, 92) for x in range(45, 230)
                          if a[(y * 1280 + x) * 4:(y * 1280 + x) * 4 + 3] != b[(y * 1280 + x) * 4:(y * 1280 + x) * 4 + 3])
    print(worst)
    # a caret is at most two pixels wide and a line high
    check(all(v <= 50 for v in worst.values()), "differs: %r" % worst)


if __name__ == "__main__":
    for n in list(drive.SCENARIOS):
        if n != "rest-and-editing":
            del drive.SCENARIOS[n]
    sys.exit(drive.main())
