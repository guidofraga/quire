#!/usr/bin/env python3
"""Pictures through the clipboard, on drive.py's private X server.

    python3 -I blood/e2e/picture_clip.py --app PATH
"""
import os
import random
import struct
import sys
import time
import urllib.parse
import zlib

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import drive
from drive import X, check, display, protocol


def png(w, h, noise=False):
    rng = random.Random(1)
    rows = b"".join(b"\0" + (rng.randbytes(3 * w) if noise else bytes((200, 40, 40)) * w) for _ in range(h))

    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(rows, 1)) + chunk(b"IEND", b""))


class Owner:
    """A second X client that offers only a picture, in pieces when it is large (INCR)."""

    def __init__(self, name):
        self.d = display.Display(name)
        self.win = self.d.screen().root.create_window(0, 0, 1, 1, 0, X.CopyFromParent)
        self.clip = self.d.intern_atom("CLIPBOARD")
        self.png = self.d.intern_atom("image/png")
        self.incr = self.d.intern_atom("INCR")

    def own(self):
        self.win.set_selection_owner(self.clip, X.CurrentTime)
        self.d.sync()
        check(self.d.get_selection_owner(self.clip) == self.win, "could not take the clipboard")

    def read_text(self, seconds=3.0):
        utf8, prop = self.d.intern_atom("UTF8_STRING"), self.d.intern_atom("QUIRE_TEST")
        self.win.convert_selection(self.clip, utf8, prop, X.CurrentTime)
        self.d.flush()
        deadline = time.time() + seconds
        while time.time() < deadline:
            if self.d.pending_events():
                e = self.d.next_event()
                if e.type == X.SelectionNotify:
                    if e.property == X.NONE:
                        return None
                    return bytes(self.win.get_full_property(prop, X.AnyPropertyType).value).decode()
            time.sleep(0.02)
        return None

    def read_picture(self, seconds=30.0):
        """The clipboard's image/png, whole or in pieces."""
        prop = self.d.intern_atom("QUIRE_PICTURE")
        self.win.change_attributes(event_mask=X.PropertyChangeMask)
        deadline = time.time() + seconds
        while self.d.get_selection_owner(self.clip) == X.NONE or self.d.get_selection_owner(self.clip) == self.win:
            check(time.time() < deadline, "nobody put a picture on the clipboard")
            time.sleep(0.2)
        self.win.convert_selection(self.clip, self.png, prop, X.CurrentTime)
        self.d.flush()
        data, pieces = b"", False
        while time.time() < deadline:
            if not self.d.pending_events():
                time.sleep(0.002)
                continue
            e = self.d.next_event()
            if e.type == X.SelectionNotify:
                check(e.property != X.NONE, "no image/png on the clipboard")
                got = self.win.get_full_property(prop, X.AnyPropertyType)
                pieces = got.property_type == self.incr
                self.win.delete_property(prop)
                self.d.flush()
                if not pieces:
                    return bytes(got.value), False
            elif pieces and e.type == X.PropertyNotify and e.atom == prop and e.state == X.PropertyNewValue:
                got = self.win.get_full_property(prop, X.AnyPropertyType)
                if got is None:
                    continue
                self.win.delete_property(prop)
                self.d.flush()
                if not len(got.value):
                    return data, True
                data += bytes(got.value)
        raise drive.Failed("the picture did not arrive")

    def serve(self, data, seconds=6.0):
        deadline = time.time() + seconds
        pending = None  # (window, property, offset)
        while time.time() < deadline:
            if not self.d.pending_events():
                time.sleep(0.002)
                continue
            e = self.d.next_event()
            if e.type == X.SelectionRequest:
                prop = e.property or e.target
                if e.target != self.png:
                    prop = X.NONE
                elif len(data) <= 200_000:
                    e.requestor.change_property(prop, self.png, 8, data)
                else:
                    e.requestor.change_attributes(event_mask=X.PropertyChangeMask)
                    e.requestor.change_property(prop, self.incr, 32, [len(data)])
                    pending = [e.requestor, prop, 0]
                e.requestor.send_event(protocol.event.SelectionNotify(
                    time=e.time, requestor=e.requestor, selection=e.selection, target=e.target, property=prop))
                self.d.flush()
                if prop != X.NONE and pending is None:
                    return True
            elif e.type == X.PropertyNotify and pending and e.atom == pending[1] and e.state == X.PropertyDelete:
                w, prop, at = pending
                piece = data[at:at + 100_000]
                w.change_property(prop, self.png, 8, piece)
                self.d.flush()
                pending[2] += len(piece)
                if not piece:
                    return True
        return False


def pictures(path):
    return [r for r in drive.read_doc(path)["regions"] if r["kind"] == "image"]


def paste(s):
    path = s.write_doc("pic.quire", [drive.math(0, "alpha := 12")])
    s.start(path)
    owner = Owner(s.display)
    seen = []
    for n, data in enumerate((png(120, 80), png(800, 600, noise=True)), 1):
        owner.own()
        s._tap(s._code(ord("v"))[0], [s.d.keysym_to_keycode(drive.XK.XK_Control_L)])
        check(owner.serve(data), "the picture of %d bytes was not taken whole" % len(data))
        s.settle(2.0)
        s.shot("pasted%d" % n)
        s.key("s", ctrl=True)
        s.settle(1.5)
        found = pictures(path)
        check(len(found) == n, "after paste %d the document has %r" % (n, found))
        seen.append((len(data), found[-1]["size"]))
    s.must_live("pasting pictures")
    owner.d.close()
    return "pasted %r" % seen


def drag_files(s, paths, x, y):
    """A second client as an XDND source: offers `paths` and drops them at (x, y) of the window."""
    d = display.Display(s.display)
    src = d.screen().root.create_window(0, 0, 1, 1, 0, X.CopyFromParent)
    target = d.create_resource_object("window", s.win.id)
    atom = d.intern_atom
    uris = "".join("file://%s\r\n" % urllib.parse.quote(p) for p in paths).encode()
    src.set_selection_owner(atom("XdndSelection"), X.CurrentTime)

    def send(kind, data):
        target.send_event(protocol.event.ClientMessage(window=target, client_type=atom(kind), data=(32, data)))
        d.flush()

    def wait(kind, seconds=4.0):
        deadline = time.time() + seconds
        while time.time() < deadline:
            if not d.pending_events():
                time.sleep(0.01)
                continue
            e = d.next_event()
            if e.type == X.SelectionRequest:
                e.requestor.change_property(e.property, e.target, 8, uris)
                e.requestor.send_event(protocol.event.SelectionNotify(
                    time=e.time, requestor=e.requestor, selection=e.selection, target=e.target, property=e.property))
                d.flush()
            elif e.type == X.ClientMessage and e.client_type == atom(kind):
                return list(e.data[1])
        raise drive.Failed("the app never sent %s" % kind)

    aware = target.get_full_property(atom("XdndAware"), X.AnyPropertyType)
    check(aware is not None, "the window does not say it takes drops")
    at = target.translate_coords(d.screen().root, 0, 0)
    g = target.get_geometry()
    send("XdndEnter", [src.id, 5 << 24, atom("text/uri-list"), 0, 0])
    send("XdndPosition", [src.id, 0, ((g.x + x) << 16) | (g.y + y), 0, atom("XdndActionCopy")])
    status = wait("XdndStatus")
    check(status[1] & 1, "the drop was not accepted: %r" % status)
    send("XdndDrop", [src.id, 0, X.CurrentTime, 0, 0])
    done = wait("XdndFinished")
    d.close()
    s.settle(1.5)
    return done


def drop(s):
    here = s.write_doc("here.quire", [drive.math(0, "alpha := 12")])
    other = s.write_doc("other.quire", [drive.math(0, "beta := 34")])
    pic = s.path("my pic é.png")
    with open(pic, "wb") as f:
        f.write(png(96, 64))
    note = s.path("notes.txt")
    with open(note, "w") as f:
        f.write("hello")
    s.start(here)
    drag_files(s, [pic], 700, 500)
    s.shot("dropped")
    drag_files(s, [note], 700, 300)
    s.shot("refused")
    s.key("s", ctrl=True)
    s.settle(1.5)
    found = pictures(here)
    check(len(found) == 1 and found[0]["size"] == [96.0, 64.0], "after the drop the document has %r" % found)
    at = found[0]["at"]
    drag_files(s, [other], 700, 500)
    s.shot("opened")
    s.key("a", ctrl=True)
    s.key("c", ctrl=True)
    s.settle(0.8)
    owner = Owner(s.display)
    got = owner.read_text()
    check(got is not None and "beta" in got, "after dropping a document the copy read %r" % got)
    owner.d.close()
    # over unsaved work the drop asks first: nothing is replaced and nothing is written
    drag_files(s, [pic], 700, 500)
    before = drive.read_doc(here), drive.read_doc(other)
    drag_files(s, [here], 700, 500)
    s.shot("asked")
    check((drive.read_doc(here), drive.read_doc(other)) == before, "a drop wrote a file")
    s.must_live("dropping files")
    return "picture placed at %r; text file refused; document opened" % at


def copy_plot(s):
    plot = {"id": "flat", "kind": "plot2d", "at": [0, 0], "size": [400, 220],
            "series": [{"y": "x^2", "x": "x", "range": "0..10"}]}
    path = s.write_doc("plot.quire", [plot])
    s.start(path)
    s.click(*PLOT_AT, button=3)
    s.shot("menu")
    s.click(PLOT_AT[0] + ITEM[0], PLOT_AT[1] + ITEM[1])
    other = Owner(s.display)
    data, pieces = other.read_picture()
    s.shot("copied")
    check(data[:8] == b"\x89PNG\r\n\x1a\n" and len(data) > 1000, "the clipboard holds %d bytes: %r" % (len(data), data[:8]))
    with open(os.path.join(s.out, "copied-plot.png"), "wb") as f:
        f.write(data)
    s.key("v", ctrl=True)
    s.settle(2.0)
    s.key("s", ctrl=True)
    s.settle(1.5)
    check(len(pictures(path)) == 1, "pasting our own copy gave %r" % pictures(path))
    other.d.close()
    s.must_live("copying a plot")
    return "read %d bytes%s and pasted them back" % (len(data), " in pieces" if pieces else "")


PLOT_AT, ITEM = (250, 180), (60, 171)


if __name__ == "__main__":
    drive.SCENARIOS.clear()
    drive.scenario(paste)
    drive.scenario(drop)
    drive.scenario(copy_plot)
    sys.exit(drive.main())
