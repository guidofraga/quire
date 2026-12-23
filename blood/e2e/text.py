#!/usr/bin/env python3
"""Text regions under the pointer: links, editing in place, scrolling a long page view.

    python3 -I blood/e2e/text.py --app PATH [--out DIR] [SCENARIO...]

No browser is ever opened: with QUIRE_OPENED the app writes the address to that file instead.
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import drive
from drive import check, read_doc, scenario

# where the first line of a region at (0, 0) is, on the canvas and on a page, in the 1280x820 window
LEFT, TOP = 51, 74
PAGE_LEFT, PAGE_TOP = 323, 168


def text(i, source, y=0):
    return {"id": "t%d" % i, "kind": "text", "at": [0, y], "width": 640, "text": source}


def opener(s):
    """Has the app write down each address it would hand to the desktop."""
    seen = s.path("opened.txt")
    env = s.env
    s.env = lambda: dict(env(), QUIRE_OPENED=seen)
    return seen


def changed(a, b):
    return sum(1 for i in range(0, len(a), 4) if a[i:i + 3] != b[i:i + 3])


@scenario
def text_web_link(s):
    """A web link hands its address to the opener; a file link opens nothing."""
    p = s.write_doc("l.quire", [text(0, "[a web address that is long](https://example.com/x)"),
                                text(1, "[a file that must not open](file:///etc/passwd)", 120)])
    seen = opener(s)
    s.start(p)
    s.click(LEFT + 60, TOP)
    s.settle(1.0)
    s.shot("web")
    check(os.path.exists(seen), "no address was handed over")
    with open(seen) as f:
        got = f.read()
    check(got == "https://example.com/x", "opened %r" % got)
    os.remove(seen)
    s.click(LEFT + 60, TOP + 120)
    s.settle(1.0)
    check(not os.path.exists(seen), "a file link was handed over")


@scenario
def text_reference_and_contents(s):
    """A reference and a contents row each scroll to their target."""
    far = text(2, "# Far target", 2400)
    for name, first in (("ref", text(0, "[go to the far heading](#ref:t2)")),
                        ("toc", {"id": "c0", "kind": "toc", "at": [0, 0], "of": "headings"})):
        p = s.write_doc(name + ".quire", [first, far])
        s.start(p)
        before = s.pixels()
        s.shot(name + "-before")
        if name == "ref":
            s.click(LEFT + 50, TOP)
        else:
            s.click(LEFT + 30, TOP + 30)
        s.settle(1.5)
        s.shot(name + "-after")
        s.must_live("following " + name)
        check(changed(before, s.pixels()) > 4000, "%s did not scroll" % name)


@scenario
def text_summary_check(s):
    """A row of the summary of checks scrolls to its check."""
    p = s.path("beam.quire")
    os.makedirs(p)
    template = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "crates", "quire-service", "templates", "beam.json")
    with open(template) as src, open(os.path.join(p, "document.json"), "w") as dst:
        dst.write(src.read())
    s.start(p)
    before = s.pixels()
    s.shot("before")
    s.click(440, 416)
    s.settle(1.5)
    s.shot("after")
    s.must_live("following a check")
    check(changed(before, s.pixels()) > 4000, "the row did not scroll")


@scenario
def text_type_and_lists(s):
    """Typing, Enter for a new line and for a list item, an empty item ending the list, undo."""
    p = s.write_doc("e.quire", [text(0, "first")])
    s.start(p)
    s.click(LEFT + 200, TOP)
    s.key("Return")
    s.shot("editing")
    s.key("End")
    s.type(" words")
    s.key("Return")
    s.key("Return")
    s.type("- one")
    s.key("Return")
    s.type("two")
    s.key("Escape")
    s.shot("done")
    s.key("s", ctrl=True)
    s.must_live("saving")
    got = read_doc(p)["regions"][0]["text"]
    # a typed "- " is words, as in the original: lists are made by their button
    check(got == "first words\n\n\\- one\n\ntwo", "saved %r" % got)
    s.key("z", ctrl=True)
    s.key("s", ctrl=True)
    got = read_doc(p)["regions"][0]["text"]
    check(got == "first", "after undo: %r" % got)
    p = s.write_doc("f.quire", [text(0, "- one")])
    s.start(p)
    s.click(LEFT + 200, TOP)
    s.key("Return")
    s.key("End")
    s.key("Return")
    s.type("two")
    s.key("Return")
    s.key("Return")
    s.type("after")
    s.key("Escape")
    s.key("s", ctrl=True)
    got = read_doc(p)["regions"][0]["text"]
    check(got == "- one\n- two\n\nafter", "list items: saved %r" % got)


@scenario
def text_bold_italic(s):
    """Ctrl+B and Ctrl+I mark the selected characters."""
    p = s.write_doc("b.quire", [text(0, "é one two")])
    s.start(p)
    s.click(LEFT + 200, TOP)
    s.key("Return")
    s.key("End")
    s.key("Left", shift=True, times=3)
    s.key("b", ctrl=True)
    s.shot("bold")
    s.key("Escape")
    s.key("s", ctrl=True)
    s.must_live("bold")
    got = read_doc(p)["regions"][0]["text"]
    check(got in ("é one *two*", "é one {*two*}"), "bold: saved %r" % got)
    p = s.write_doc("i.quire", [text(0, "é one two")])
    s.start(p)
    s.click(LEFT + 200, TOP)
    s.key("Return")
    s.key("End")
    s.key("Left", shift=True, times=3)
    s.key("i", ctrl=True)
    s.key("Escape")
    s.key("s", ctrl=True)
    got = read_doc(p)["regions"][0]["text"]
    check(got in ("é one _two_", "é one {_two_}"), "italic: saved %r" % got)


@scenario
def text_in_place(s):
    """Clicks, drag, arrows, Home, End, Backspace and Delete act on the text as it is shown."""
    p = s.write_doc("w.quire", [text(0, "A *bold* word")])
    s.start(p)
    s.click(LEFT + 200, TOP)
    s.key("Return")
    s.shot("open")

    def saved():
        s.key("Escape")
        s.key("s", ctrl=True)
        s.must_live("saving")
        got = read_doc(p)["regions"][0]["text"]
        s.start(p)
        s.click(LEFT + 200, TOP)
        s.key("Return")
        return got

    s.key("Home")
    s.key("Delete", times=2)
    got = saved()
    check(got == "*bold* word", "Home, Delete: %r" % got)
    s.key("End")
    s.key("BackSpace", times=5)
    got = saved()
    check(got == "*bold*", "End, BackSpace: %r" % got)
    s.key("End")
    s.key("Left", times=2)
    s.type("X")
    got = saved()
    check(got == "*boXld*", "Left, type: %r" % got)
    s.click(LEFT, TOP)
    s.type("Z")
    got = saved()
    check(got in ("*ZboXld*", "Z*boXld*"), "click at the start: %r" % got)
    s.drag(LEFT - 3, TOP, LEFT + 200, TOP)
    s.shot("dragged")
    s.type("new")
    got = saved()
    check(got.replace("*", "") == "new", "drag over all, type: %r" % got)


@scenario
def text_long_page_view(s):
    """The wheel scrolls a long document in page view and back."""
    p = s.write_doc("long.quire", [text(i, "Paragraph %d of a long document." % i, i * 80) for i in range(60)])
    with open(os.path.join(p, "document.json")) as f:
        doc = json.load(f)
    doc["page"] = {"view": "pages"}
    with open(os.path.join(p, "document.json"), "w") as f:
        json.dump(doc, f)
    s.start(p)
    top = s.pixels()
    s.wheel(640, 500, 20)
    s.settle(1.0)
    s.shot("down")
    s.must_live("scrolling")
    check(changed(top, s.pixels()) > 4000, "the wheel did not scroll")
    s.wheel(640, 500, -60)
    s.settle(1.0)
    check(changed(top, s.pixels()) < 4000, "scrolling back does not return to the top")


if __name__ == "__main__":
    mine = [n for n in drive.SCENARIOS if n.startswith("text-")]
    for name in list(drive.SCENARIOS):
        if name not in mine:
            del drive.SCENARIOS[name]
    sys.exit(drive.main())
