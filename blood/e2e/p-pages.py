#!/usr/bin/env python3
"""Headers and footers edited on the page, with real clicks and keys."""
import json
import os
import sys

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
    s.click(670, 180)  # the Title field, under the "Saved" bar
    got = band(s, p)
    check(got.get("header") == {"left": "Report {page}{title}"}, "field inserted: %r" % got)
    s.key("z", ctrl=True)
    s.shot("undone")
    got = band(s, p)
    check(got.get("header") == {"left": "Report {page}"}, "session undo: %r" % got)
    s.click(405, 206)  # Bold
    got = band(s, p)
    check(got.get("header") == {"left": "Report {page}", "bold": True}, "bold: %r" % got)
    s.click(997, 206)  # Done
    s.shot("closed")
    s.key("z", ctrl=True)
    got = band(s, p)
    check("header" not in got, "the session is one undo step: %r" % got)


if __name__ == "__main__":
    for name in list(drive.SCENARIOS):
        if not name.startswith("hf-"):
            del drive.SCENARIOS[name]
    sys.exit(drive.main())
