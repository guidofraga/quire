#!/usr/bin/env python3
"""The clipboard between the built app and another X client, on drive.py's private X server.

    python3 -I blood/e2e/clipboard.py --app PATH

Copies a line in the app and reads it from a second client; pastes it back into the app; then the
second client owns the clipboard and the app pastes from it.
"""
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import drive
from drive import X, check, display, protocol


class Other:
    """A second X client with its own connection."""

    def __init__(self, name):
        self.d = display.Display(name)
        self.win = self.d.screen().root.create_window(0, 0, 1, 1, 0, X.CopyFromParent)
        self.clip = self.d.intern_atom("CLIPBOARD")
        self.utf8 = self.d.intern_atom("UTF8_STRING")
        self.targets = self.d.intern_atom("TARGETS")
        self.prop = self.d.intern_atom("QUIRE_TEST")

    def read(self):
        self.win.convert_selection(self.clip, self.utf8, self.prop, X.CurrentTime)
        self.d.flush()
        deadline = time.time() + 5
        while time.time() < deadline:
            if not self.d.pending_events():
                time.sleep(0.02)
                continue
            e = self.d.next_event()
            if e.type == X.SelectionNotify:
                if e.property == X.NONE:
                    return None
                value = self.win.get_full_property(self.prop, X.AnyPropertyType).value
                return bytes(value).decode()
        return None

    def own(self):
        self.win.set_selection_owner(self.clip, X.CurrentTime)
        self.d.sync()
        check(self.d.get_selection_owner(self.clip) == self.win, "could not take the clipboard")

    def serve(self, text, seconds=4.0):
        """Answers requests for `text`; true once it has been handed over."""
        given = False
        deadline = time.time() + seconds
        while time.time() < deadline:
            if not self.d.pending_events():
                time.sleep(0.02)
                continue
            e = self.d.next_event()
            if e.type != X.SelectionRequest:
                continue
            prop = e.property or e.target
            if e.target == self.targets:
                e.requestor.change_property(prop, self.d.intern_atom("ATOM"), 32, [self.targets, self.utf8])
            elif e.target == self.utf8:
                e.requestor.change_property(prop, self.utf8, 8, text.encode())
                given = True
            else:
                prop = X.NONE
            e.requestor.send_event(protocol.event.SelectionNotify(
                time=e.time, requestor=e.requestor, selection=e.selection, target=e.target, property=prop))
            self.d.flush()
        return given


def saved(s, path):
    s.key("s", ctrl=True)
    s.settle(1.0)
    return drive.exprs(drive.read_doc(path))


def clipboard(s):
    path = s.write_doc("clip.quire", [drive.math(0, "alpha := 12")])
    s.start(path)
    other = Other(s.display)
    s.key("a", ctrl=True)
    s.key("c", ctrl=True)
    s.settle(0.8)
    got = other.read()
    s.shot("copied")
    check(got is not None and "alpha" in got and "12" in got, "another client read %r after Ctrl+C" % got)
    s.key("v", ctrl=True)
    s.settle(1.0)
    now = saved(s, path)
    check(len(now) == 2 and now[0] == now[1], "pasting in the app gave %r" % now)
    other.own()
    # tapped without settling: the app waits only briefly for the answer
    s._tap(s._code(ord("v"))[0], [s.d.keysym_to_keycode(drive.XK.XK_Control_L)])
    check(other.serve("beta := 34"), "the app never asked the other client for its text")
    s.settle(1.0)
    s.shot("pasted")
    now = saved(s, path)
    check(len(now) == 3 and "beta:=34" in now, "pasting another client's text gave %r" % now)
    s.must_live("the clipboard")
    other.d.close()
    return "read %r; pasted from the app and from another client" % got


def shift_click(s):
    """Shift+click and the rubber band select several lines; what they copy says which."""
    s.start(s.write_doc("two.quire", [drive.math(0, "alpha := 12"), drive.math(1, "beta := 34")]))
    other = Other(s.display)
    first, second = s.region_at(0, 2), s.region_at(1, 2)
    s.click(*first)
    shift = s.d.keysym_to_keycode(drive.XK.XK_Shift_L)
    drive.xtest.fake_input(s.d, X.KeyPress, shift)
    s.click(*second)
    drive.xtest.fake_input(s.d, X.KeyRelease, shift)
    s.settle()
    s.key("c", ctrl=True)
    s.settle(0.8)
    got = other.read()
    s.shot("shift")
    check(got is not None and "alpha" in got and "beta" in got, "after Shift+click the copy read %r" % got)
    s.key("Escape")
    g = s.win.get_geometry()
    s.drag(g.width - 150, second[1] + 120, first[0] - 40, first[1] - 30)
    s.key("c", ctrl=True)
    s.settle(0.8)
    band = other.read()
    s.shot("band")
    check(band is not None and "alpha" in band and "beta" in band, "after the rubber band the copy read %r" % band)
    s.must_live("selecting")
    other.d.close()
    return "both ways selected both lines"


if __name__ == "__main__":
    drive.SCENARIOS.clear()
    drive.scenario(clipboard)
    drive.scenario(shift_click)
    sys.exit(drive.main())
