#!/usr/bin/env python3
"""Headers and footers edited on the page, with real clicks and keys."""
import base64
import json
import os
import subprocess
import sys
import time
import zipfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import drive
from Xlib import X, XK
from Xlib.ext import xtest
from drive import check, read_doc, scenario


def band(s, p):
    s.key("s", ctrl=True)
    s.must_live("Ctrl+S")
    return read_doc(p).get("page", {})


@scenario
def hf_type_on_the_page(s):
    """A double click on the margin opens the slots; what is typed is stored as typed."""
    p = s.write_doc("h.quire", [{"id": "t0", "kind": "text", "at": [0, 0], "text": "Body"}])
    with open(os.path.join(p, "document.json")) as f:
        doc = json.load(f)
    doc["page"] = {"view": "pages"}
    with open(os.path.join(p, "document.json"), "w") as f:
        json.dump(doc, f)
    s.start(p)
    s.shot("page")
    s.click(640, 105, times=2)
    s.shot("open")
    s.click(420, 101)
    s.type("Report {page}")
    s.shot("typed")
    got = band(s, p)
    check(got.get("header") == {"left": "Report {page}"}, "header: %r" % got)
    s.click(675, 155)  # the Title field
    got = band(s, p)
    check(got.get("header") == {"left": "Report {page}{title}"}, "field inserted: %r" % got)
    s.key("z", ctrl=True)
    s.shot("undone")
    got = band(s, p)
    check(got.get("header") == {"left": "Report {page}"}, "session undo: %r" % got)
    s.click(405, 181)  # Bold
    got = band(s, p)
    check(got.get("header") == {"left": "Report {page}", "bold": True}, "bold: %r" % got)
    s.click(820, 101)  # typing in the right slot turns the left one's field into a chip
    s.type("x")
    s.shot("chips")
    s.click(420, 101)  # the chips: back to the text of the file
    s.type("!")
    got = band(s, p)
    check(got.get("header") == {"left": "Report {page}!", "bold": True, "right": "x"}, "after a chip: %r" % got)
    s.click(640, 101)  # a plain slot: the field button adds to it
    s.click(452, 155)  # Page
    s.type("q")  # the slot has the keys again
    got = band(s, p)
    check(got.get("header", {}).get("center") == "{page}q", "focus returns to the slot: %r" % got)
    s.key("BackSpace")
    got = band(s, p)
    check(got.get("header", {}).get("center") == "{page}", "field in the clicked slot: %r" % got)
    s.click(820, 101)
    s.type("y")
    s.key("z", ctrl=True)  # undo with the caret in a slot
    got = band(s, p)
    check(got.get("header", {}).get("right") == "x", "undo in a slot: %r" % got)
    s.click(617, 181)  # Header colour: its seven swatches open below
    s.shot("colours")
    s.click(497, 181)  # Line under the header
    s.shot("line")
    s.click(997, 181)  # Done
    s.shot("closed")
    s.key("z", ctrl=True)
    got = band(s, p)
    check("header" not in got, "the session is one undo step: %r" % got)


@scenario
def hf_template_thumb(s):
    """A template of your own is listed with its first page."""
    os.makedirs(s.tmp + "/data/quire/templates", exist_ok=True)
    with zipfile.ZipFile(s.tmp + "/data/quire/templates/Mine.quirez", "w") as z:
        z.writestr("document.json", json.dumps({"format": "quire/1", "page": {"header": {"left": "x"}}, "regions": [
            {"id": "t", "kind": "text", "at": [0, 0], "text": "{.title}\n# My report\n\nSome words here."}]}))
    p = s.write_doc("m.quire", [])
    s.start(p)
    s.click(65, 19)
    s.click(130, 79)
    s.settle()
    s.wheel(640, 500, 80)
    s.settle()
    s.shot("listed")


@scenario
def hf_error_tooltip(s):
    """The pointer on an unknown name in a value field says what is wrong."""
    p = s.write_doc("e.quire", [{"id": "t", "kind": "text", "at": [0, 0], "text": "Value {= Mx}"}])
    s.start(p)
    s.shot("plain")
    before = s.pixels()
    s.move(97, 75)
    s.settle()
    s.shot("hover")
    check(s.pixels() != before, "no tooltip")


def stroke(s, keysym):
    """Presses what gives `keysym` on the layout, without remapping a key."""
    s.d._update_keymap(s.d.display.info.min_keycode,
                       s.d.display.info.max_keycode - s.d.display.info.min_keycode + 1)
    code, level = sorted(s.d.keysym_to_keycodes(keysym), key=lambda c: c[1])[0]
    s._tap(code, [s.d.keysym_to_keycode(XK.XK_Shift_L)] if level == 1 else [])


@scenario
def hf_select_and_picture(s):
    """Shift and drag select part of a slot; a dead key composes; a picture joins the session."""
    p = s.write_doc("g.quire", [{"id": "t0", "kind": "text", "at": [0, 0], "text": "Body"}])
    with open(os.path.join(p, "document.json")) as f:
        doc = json.load(f)
    doc["page"] = {"view": "pages"}
    with open(os.path.join(p, "document.json"), "w") as f:
        json.dump(doc, f)
    # a 1x1 picture
    with open(s.tmp + "/docs/logo.png", "wb") as f:
        f.write(base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="))
    s.start(p)
    s.click(640, 105, times=2)

    def left(want, what):
        got = band(s, p).get("header", {}).get("left", "")
        check(got == want, "%s: %r" % (what, got))

    s.type("abcdef")
    s.key("Left", shift=True, times=3)
    s.shot("selected")
    s.type("X")
    left("abcX", "typing replaces what Shift+arrows selected")
    s.key("a", ctrl=True)
    s.type("hello")
    left("hello", "Ctrl+A")
    s.key("Home", shift=True)
    s.key("Delete")
    left("", "delete acts on the selection")
    s.type("abc")
    shift = s.d.keysym_to_keycode(XK.XK_Shift_L)
    xtest.fake_input(s.d, X.KeyPress, shift)
    s.click(325, 101)
    xtest.fake_input(s.d, X.KeyRelease, shift)
    s.d.sync()
    s.type("q")
    left("q", "Shift+click selects up to the click")
    s.type("abc")
    s.drag(325, 101, 520, 101)
    s.shot("dragged")
    s.type("z")
    left("z", "dragging selects")
    s.key("a", ctrl=True)
    s.key("x", ctrl=True)
    left("", "cut")
    s.key("v", ctrl=True)
    s.settle()
    left("z", "paste")
    subprocess.run(["setxkbmap", "-display", s.display, "br"], check=True, timeout=20)
    time.sleep(0.5)
    stroke(s, 0xfe51)  # dead_acute
    stroke(s, ord("e"))
    s.settle()
    left("z\u00e9", "a dead key composes")
    subprocess.run(["setxkbmap", "-display", s.display, "us"], check=True, timeout=20)
    time.sleep(0.5)
    s.d._update_keymap(s.d.display.info.min_keycode,
                       s.d.display.info.max_keycode - s.d.display.info.min_keycode + 1)
    s.click(352, 207)  # Image...
    s.shot("dialog")
    s.click(378, 208)  # logo.png
    s.settle()
    s.shot("chosen")

    def picture():
        return band(s, p).get("header", {}).get("image", {}).get("src", "")

    check(picture().endswith(".png"), "the picture is in the band: %r" % picture())
    s.key("z", ctrl=True)
    check(picture() == "", "undone inside the session: %r" % picture())
    left("z\u00e9", "the session's undo takes the picture only")
    s.key("y", ctrl=True)
    check(picture().endswith(".png"), "redone: %r" % picture())
    s.shot("picture")


if __name__ == "__main__":
    for name in list(drive.SCENARIOS):
        if not name.startswith("hf-"):
            del drive.SCENARIOS[name]
    sys.exit(drive.main())
