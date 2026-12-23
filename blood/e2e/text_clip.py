#!/usr/bin/env python3
"""Copy, cut and paste inside the text edited as shown, on drive.py's private X server.

    python3 -I blood/e2e/text_clip.py --app PATH
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import drive
from drive import X, check
from clipboard import Other

COPY, PASTE = (97, 199), (97, 223)
CUT = (97, 175)  # in the menu of a right click at (75, 76)
OUTSIDE = "x *y* _z_ `c` $5 [d]\n- e"


def texts(s, path):
    s.key("s", ctrl=True)
    s.settle(1.0)
    return [r.get("text") for r in drive.read_doc(path)["regions"]]


def text(i, body):
    return {"id": "t%d" % i, "kind": "text", "at": [0, 120 * i], "width": 640, "text": body}


def open_text(s, path, i, saved=True):
    """Clicks right of the text of region `i` (at 74 + 120 i in the 1280x820 window,
    once a click on blank paper has dismissed the line saying it was saved)."""
    if saved:
        s.click(900, 700)
        s.settle(0.3)
    s.click(251, 74 + 120 * i)
    s.key("Return")
    s.key("End")
    s.settle(0.5)


def within(s):
    path = s.write_doc("tc.quire", [text(0, "a *bold* c"), text(1, "two")])
    s.start(path)
    other = Other(s.display)
    open_text(s, path, 0, saved=False)
    s.key("a", ctrl=True)
    s.key("c", ctrl=True)
    s.settle(0.8)
    got = other.read()
    check(got == "a bold c", "another client read %r after Ctrl+C in the text" % got)
    s.key("x", ctrl=True)
    s.settle(0.8)
    s.shot("cut")
    s.key("z", ctrl=True)
    s.settle(0.8)
    s.shot("undone")
    now = texts(s, path)
    check(now == ["a *bold* c", "two"], "cut and undo left %r" % now)
    open_text(s, path, 0)
    s.key("a", ctrl=True)
    s.key("x", ctrl=True)
    s.settle(0.5)
    s.settle(0.8)
    now = texts(s, path)
    check(now == ["", "two"] or now == ["two"], "after Ctrl+X the document has %r" % now)
    s.key("z", ctrl=True)
    s.settle(0.8)
    open_text(s, path, 0)
    s.key("v", ctrl=True)
    s.settle(1.5)
    s.shot("pasted")
    now = texts(s, path)
    check(now == ["a *bold* ca *bold* c", "two"], "pasting within the text gave %r" % now)
    open_text(s, path, 1)
    s.key("v", ctrl=True)
    s.settle(1.5)
    s.shot("other")
    now = texts(s, path)
    want = ["a *bold* ca *bold* c", "twoa *bold* c"]
    check(now == want, "pasting into another region gave %r" % now)
    open_text(s, path, 1)
    other.own()
    s._tap(s._code(ord("v"))[0], [s.d.keysym_to_keycode(drive.XK.XK_Control_L)])
    check(other.serve(OUTSIDE), "the app never asked the other client for its text")
    s.settle(1.5)
    s.shot("outside")
    now = texts(s, path)
    want[1] += "x \\*y\\* \\_z\\_ \\`c\\` \\$5 \\[d\\]\n\n\\- e"
    check(now == want, "pasting outside text gave %r" % now)
    s.must_live("the text clipboard")
    other.d.close()
    return "copy, cut, undo, paste within, into another region and from outside"


def fresh(s, name, body):
    """A new window on one text, the editor open at its end."""
    path = s.write_doc(name + ".quire", [text(0, body)])
    s.start(path)
    open_text(s, path, 0, saved=False)
    return path


def plain_paste(s):
    path = fresh(s, "plain", "a *bold* c")
    s.key("a", ctrl=True)
    s.key("c", ctrl=True)
    s.settle(0.8)
    s.key("End")
    s.key("v", ctrl=True, shift=True)
    s.settle(1.5)
    now = texts(s, path)
    check(now == ["a *bold* ca bold c"], "Ctrl+Shift+V gave %r" % now)
    return "pasted without marks"


def across(s):
    for key, want in (("BackSpace", "owo"), ("Delete", "owo"), ("x", "oxwo")):
        path = fresh(s, "across-" + key, "one\n\ntwo")
        s.key("Home")
        s.key("Right")
        s.key("Up", shift=True)
        s.shot("selected-" + key)
        if key == "x":
            s.type("x")
        else:
            s.key(key)
        s.settle(0.8)
        s.shot("after-" + key)
        s.key("z", ctrl=True)
        s.settle(0.8)
        now = texts(s, path)
        check(now == ["one\n\ntwo"], "%s then undo left %r" % (key, now))
        open_text(s, path, 0)
        s.key("Home")
        s.key("Right")
        s.key("Up", shift=True)
        if key == "x":
            s.type("x")
        else:
            s.key(key)
        s.settle(0.8)
        now = texts(s, path)
        check(now == [want], "%s over two paragraphs gave %r" % (key, now))
    return "Backspace, Delete and typing, each undone"



def right_click(s):
    """The right button on the text being edited: its menu acts on the selection, not the region."""
    path = s.write_doc("rc.quire", [text(0, "a *bold* c"), text(1, "two")])
    s.start(path)
    open_text(s, path, 0, saved=False)
    s.key("Left")
    s.key("Left")
    s.key("Left", shift=True, times=2)
    s.click(75, 76, button=3)
    s.shot("menu")
    s.click(*CUT)
    got = texts(s, path)
    check(got == ["a *bo* c", "two"], "after Cut the texts are %r" % got)


def right_click_paste(s):
    """A key moved the caret: the pointer moving after it selects nothing, so Paste replaces nothing."""
    path = s.write_doc("rp.quire", [text(0, "a *bold* c"), text(1, "two")])
    s.start(path)
    open_text(s, path, 0, saved=False)
    s.key("Left")
    s.key("Left")
    s.key("Left", shift=True, times=2)
    s.click(75, 76, button=3)
    s.click(*COPY)
    s.key("End")
    s.click(75, 76, button=3)
    s.click(*PASTE)
    s.settle(0.8)
    got = texts(s, path)
    check(got[1] == "two" and got[0].startswith("a *bold* c") and got[0].count("ld") == 2, "after Paste: %r" % got)
    return got[0]


if __name__ == "__main__":
    drive.SCENARIOS.clear()
    for f in (within, plain_paste, across, right_click, right_click_paste):
        drive.scenario(f)
    sys.exit(drive.main())
