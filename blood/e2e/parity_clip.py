#!/usr/bin/env python3
"""Regions between two windows, what other programs put on the clipboard, and share links, on
drive.py's private X server.

    python3 -I blood/e2e/parity_clip.py --app PATH
"""
import base64
import json
import os
import subprocess
import sys
import time
import zlib

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import drive
from drive import X, check, protocol
from clipboard import Other

PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==")


def saved(s, path):
    s.key("s", ctrl=True)
    s.settle(1.0)
    return drive.read_doc(path)["regions"]


def paste_from(s, other, text):
    other.own()
    s._tap(s._code(ord("v"))[0], [s.d.keysym_to_keycode(drive.XK.XK_Control_L)])
    check(other.serve(text), "the app never asked for the clipboard")
    s.settle(1.0)


def two_windows(s):
    """A line with a note and a picture copied in one window arrive whole in another."""
    line = dict(drive.math(0, "alpha := 12"), note="from the first")
    picture = {"id": "pic", "kind": "image", "at": [40, 120], "src": "assets/0123456789abcdef.png", "size": [80, 80]}
    one = s.write_doc("one.quire", [line, picture])
    os.makedirs(os.path.join(one, "assets"))
    with open(os.path.join(one, "assets", "0123456789abcdef.png"), "wb") as f:
        f.write(PNG)
    two = s.write_doc("two.quire", [drive.math(0, "beta := 34")])
    s.start(one)
    s.key("a", ctrl=True)
    s.key("c", ctrl=True)
    s.settle(1.0)
    old = s.win
    # only the clipboard itself may carry the regions: drop the session file
    session = os.path.join(s.env()["XDG_RUNTIME_DIR"], "quire-clip.json")
    check(os.path.exists(session), "no session file at %s" % session)
    os.remove(session)
    first, s.proc = s.proc, None
    try:
        s.start(two)
        # start() took the first window it saw, which is the older one: take the other
        windows = [w for w in s.d.screen().root.query_tree().children
                   if w.get_attributes().map_state == X.IsViewable and w.get_geometry().width > 200 and w.id != old.id]
        check(windows, "no second window")
        s.win = windows[-1]
        time.sleep(1.0)
        s.win.configure(stack_mode=X.Above)
        s.win.set_input_focus(X.RevertToParent, X.CurrentTime)
        g = s.win.get_geometry()
        s.move(g.x + 9, g.y + 9)
        s.settle(0.5)
        s.key("v", ctrl=True)
        s.settle(1.5)
        s.shot("second-window")
        got = saved(s, two)
        notes = [r.get("note") for r in got]
        pictures = [r["src"] for r in got if r["kind"] == "image"]
        check(len(got) == 3 and "from the first" in notes, "the second window saved %r" % got)
        check(pictures and os.path.exists(os.path.join(two, pictures[0])), "the picture did not come: %r" % got)
    finally:
        first.kill()
        first.wait()
    return "pasted %d regions with their picture in a second window" % (len(got) - 1)


def cells_and_lines(s):
    """A spreadsheet's cells make a table; lines pasted into a line of math go below it."""
    path = s.write_doc("cells.quire", [])
    s.start(path)
    other = Other(s.display)
    paste_from(s, other, "Load\tq\nDead\t4.5 kN/m")
    s.shot("table")
    got = saved(s, path)
    check(len(got) == 1 and got[0]["kind"] == "table" and got[0]["rows"][1] == ["Dead", "4.5 kN/m"], "cells gave %r" % got)
    other.d.close()
    path = s.write_doc("lines.quire", [drive.math(0, "a := 1")])
    s.start(path)
    other = Other(s.display)
    s.click(*s.region_at(0, 1), times=2)
    s.key("End")
    s.settle()
    paste_from(s, other, "+1\nb := 2\nc := 3")
    s.shot("lines")
    s.key("Return")
    s.settle()
    got = drive.exprs({"regions": saved(s, path)})
    check("b:=2" in got and "c:=3" in got and any(g.startswith("a:=") for g in got), "lines gave %r" % got)
    other.d.close()
    return "table from cells; %r from lines" % got


def share_link(s):
    """A link as the web version makes one opens a copy of its document."""
    doc = {"format": "quire/1", "meta": {"title": "Shared"}, "regions": [drive.math(0, "shared := 7")]}
    c = zlib.compressobj(9, zlib.DEFLATED, -15)
    packed = c.compress(json.dumps(doc).encode()) + c.flush()
    link = "https://guidofraga.github.io/quire/app/#doc=" + base64.urlsafe_b64encode(packed).decode().rstrip("=")
    s.start(link)
    s.shot("argument")
    s.start(s.write_doc("empty.quire", []))
    other = Other(s.display)
    paste_from(s, other, link)
    s.shot("pasted-link")
    s.key("a", ctrl=True)
    s.key("c", ctrl=True)
    s.settle(1.0)
    got = other.read()
    check(got is not None and "shared" in got, "after pasting the link the document said %r" % got)
    s.must_live("opening a link")
    other.d.close()
    return "opened from the command line and by pasting"


class Rich(Other):
    """The other client with the text/html flavour too."""

    def read_as(self, target):
        """What the clipboard's owner gives for `target`, in pieces (INCR) or at once."""
        atom = self.d.intern_atom(target)
        self.win.change_attributes(event_mask=X.PropertyChangeMask)
        self.win.delete_property(self.prop)
        self.win.convert_selection(self.clip, atom, self.prop, X.CurrentTime)
        self.d.flush()
        deadline = time.time() + 8
        parts, incr = [], False
        while time.time() < deadline:
            if not self.d.pending_events():
                time.sleep(0.01)
                continue
            e = self.d.next_event()
            if e.type == X.SelectionNotify and not incr:
                if e.property == X.NONE:
                    return None
                got = self.win.get_full_property(self.prop, X.AnyPropertyType, 1 << 22)
                incr = got.property_type == self.d.intern_atom("INCR")
                self.win.delete_property(self.prop)
                self.d.flush()
                if not incr:
                    return bytes(got.value).decode()
            elif e.type == X.PropertyNotify and incr and e.atom == self.prop and e.state == X.PropertyNewValue:
                got = self.win.get_full_property(self.prop, X.AnyPropertyType, 1 << 22)
                if got is None:
                    continue
                self.win.delete_property(self.prop)
                self.d.flush()
                if not len(got.value):
                    return b"".join(parts).decode()
                parts.append(bytes(got.value))
        return None

    def serve_both(self, text, html, seconds=4.0):
        given = set()
        deadline = time.time() + seconds
        page = self.d.intern_atom("text/html")
        while time.time() < deadline and len(given) < 2:
            if not self.d.pending_events():
                time.sleep(0.02)
                continue
            e = self.d.next_event()
            if e.type != X.SelectionRequest:
                continue
            prop = e.property or e.target
            if e.target == self.targets:
                e.requestor.change_property(prop, self.d.intern_atom("ATOM"), 32, [self.targets, self.utf8, page])
            elif e.target in (self.utf8, page):
                e.requestor.change_property(prop, e.target, 8, (html if e.target == page else text).encode())
                given.add(e.target)
            else:
                prop = X.NONE
            e.requestor.send_event(protocol.event.SelectionNotify(
                time=e.time, requestor=e.requestor, selection=e.selection, target=e.target, property=prop))
            self.d.flush()
        return page in given


def picture_with_img_html(s, other, path):
    """A browser's copy of a picture: image/png, an <img> in HTML and no text."""
    other.own()
    s._tap(s._code(ord("v"))[0], [s.d.keysym_to_keycode(drive.XK.XK_Control_L)])
    page, png = other.d.intern_atom("text/html"), other.d.intern_atom("image/png")
    deadline = time.time() + 4
    while time.time() < deadline:
        if not other.d.pending_events():
            time.sleep(0.02)
            continue
        e = other.d.next_event()
        if e.type != X.SelectionRequest:
            continue
        prop = e.property or e.target
        if e.target == other.targets:
            e.requestor.change_property(prop, other.d.intern_atom("ATOM"), 32, [other.targets, page, png])
        elif e.target == page:
            e.requestor.change_property(prop, page, 8, b'<meta charset="utf-8"><img src="https://a.example/p.png">')
        elif e.target == png:
            e.requestor.change_property(prop, png, 8, PNG)
        else:
            prop = X.NONE
        e.requestor.send_event(protocol.event.SelectionNotify(
            time=e.time, requestor=e.requestor, selection=e.selection, target=e.target, property=prop))
        other.d.flush()
    s.settle(1.5)
    got = saved(s, path)
    check(len(got) == 1 and got[0]["kind"] == "image", "a picture beside <img> HTML gave %r" % got)


def paste_html(s, other, text, html):
    other.own()
    s._tap(s._code(ord("v"))[0], [s.d.keysym_to_keycode(drive.XK.XK_Control_L)])
    check(other.serve_both(text, html), "the app never asked for the HTML")
    s.settle(1.0)


def html_flavour(s):
    """Copies carry HTML with the regions; HTML from other programs and the original pastes."""
    line = drive.math(0, "alpha := 12")
    picture = {"id": "pic", "kind": "image", "at": [40, 120], "src": "assets/0123456789abcdef.png", "size": [80, 80]}
    one = s.write_doc("rich.quire", [line, picture])
    os.makedirs(os.path.join(one, "assets"))
    with open(os.path.join(one, "assets", "0123456789abcdef.png"), "wb") as f:
        f.write(PNG + bytes(600_000))
    s.start(one)
    s.key("a", ctrl=True)
    s.key("c", ctrl=True)
    s.settle(1.0)
    other = Rich(s.display)
    page = other.read_as("text/html")
    check(page and "data-quire-clip" in page and "<math" in page and "<img src=\"data:image/png" in page,
          "text/html was %r" % (page and page[:300]))
    check(len(page) > 700_000, "the big picture did not come whole: %d" % len(page))
    plain = other.read()
    check(plain == "alpha := 12\n", "plain text was %r" % plain)
    other.d.close()

    path = s.write_doc("sheet.quire", [])
    s.start(path)
    other = Rich(s.display)
    paste_html(s, other, "Loads\nDead load", "<html><body><!--x--><table><tr><th colspan=2>Loads</th></tr>"
               "<tr><td>Dead<br>load</td><td>4&nbsp;kN</td></tr></table><script>bad()</script></body></html>")
    got = saved(s, path)
    s.shot("html-table")
    check(len(got) == 1 and got[0]["kind"] == "table" and got[0]["rows"] == [["Loads", ""], ["Dead\nload", "4 kN"]],
          "the HTML table gave %r" % got)
    other.d.close()

    path = s.write_doc("original.quire", [])
    s.start(path)
    other = Rich(s.display)
    clip = {"quire": 1, "regions": [dict(drive.math(0, "carried := 5"), note="kept")], "assets": {}}
    body = base64.b64encode(json.dumps(clip).encode()).decode()
    paste_html(s, other, "carried", '<meta charset="utf-8"><div data-quire-clip="%s"><p>carried</p></div>' % body)
    got = saved(s, path)
    check(len(got) == 1 and got[0].get("note") == "kept", "the original's copy gave %r" % got)
    other.d.close()
    other = Rich(s.display)
    paste_html(s, other, "plain words", '<table><tr><td rowspan="999999999"' + "<div " * 2000 + "<!-- data-quire-clip=\"!!\"")
    s.must_live("damaged HTML")
    other.d.close()
    path = s.write_doc("browser.quire", [])
    s.start(path)
    other = Rich(s.display)
    picture_with_img_html(s, other, path)
    other.d.close()
    return "copy offers %d bytes of HTML; table and original regions pasted" % len(page)


if __name__ == "__main__":
    drive.SCENARIOS.clear()
    drive.scenario(two_windows)
    drive.scenario(cells_and_lines)
    drive.scenario(share_link)
    drive.scenario(html_flavour)
    sys.exit(drive.main())
