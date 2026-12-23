#!/usr/bin/env python3
"""The side panels clicked and typed in: the inspector, the outline, find and replace, a notebook.

    python3 -I blood/e2e/panels.py --app PATH [--out DIR] [SCENARIO...]

Also registers its scenarios into drive.py's table when imported.
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import drive
from drive import check, math, read_doc, scenario

# The inspector of a math line, in the 1280x820 window.
NOTE = (1135, 107)
UNIT = (1070, 207)
DECIMALS = (1200, 207)
EXCLUDE = (1013, 285)
PAGE = (300, 700)
SWATCH = (1200, 237)
# the "⋯" of the open note, and the entries of the menu under it
MORE = (222, 184)
RENAME_ITEM = (260, 241)
RENAME = (123, 220)
MOVE_ITEM = (260, 297)
MOVE_LOADS = (514, 206)
MORE_MOVED = (222, 156)
TRASH_ITEM = (260, 306)
TRASH = (769, 205)


def fill(s, at, text):
    s.click(*at)
    s.key("a", ctrl=True)
    s.type(text)
    s.key("Return")


def saved(s, p):
    s.key("s", ctrl=True)
    return read_doc(p)


@scenario
def panel_inspector(s):
    """A math line's note, unit, decimals and exclusion, saved, and each undone in one step."""
    p = s.write_doc("i.quire", [math(0, "a := 2 m =", 40, 60)])
    s.start(p, "--show", "inspector-math")
    s.shot("open")
    fill(s, NOTE, "span")
    s.shot("noted")
    fill(s, UNIT, "mm")
    fill(s, DECIMALS, "3")
    s.click(*EXCLUDE)
    s.shot("filled")
    r = saved(s, p)["regions"][0]
    check(r.get("note") == "span", "note: %r" % r)
    check(r.get("display", {}).get("unit") == "mm", "unit: %r" % r)
    check(r.get("display", {}).get("decimals") == 3, "decimals: %r" % r)
    check(r.get("disabled") is True, "disabled: %r" % r)
    s.click(*PAGE)
    # the click on empty page puts the typing cursor there
    s.key("Escape")
    seen = 0
    for gone in ("disabled", "decimals", "unit", "note"):
        s.key("z", ctrl=True)
        r = saved(s, p)["regions"][0]
        have = dict(r, **r.get("display", {}))
        seen += 1
        check(gone not in have, "undo %d should remove %s: %r" % (seen, gone, r))


@scenario
def panel_document(s):
    """The document's units and decimals."""
    p = s.write_doc("doc.quire", [math(0, "a := 2 m =", 40, 60)])
    s.start(p, "--show", "inspector-document")
    s.shot("open")
    s.click(1135, 203)
    s.shot("list")
    s.click(1100, 253)
    fill(s, (1135, 253), "4")
    s.shot("set")
    d = saved(s, p).get("settings", {}).get("display", {})
    check(d.get("decimals") == 4, "decimals: %r" % d)
    check(d.get("resultUnits") != "working", "units still %r" % d)


@scenario
def panel_select_closes(s):
    """A list closes on a click elsewhere."""
    p = s.write_doc("sel.quire", [math(0, "a := 2", 40, 60)])
    s.start(p, "--show", "inspector-document")
    s.move(5, 5)
    s.settle()
    before = s.pixels()
    s.click(1135, 203)
    check(s.pixels() != before, "the list did not open")
    s.click(1135, 600)
    s.move(5, 5)
    s.settle()
    s.shot("closed")
    check(s.pixels() == before, "the list stayed open after a click elsewhere")


def pixels_in(s, x, y, w, h):
    return s.d.screen().root.get_image(x, y, w, h, drive.X.ZPixmap, 0xffffffff).data


drive.Session.pixels_in = pixels_in


def text(i, t, y):
    return {"id": "t%d" % i, "kind": "text", "at": [0, y], "text": t}


@scenario
def panel_outline(s):
    """A click on a heading of the outline goes to it."""
    p = s.write_doc("o.quire", [text(0, "## Alpha", 40), text(1, "## Omega", 1500)])
    s.start(p, "--show", "sidebar-outline")
    s.shot("open")
    blank_area = s.pixels_in(290, 104, 90, 22)
    s.click(100, 119)
    s.shot("jumped")
    check(s.pixels_in(290, 104, 90, 22) != blank_area, "the page did not move")


@scenario
def panel_find(s):
    """Ctrl+F, typing, Enter; replace all, and one undo takes it back."""
    p = s.write_doc("f.quire", [math(0, "qa := 2", 40, 60), math(1, "b := qa*3", 40, 140)])
    s.start(p)
    s.key("f", ctrl=True)
    s.type("qa")
    s.shot("typed")
    s.key("Return")
    s.shot("next")
    s.key("Escape")
    s.key("Delete")
    got = drive.exprs(saved(s, p))
    check(len(got) == 1, "Enter selects a hit, and Delete after closing removes it: %r" % got)
    s.key("z", ctrl=True)
    s.key("f", ctrl=True)
    s.shot("again")
    s.click(806, 74)
    s.shot("replace")
    s.click(950, 100)
    s.type("w")
    s.click(1120, 100)
    s.shot("replaced")
    s.key("Escape")
    got = drive.exprs(saved(s, p))
    check(got == ["w:=2", "b:=w*3"], "replace all: %r" % got)
    s.key("z", ctrl=True)
    got = drive.exprs(saved(s, p))
    check(got == ["qa:=2", "b:=qa*3"], "one undo: %r" % got)


def notebook(s):
    book = s.path("Book")
    os.makedirs(book)
    for name, expr in (("Alpha", "a := 1"), ("Beta", "zebra := 2")):
        s.write_doc("Book/%s.quire" % name, [math(0, expr, 40, 60)], title=name)
    return book


@scenario
def panel_notebook(s):
    """A notebook folder: opened, a note chosen, a new note, and searched."""
    book = notebook(s)
    s.start(book)
    s.shot("open")
    s.click(100, 162)
    s.shot("second")
    s.click(60, 799)
    s.shot("new")
    made = [n for n in os.listdir(book) if n.endswith(".quire")]
    check(len(made) == 3, "no new note: %r" % made)
    s.click(100, 90)
    s.type("zebra")
    s.shot("search")


@scenario
def panel_notebook_files(s):
    """The open note renamed, moved into a section and sent to a Trash of its own."""
    book = notebook(s)
    os.makedirs(os.path.join(book, "Loads"))
    s.start(book)
    s.shot("open")
    s.click(100, 184)
    s.click(*MORE)
    s.shot("menu")
    s.click(*RENAME_ITEM)
    fill(s, RENAME, "Gamma")
    s.shot("renamed")
    check(os.path.exists(book + "/Gamma.quire"), "not renamed: %r" % sorted(os.listdir(book)))
    s.click(*MORE)
    s.shot("menu2")
    s.click(*MOVE_ITEM)
    s.click(*MOVE_LOADS)
    s.shot("moved")
    check(os.path.exists(book + "/Loads/Gamma.quire"), "not moved: %r" % sorted(os.listdir(book + "/Loads")))
    s.click(*MORE_MOVED)
    s.shot("menu3")
    s.click(*TRASH_ITEM)
    s.shot("asked")
    s.click(*TRASH)
    s.shot("trashed")
    check(not os.path.exists(book + "/Loads/Gamma.quire"), "still there")
    trash = os.path.join(s.tmp, "data", "Trash", "files")
    check(os.path.isdir(trash) and os.listdir(trash), "nothing in the Trash")


@scenario
def panel_page_setup(s):
    """Page setup: the paper and a header text, saved."""
    p = s.write_doc("page.quire", [math(0, "a := 2", 40, 60)])
    s.start(p, "--show", "inspector-document")
    s.click(1040, 326)
    s.shot("open")
    s.click(530, 219)
    s.shot("list")
    s.click(480, 320)
    s.shot("letter")
    fill(s, (530, 269), "15")
    fill(s, (640, 413), "Acme")
    s.shot("filled")
    s.click(842, 97)
    page = saved(s, p).get("page", {})
    check(page.get("paper") == "Letter", "paper: %r" % page)
    check(page.get("margins", {}).get("top") == "15mm", "margin: %r" % page)
    check(page.get("header", {}).get("left") == "Acme", "header: %r" % page)


@scenario
def panel_colour(s):
    """A series takes a colour picked from the swatch."""
    p = s.write_doc("c.quire", [{"id": "p", "kind": "plot2d", "at": [40, 60], "series": [{"y": "x", "x": "x", "range": "0..1"}]}])
    s.start(p, "--show", "inspector-plot2d")
    s.shot("open")
    s.click(*SWATCH)
    s.shot("colours")
    s.click(1176, 266)
    s.shot("orange")
    series = saved(s, p)["regions"][0]["series"][0]
    check(series.get("style", {}).get("color") == "#d9622b", "colour: %r" % series)


@scenario
def panel_options(s):
    """A choice's options typed in one box, a line each, Enter going to the next."""
    p = s.write_doc("c.quire", [{"id": "c1", "kind": "choice", "at": [0, 0], "name": "soil",
                                 "options": ["clay", "sand"], "value": "clay"}])
    s.start(p, "--show", "inspector-choice")
    s.shot("open")
    s.click(1100, 225)
    s.key("End")
    s.key("Return")
    s.type("silt")
    s.key("Return")
    s.type("loam")
    s.click(1135, 107)
    s.shot("typed")
    got = saved(s, p)["regions"][0]["options"]
    check(got == ["clay", "sand", "silt", "loam"], "options: %r" % got)


@scenario
def panel_select_up(s):
    """A list with no room below opens upwards, and its rows can still be picked."""
    p = s.write_doc("up.quire", [math(0, "a := 2 m =", 40, 60)])
    s.start(p, "--show", "inspector-math")
    s.resize(1280, 300)
    s.shot("short")
    s.click(1135, 207)
    s.shot("up")
    # the third row, now above the button: Hide Result
    s.click(1100, 100)
    d = saved(s, p)["regions"][0].get("display", {})
    check(d.get("mode") == "formula", "picked from the upward list: %r" % d)
    # the second row is what the document does anyway: written as no mode, as the original (writeDisplay)
    # started again, so that the "Saved" bar does not move the field under the click
    s.start(p, "--show", "inspector-math")
    s.resize(1280, 300)
    s.click(1135, 207)
    s.shot("again")
    s.click(1100, 75)
    d = saved(s, p)["regions"][0].get("display", {})
    check("mode" not in d, "the document's own display is written: %r" % d)


def speak(s, locale):
    """Starts the app as a person with this locale would."""
    os.environ["LANG"] = locale
    p = s.write_doc("l.quire", [text(0, "## Alpha", 40), math(1, "a := 2 m =", 40, 140)])
    s.start(p)
    s.click(27, 19)
    s.shot("outline")


@scenario
def panel_language(s):
    """Portuguese and Spanish: the panels, menus and dialogs, for a look."""
    was = os.environ.get("LANG")
    try:
        for locale in ("pt_BR.UTF-8", "es_ES.UTF-8"):
            speak(s, locale)
            tag = locale[:2]
            s.click(1144, 19)
            s.shot(tag + "-document")
            s.click(390, 215)
            s.settle()
            s.shot(tag + "-math")
            s.key("Escape")
            s.key("Escape")
            s.key("f", ctrl=True)
            s.click(518, 69)
            s.shot(tag + "-find")
            s.key("Escape")
            s.click(312, 19)
            s.shot(tag + "-menu")
            s.key("Escape")
            s.key("comma", ctrl=True)
            s.shot(tag + "-settings")
            s.key("Escape")
            s.click(1060, 326)
            s.shot(tag + "-setup")
            s.key("Escape")
            s.click(1070, 303)
            s.shot(tag + "-docprops")
    finally:
        if was is None:
            os.environ.pop("LANG", None)
        else:
            os.environ["LANG"] = was


@scenario
def panel_language_switch(s):
    """Settings change the panels' language at once."""
    p = s.write_doc("w.quire", [math(0, "a := 2", 40, 60)])
    s.start(p)
    s.click(1144, 19)
    s.shot("en")
    for row, name in ((265, "pt"), (290, "es")):
        s.settle()
        before = s.pixels_in(1000, 44, 270, 400)
        s.key("comma", ctrl=True)
        s.click(640, 186)
        s.click(560, row)
        s.key("Escape")
        s.move(5, 5)
        s.settle()
        s.shot(name)
        check(s.pixels_in(1000, 44, 270, 400) != before, "the inspector kept its language")


@scenario
def panel_share(s):
    """Copy link says it has copied."""
    p = s.write_doc("sh.quire", [math(0, "a := 2", 40, 60)])
    s.start(p, "--show", "share")
    s.settle()
    before = s.pixels_in(730, 180, 180, 32)
    s.click(833, 196)
    s.move(5, 5)
    s.settle()
    s.shot("copied")
    check(s.pixels_in(730, 180, 180, 32) != before, "Copy link did nothing")


if __name__ == "__main__":
    for name in list(drive.SCENARIOS):
        if not name.startswith("panel-"):
            del drive.SCENARIOS[name]
    sys.exit(drive.main())
