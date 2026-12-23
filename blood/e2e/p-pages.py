#!/usr/bin/env python3
"""Headers and footers edited on the page, with real clicks and keys."""
import json
import os
import sys
import zipfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import drive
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


if __name__ == "__main__":
    for name in list(drive.SCENARIOS):
        if not name.startswith("hf-"):
            del drive.SCENARIOS[name]
    sys.exit(drive.main())
