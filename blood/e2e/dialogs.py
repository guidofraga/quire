#!/usr/bin/env python3
"""The dialogs clicked and typed in: settings that outlive a restart, the page setup, and a file
that changes on disk while it is open.

    python3 -I blood/e2e/dialogs.py --app PATH [--out DIR] [SCENARIO...]

Also registers its scenarios into drive.py's table when imported.
"""
import json
import os
import struct
import sys
import time
import zlib

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import drive
from Xlib import X
from drive import check, exprs, math, read_doc, scenario


# Positions in the 1280x820 window, from the screens as built.
THEME = (640, 280)
DARK = (464, 358)
LANGUAGE = (640, 186)
PORTUGUESE = (500, 264)
PAPER = (529, 219)
LETTER = (466, 322)
RELOAD = (689, 73)
KEEP_MINE = (735, 229)
DISCARD = (750, 192)
LOAD_THEIRS = (769, 193)


def crop(s, x0, y0, x1, y1):
    data, width = s.pixels(), s.win.get_geometry().width
    return b"".join(data[(y * width + x0) * 4:(y * width + x1) * 4] for y in range(y0, y1))


def title(s):
    """The settings dialog's title, as drawn."""
    return crop(s, 425, 82, 600, 112)


def brightness(s, x, y):
    return sum(crop(s, x, y, x + 1, y + 1)[:3]) // 3


@scenario
def dialog_settings_restart(s):
    """A theme and a language chosen in Settings are still there after a restart."""
    p = s.write_doc("p.quire", [math(0, "a := 2", 40, 60)])
    s.start(p)
    check(brightness(s, 700, 8) > 180, "the toolbar is not light at the start")
    s.key("comma", ctrl=True)
    s.click(*THEME)
    s.click(*DARK)
    s.must_live("choosing the theme")
    s.move(5, 5)
    s.settle()
    english = title(s)
    s.click(*LANGUAGE)
    s.click(*PORTUGUESE)
    s.move(5, 5)
    s.settle()
    s.shot("chosen")
    portuguese = title(s)
    check(portuguese != english, "choosing a language changed no word of the title")
    stored = read_doc(os.path.join(s.tmp, "config", "quire", "prefs.json"))
    check(stored.get("theme") == "dark" and stored.get("uiLang") == "pt-BR", "stored %r" % stored)
    s.start(p)
    s.shot("restarted")
    check(brightness(s, 700, 8) < 90, "the theme is light again after a restart")
    s.key("comma", ctrl=True)
    s.move(5, 5)
    s.settle()
    s.shot("restarted-settings")
    check(title(s) == portuguese, "the language did not survive the restart")


@scenario
def dialog_paper_size(s):
    """A new paper size is saved, is one undo step, and is still there when reopened."""
    p = s.write_doc("s.quire", [math(0, "a := 2", 40, 60)])

    def paper():
        s.key("s", ctrl=True)
        s.must_live("saving")
        return read_doc(p).get("page", {}).get("paper")

    s.start(p, "--show", "page")
    s.click(*PAPER)
    s.click(*LETTER)
    s.shot("chosen")
    s.key("Escape")
    check(paper() == "Letter", "saved paper %r" % paper())
    s.key("z", ctrl=True)
    check(paper() in (None, "A4"), "one undo left paper %r" % paper())
    s.key("z", ctrl=True, shift=True)
    check(paper() == "Letter", "redo gave paper %r" % paper())
    s.start(p, "--show", "page")
    s.shot("reopened")
    s.key("Escape")
    check(paper() == "Letter", "reopening lost the paper size: %r" % paper())


def refocus(s):
    """Another window takes the keyboard and gives it back, which is when the app looks at disk."""
    other = s.d.screen().root.create_window(1400, 0, 50, 50, 0, s.d.screen().root_depth)
    other.map()
    s.settle(0.5)
    other.set_input_focus(X.RevertToParent, X.CurrentTime)
    s.settle(1.0)
    s.win.set_input_focus(X.RevertToParent, X.CurrentTime)
    s.settle(1.0)
    other.destroy()
    # the frame after the focus event draws the banner
    s.move(700, 500)
    s.settle(1.0)


THEIRS = [math(0, "a := 2", 40, 60), math(1, "theirs := 3", 40, 160)]


def changed_outside(s):
    """A document open with a change of one's own, then written by another program."""
    p = s.write_doc("c.quire", [math(0, "a := 2", 40, 60)])
    s.start(p)
    drive.add_math(s, "z:=1")
    s.click(*drive.OUTSIDE)
    s.write_doc("c.quire", THEIRS)
    return p


@scenario
def dialog_disk_keep_mine(s):
    """Saving over someone else's change asks first; only "Keep mine" writes."""
    p = changed_outside(s)
    s.key("s", ctrl=True)
    s.shot("conflict")
    s.must_live("saving a changed file")
    got = exprs(read_doc(p))
    check("theirs" in "".join(got) and "z:=1" not in got, "Ctrl+S overwrote without asking: %r" % got)
    s.click(*KEEP_MINE)
    s.shot("kept")
    got = exprs(read_doc(p))
    check("z:=1" in got and "theirs" not in "".join(got), "Keep mine wrote %r" % got)


@scenario
def dialog_disk_reload(s):
    """Back at the window, a banner offers Reload, which asks before dropping one's change."""
    p = changed_outside(s)
    before = read_doc(p)
    top = crop(s, 430, 45, 850, 90)
    refocus(s)
    s.shot("banner")
    check(crop(s, 430, 45, 850, 90) != top, "no banner when the window got the focus back")
    s.click(*RELOAD)
    s.shot("asked")
    check(read_doc(p) == before, "asking to reload wrote the file")
    s.click(*DISCARD)
    check_theirs(s, p)


@scenario
def dialog_disk_load_theirs(s):
    """"Load theirs" asks before dropping one's change, then shows what is on disk."""
    p = changed_outside(s)
    s.key("s", ctrl=True)
    s.click(*LOAD_THEIRS)
    s.shot("asked")
    s.click(*DISCARD)
    check_theirs(s, p)


def check_theirs(s, p):
    s.shot("loaded")
    s.key("s", ctrl=True)
    s.must_live("saving after a reload")
    got = "".join(exprs(read_doc(p)))
    check("theirs" in got and "z:=1" not in got, "after loading theirs a save wrote %r" % got)


SYSTEM_ROW = (500, 215)
ENGLISH_ROW = (500, 240)


@scenario
def dialog_system_language(s):
    """"System" is the locale's language, and goes back to it after another was chosen."""
    was = {k: os.environ.get(k) for k in ("LANG", "LANGUAGE")}
    os.environ["LANG"] = "pt_BR.UTF-8"
    os.environ.pop("LANGUAGE", None)
    try:
        p = s.write_doc("l.quire", [math(0, "a := 2", 40, 60)])

        def settings():
            s.key("comma", ctrl=True)
            s.move(5, 5)
            s.settle()

        def choose(row):
            s.click(*LANGUAGE)
            s.click(*row)
            s.move(5, 5)
            s.settle()

        s.start(p)
        settings()
        s.shot("system")
        portuguese = title(s)
        choice = crop(s, 430, 176, 830, 196)
        choose(ENGLISH_ROW)
        english = title(s)
        check(english != portuguese, "a Portuguese system gave the English title")
        s.start(p)
        settings()
        check(title(s) == english, "the chosen language did not survive a restart")
        choose(SYSTEM_ROW)
        s.shot("back")
        check(title(s) == portuguese, "System did not go back to the locale's language")
        s.start(p)
        settings()
        check(title(s) == portuguese, "System was not kept across a restart")
        check(crop(s, 430, 176, 830, 196) == choice, "the choice is no longer System")
    finally:
        for k, v in was.items():
            os.environ.pop(k, None)
            if v is not None:
                os.environ[k] = v


@scenario
def dialog_system_theme(s):
    """With the theme on "System", a desktop that asks for dark gets it; UI_NO_PORTAL keeps light."""
    # stands in for `gdbus`, answering as the settings portal does
    fake = os.path.join(s.tmp, "gdbus")
    with open(fake, "w") as f:
        f.write("#!/bin/sh\necho '(<uint32 1>,)'\n")
    os.chmod(fake, 0o700)
    plain = s.env
    bus = {"DBUS_SESSION_BUS_ADDRESS": "unix:path=" + s.tmp + "/none"}
    p = s.write_doc("t.quire", [math(0, "a := 2", 40, 60)])
    # the driver sets UI_NO_PORTAL for every scenario: taken away here, then put back
    def env():
        out = dict(plain(), PATH=s.tmp + ":" + os.environ["PATH"], **bus)
        if "UI_NO_PORTAL" not in bus:
            del out["UI_NO_PORTAL"]
        return out

    s.env = env
    s.start(p)
    s.shot("dark")
    check(brightness(s, 700, 8) < 90, "a dark desktop got the light theme")
    bus["UI_NO_PORTAL"] = "1"
    s.start(p)
    check(brightness(s, 700, 8) > 180, "UI_NO_PORTAL did not keep it light")


@scenario
def dialog_shift_content(s):
    """Return on empty space moves what is below down a line, undone in one step."""
    p = s.write_doc("e.quire", [math(0, "a := 2", 40, 200)])

    def at():
        s.key("s", ctrl=True)
        s.must_live("saving")
        return read_doc(p)["regions"][0]["at"][1]

    s.start(p)
    s.click(300, 180)
    s.key("Return")
    s.shot("opened")
    s.key("Escape")
    check(at() == 218, "Return left the line at %r" % at())
    s.key("z", ctrl=True)
    check(at() == 200, "one undo left it at %r" % at())


ADD_HEADER_IMAGE = (461, 695)
PICTURE = (378, 208)


def png(path):
    """A small red picture."""
    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
    rows = b"".join(b"\0" + b"\xc0\x20\x20" * 40 for _ in range(20))
    with open(path, "wb") as f:
        f.write(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 40, 20, 8, 2, 0, 0, 0))
                + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b""))


@scenario
def dialog_header_image(s):
    """A header picture picked in Page setup is saved with the document, and one undo takes it out."""
    p = s.write_doc("h.quire", [math(0, "a := 2", 40, 60)])
    png(s.path("logo.png"))
    s.start(p, "--show", "page")
    s.click(*ADD_HEADER_IMAGE)
    s.shot("browser")
    s.click(*PICTURE)
    s.shot("placed")
    s.key("Escape")
    s.key("s", ctrl=True)
    s.must_live("saving a picture")
    image = read_doc(p).get("page", {}).get("header", {}).get("image", {})
    check(image.get("src", "").startswith("assets/"), "header image %r" % image)
    check(os.path.getsize(os.path.join(p, image["src"])) > 0, "the picture was not saved with the document")
    s.key("z", ctrl=True)
    s.key("s", ctrl=True)
    check("image" not in read_doc(p).get("page", {}).get("header", {}), "one undo left the picture")


if __name__ == "__main__":
    for name in list(drive.SCENARIOS):
        if not name.startswith("dialog-"):
            del drive.SCENARIOS[name]
    sys.exit(drive.main())
