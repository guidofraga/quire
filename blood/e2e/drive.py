#!/usr/bin/env python3
"""Drives the built app in its real window, on a private X server, as a user would.

    python3 -I blood/e2e/drive.py --app PATH [--oracle PATH] [--out DIR] SCENARIO...
    python3 -I blood/e2e/drive.py --list

Never touches the desktop session: it starts its own Xvfb, gives the app its own HOME and XDG
folders, and stops only the processes it started. Documents are copies in a temporary folder.
Needs Xvfb, python-xlib and ImageMagick's `import`.
"""
import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import traceback
import zipfile

from Xlib import X, XK, display, protocol
from Xlib.ext import xtest

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
FIXTURES = os.path.join(REPO, "crates")


class Failed(Exception):
    pass


def check(ok, what):
    if not ok:
        raise Failed(what)


class Session:
    """One X server and one app in it."""

    def __init__(self, app, out, name):
        self.app, self.out, self.name = app, out, name
        self.tmp = tempfile.mkdtemp(prefix="quire-drive-")
        self.xvfb = self.proc = self.d = self.win = None
        self.log = open(os.path.join(out, name + ".log"), "w")
        for d in ("home", "config", "data", "cache", "state", "run", "docs"):
            os.makedirs(os.path.join(self.tmp, d), mode=0o700)

    def __enter__(self):
        r, w = os.pipe()
        self.xvfb = subprocess.Popen(
            ["Xvfb", "-displayfd", str(w), "-nolisten", "tcp", "-screen", "0", "1600x1000x24"],
            pass_fds=(w,), stdout=self.log, stderr=self.log)
        os.close(w)
        with os.fdopen(r) as f:
            number = f.readline().strip()
        check(number, "Xvfb did not start")
        self.display = ":" + number
        self.d = display.Display(self.display)
        return self

    def env(self):
        t = self.tmp
        env = {k: os.environ[k] for k in ("PATH", "LD_LIBRARY_PATH", "LANG") if k in os.environ}
        env.update(DISPLAY=self.display, HOME=t + "/home", XDG_CONFIG_HOME=t + "/config",
                   XDG_DATA_HOME=t + "/data", XDG_CACHE_HOME=t + "/cache",
                   XDG_STATE_HOME=t + "/state", XDG_RUNTIME_DIR=t + "/run",
                   UI_NO_PORTAL="1")  # never a system dialog (e2e/portal.py tests those)
        return env

    def start(self, *args):
        """Starts the app (again), and waits for its window."""
        self.stop_app()
        self.proc = subprocess.Popen([self.app, *args], env=self.env(), cwd=self.tmp + "/docs",
                                     stdout=self.log, stderr=self.log)
        deadline = time.time() + 15
        while time.time() < deadline:
            check(self.proc.poll() is None, "the app exited at start with %s" % self.proc.returncode)
            for w in self.d.screen().root.query_tree().children:
                attrs = w.get_attributes()
                if attrs.map_state == X.IsViewable and w.get_geometry().width > 200:
                    self.win = w
                    time.sleep(1.2)
                    w.set_input_focus(X.RevertToParent, X.CurrentTime)
                    g = w.get_geometry()
                    self.move(g.x + 5, g.y + 5)
                    return
            time.sleep(0.2)
        raise Failed("no window after 15 s")

    def stop_app(self):
        if self.proc and self.proc.poll() is None:
            self.proc.kill()
            self.proc.wait()
        self.proc = self.win = None

    def __exit__(self, *exc):
        self.stop_app()
        if self.d:
            self.d.close()
        if self.xvfb:
            self.xvfb.terminate()
            try:
                self.xvfb.wait(5)
            except subprocess.TimeoutExpired:
                self.xvfb.kill()
                self.xvfb.wait()
        shutil.rmtree(self.tmp, ignore_errors=True)
        self.log.close()

    def alive(self):
        return self.proc is not None and self.proc.poll() is None

    def must_live(self, after):
        check(self.alive(), "the app died after %s (exit %s)" % (after, self.proc and self.proc.returncode))

    # input

    def settle(self, seconds=0.5):
        self.d.sync()
        time.sleep(seconds)

    def move(self, x, y):
        xtest.fake_input(self.d, X.MotionNotify, x=int(x), y=int(y))
        self.d.sync()

    def button(self, down, button=1):
        xtest.fake_input(self.d, X.ButtonPress if down else X.ButtonRelease, button)
        self.d.sync()
        time.sleep(0.06)

    def click(self, x, y, button=1, times=1):
        self.move(x, y)
        time.sleep(0.15)
        for _ in range(times):
            self.button(True, button)
            self.button(False, button)
        self.settle()

    def drag(self, x0, y0, x1, y1):
        self.move(x0, y0)
        time.sleep(0.15)
        self.button(True)
        for i in range(1, 11):
            self.move(x0 + (x1 - x0) * i / 10, y0 + (y1 - y0) * i / 10)
            time.sleep(0.03)
        self.button(False)
        self.settle()

    def wheel(self, x, y, notches):
        self.move(x, y)
        time.sleep(0.15)
        for _ in range(abs(notches)):
            self.button(True, 5 if notches > 0 else 4)
            self.button(False, 5 if notches > 0 else 4)
        self.settle()

    def _code(self, keysym):
        codes = list(self.d.keysym_to_keycodes(keysym))
        for code, level in codes:
            if level == 0:
                return code, False
        for code, level in codes:
            if level == 1:
                return code, True
        # not on the keyboard: borrow a spare key
        code = 200
        self.d.change_keyboard_mapping(code, [(keysym, keysym)])
        self.d.sync()
        time.sleep(0.05)
        return code, False

    def _tap(self, code, mods):
        for m in mods:
            xtest.fake_input(self.d, X.KeyPress, m)
        xtest.fake_input(self.d, X.KeyPress, code)
        xtest.fake_input(self.d, X.KeyRelease, code)
        for m in reversed(mods):
            xtest.fake_input(self.d, X.KeyRelease, m)
        self.d.sync()
        time.sleep(0.035)

    def key(self, name, ctrl=False, shift=False, times=1):
        ks = XK.string_to_keysym(name)
        check(ks, "unknown key " + name)
        code, need = self._code(ks)
        mods = []
        if ctrl:
            mods.append(self.d.keysym_to_keycode(XK.XK_Control_L))
        if shift or need:
            mods.append(self.d.keysym_to_keycode(XK.XK_Shift_L))
        for _ in range(times):
            self._tap(code, mods)
        self.settle(0.4)

    def type(self, text):
        for ch in text:
            code, shift = self._code(ord(ch) if ord(ch) < 256 else 0x01000000 + ord(ch))
            self._tap(code, [self.d.keysym_to_keycode(XK.XK_Shift_L)] if shift else [])
        self.settle()

    # window

    def resize(self, w, h):
        self.win.configure(width=w, height=h)
        self.settle(1.0)

    def close_window(self):
        """What a window manager's close button sends."""
        atom = self.d.intern_atom
        ev = protocol.event.ClientMessage(window=self.win, client_type=atom("WM_PROTOCOLS"),
                                          data=(32, [atom("WM_DELETE_WINDOW"), X.CurrentTime, 0, 0, 0]))
        self.win.send_event(ev, event_mask=X.NoEventMask)
        self.settle(1.5)

    def shot(self, tag):
        path = os.path.join(self.out, "%s-%s.png" % (self.name, tag))
        subprocess.run(["import", "-display", self.display, "-window", "root", path],
                       check=True, timeout=20, env=self.env())
        return path

    def pixels(self):
        """The window's pixels, to tell whether something changed."""
        g = self.win.get_geometry()
        return self.d.screen().root.get_image(0, 0, min(g.width, 1600), min(g.height, 1000), X.ZPixmap, 0xffffffff).data

    # documents

    def path(self, name):
        return os.path.join(self.tmp, "docs", name)

    def blobs(self, top=45):
        """Boxes of near-black ink below the toolbar, top to bottom: where the lines of a document
        are drawn, whatever the layout. Returns (x, y) centres."""
        g = self.win.get_geometry()
        w, h = min(g.width, 1600), min(g.height, 1000)
        data = self.pixels()
        rows = {}
        # the foot of the window is where the short notices show (toast.blood)
        for y in range(top, h - 65 if h > 400 else h):
            line = data[y * w * 4:(y + 1) * w * 4]
            xs = [x for x in range(0, w) if line[4 * x] < 110 and line[4 * x + 1] < 110 and line[4 * x + 2] < 110]
            if xs:
                rows[y] = (xs[0], xs[-1])
        out, band = [], []
        for y in sorted(rows):
            if band and y - band[-1] > 9:
                out.append(band)
                band = []
            band.append(y)
        if band:
            out.append(band)
        return [((min(rows[y][0] for y in b) + max(rows[y][1] for y in b)) // 2, (b[0] + b[-1]) // 2)
                for b in out if len(b) > 3]

    def region_at(self, index, count=3):
        found = self.blobs()
        check(len(found) == count, "expected %d lines of ink, found %r" % (count, found))
        return found[index]

    def write_doc(self, name, regions, title="t"):
        p = self.path(name)
        os.makedirs(p, exist_ok=True)
        with open(os.path.join(p, "document.json"), "w") as f:
            json.dump({"format": "quire/1", "meta": {"title": title}, "regions": regions}, f)
        return p


def read_doc(path):
    p = os.path.join(path, "document.json") if os.path.isdir(path) else path
    with open(p) as f:
        return json.load(f)


def exprs(doc):
    return [r.get("expr", "").replace(" ", "") for r in doc["regions"]]


def math(i, expr, x=40, y=None):
    """A math line as the original stores one: `a =` shows the value of a."""
    r = {"id": "r%d" % i, "kind": "math", "at": [x, 40 + 60 * i if y is None else y], "expr": expr}
    if expr.endswith("="):
        r.update(expr=expr[:-1].rstrip(), show="value")
    return r


SCENARIOS = {}


def scenario(f):
    SCENARIOS[f.__name__.replace("_", "-")] = f
    return f


# Positions in the 1280x820 window, from the screens as built.
BLANK = (447, 276)
MATH = (403, 20)
OUTSIDE = (900, 700)
CELL_A1 = (171, 161)
SAVE_NAME = (330, 68)
THEME_SELECT = (640, 279)
THEME_DARK = (480, 358)
DARK_PAGE = (432, 308)
EXPORT_WORD = (115, 207)
EXPORT_PDF = (115, 232)
PALETTE_FIELD = (600, 125)
MENUS = {"file": (72, 20), "insert": (560, 20), "share": (1096, 20), "zoom": (1202, 20), "help": (1256, 20)}


def saved_in(s, path, after="Ctrl+S"):
    s.key("s", ctrl=True)
    s.must_live(after)
    return read_doc(path)


def blank_document(s):
    s.start()
    s.click(*BLANK)


def add_math(s, text):
    s.click(*MATH)
    s.type(text)
    s.key("Return")


def save_as(s, path, click=False):
    s.key("s", ctrl=True, shift=True)
    s.shot("saveas")
    if click:
        s.click(*SAVE_NAME)
    s.key("a", ctrl=True)
    s.type(path)
    s.key("Return")
    s.must_live("Save as")
    check(os.path.exists(path), "Save as wrote nothing at " + os.path.basename(path))


@scenario
def blank(s):
    """A blank document, saved, is an empty quire/1 document."""
    blank_document(s)
    s.shot("blank")
    p = s.path("new.quire")
    save_as(s, p)
    d = read_doc(p)
    check(d["format"] == "quire/1" and d["regions"] == [], "saved %r" % d)


@scenario
def type_after_enter(s):
    """smoke: three lines typed with Enter between them make three regions."""
    blank_document(s)
    s.click(*MATH)
    for i, line in enumerate(["q:=12 kN/m", "L:=6 m", "M:=q*L^2/8="]):
        if i:
            s.key("Return")
        s.type(line)
    s.key("Escape")
    s.shot("done")
    p = s.path("t.quire")
    save_as(s, p)
    got = exprs(read_doc(p))
    check(got == ["q:=12kN/m", "L:=6m", "M:=q*L^2/8"], "saved %r" % got)
    check(read_doc(p)["regions"][2].get("show") == "value", "M has no show:value")


@scenario
def save_as_focus(s):
    """Save as takes what is typed without a click first."""
    blank_document(s)
    add_math(s, "a:=2")
    save_as(s, s.path("f.quire"), click=False)


@scenario
def calculate(s):
    """The same three lines, one Math button each: 54 kN·m on screen and from the saved file."""
    blank_document(s)
    for line in ["q:=12 kN/m", "L:=6 m", "M:=q*L^2/8="]:
        add_math(s, line)
        s.must_live(line)
    s.shot("done")
    p = s.path("beam.quire")
    save_as(s, p)
    got = exprs(read_doc(p))
    check(got == ["q:=12kN/m", "L:=6m", "M:=q*L^2/8"], "saved %r" % got)
    check(read_doc(p)["regions"][2].get("show") == "value", "M has no show:value")
    units = read_doc(p).get("settings", {}).get("display", {}).get("resultUnits")
    check(units == "working", "a new document has resultUnits %r, so M shows in J, not kN·m" % units)
    if s.oracle:
        out = subprocess.run([s.oracle, "eval", p], capture_output=True, text=True, timeout=20).stdout
        check("54" in out and "kN" in out, "the original evaluates the saved file as %r" % out)
        return "(original: %s)" % " | ".join(out.split("\n")[-4:]).strip(" |")


THREE = [math(0, "a := 2", 0, 40), math(1, "b := a*3 =", 0, 140), math(2, "c := b + 1 =", 0, 240)]


@scenario
def open_save(s):
    """Saving what was opened changes nothing."""
    out = []
    found = []
    for crate in sorted(os.listdir(FIXTURES)):
        d = os.path.join(FIXTURES, crate, "tests", "fixtures")
        if os.path.isdir(d):
            found += [(n, os.path.join(d, n)) for n in sorted(os.listdir(d))
                      if n.endswith(".quire") and os.path.isdir(os.path.join(d, n))]
    check(found, "no fixtures")
    bad = []
    for name, src in found:
        p = s.path(name)
        shutil.copytree(src, p)
        before = read_doc(p)
        stamp = os.stat(p + "/document.json").st_mtime_ns
        s.start(p)
        s.shot(name)
        s.key("s", ctrl=True)
        s.must_live("saving " + name)
        after = read_doc(p)
        wrote = os.stat(p + "/document.json").st_mtime_ns != stamp
        if before != after:
            diff = [k for k in set(before) | set(after) if before.get(k) != after.get(k)]
            ids = [x.get("id") for x, y in zip(before["regions"], after["regions"]) if x != y]
            bad.append("%s changed %s %s" % (name, diff, ids[:4]))
        out.append("%s%s" % (name, "" if wrote else " (not rewritten)"))
    check(not bad, "; ".join(bad))
    return ", ".join(out)


@scenario
def select_delete_undo(s):
    """Click selects, arrows move (and are saved), Del removes, Ctrl+Z and Ctrl+Shift+Z undo and redo."""
    p = s.write_doc("r.quire", THREE)
    s.start(p)
    s.shot("open")
    s.click(*s.region_at(1))
    s.shot("selected")
    s.key("Right", times=3)
    at = saved_in(s, p, "arrow keys")["regions"][1]["at"]
    s.click(*OUTSIDE)
    s.key("Escape")
    s.click(*s.region_at(1))
    s.key("Delete")
    s.shot("deleted")
    got = [r["id"] for r in saved_in(s, p, "Delete")["regions"]]
    check(got == ["r0", "r2"], "after Del the file has %r (arrows left it at %r)" % (got, at))
    s.key("z", ctrl=True)
    got = sorted(r["id"] for r in saved_in(s, p, "undo")["regions"])
    check(got == ["r0", "r1", "r2"], "after undo the file has %r" % got)
    s.key("z", ctrl=True, shift=True)
    got = [r["id"] for r in saved_in(s, p, "redo")["regions"]]
    check(got == ["r0", "r2"], "after redo the file has %r" % got)
    check(at != [0, 140], "Del, undo and redo work, but the arrow keys did not move the region")
    return "arrows moved it to %r" % at


@scenario
def drag(s):
    """Dragging a region moves it, and the place is saved."""
    p = s.write_doc("d.quire", THREE)
    s.start(p)
    x, y = s.region_at(1)
    s.drag(x, y, x + 120, y + 50)
    s.shot("dragged")
    at = saved_in(s, p, "dragging")["regions"][1]["at"]
    check(at != [0, 140], "dragging did not move the region (at %r)" % at)
    return "moved to %r" % at


DISCARD, KEEP = (780, 174), (700, 174)  # the buttons of "You have unsaved changes. Discard them?"


def recovery_copies(s):
    d = os.path.join(s.tmp, "config", "quire")
    return [n for n in (os.listdir(d) if os.path.isdir(d) else []) if n.startswith("recovery")]


@scenario
def unsaved_close(s):
    """Closing with unsaved changes asks first, every time; discarding leaves no recovery copy."""
    p = s.write_doc("u.quire", THREE)
    s.start(p)
    add_math(s, "z:=1")
    time.sleep(4)  # the recovery copy is written 3 s after the last edit
    check(recovery_copies(s), "no recovery copy of the unsaved work was kept")
    s.close_window()
    s.shot("asked")
    check(s.alive(), "closed at once, losing the change")
    s.close_window()
    check(s.alive(), "a second close dropped the change without an answer")
    s.key("Return")
    s.close_window()
    check(s.alive(), "Enter discarded the change")
    s.click(*KEEP)
    check(s.alive() and recovery_copies(s), "Cancel closed the window or dropped the copy")
    s.close_window()
    s.click(*DISCARD)
    time.sleep(1.5)
    check(not s.alive(), "Discard did not close the window")
    check(s.proc.returncode == 0, "the app ended with %r" % s.proc.returncode)
    check(len(read_doc(p)["regions"]) == 3, "closing saved without being asked")
    check(not recovery_copies(s), "the discarded work would be offered back: %r" % recovery_copies(s))


@scenario
def look_and_close(s):
    """Clicking on empty paper and typing nothing is no change: the window closes without asking."""
    s.start(s.write_doc("l.quire", THREE))
    s.click(300, 500)
    s.click(400, 600)
    s.close_window()
    s.shot("closed")
    check(not s.alive(), "asked about changes nobody made")
    check(not recovery_copies(s), "a recovery copy of nothing was left")


@scenario
def open_over_unsaved(s):
    """unsaved-work: leaving an edited document by the palette does not drop it silently."""
    blank_document(s)
    add_math(s, "a:=2")
    s.click(*OUTSIDE)
    s.key("k", ctrl=True)
    s.click(*PALETTE_FIELD)
    s.type("New Document")
    s.shot("palette")
    s.key("Return")
    s.shot("asked")
    s.key("Escape")
    s.click(*OUTSIDE)
    s.key("Escape")
    p = s.path("kept.quire")
    save_as(s, p)
    got = exprs(read_doc(p))
    check(got == ["a:=2"], "the edited document was replaced without a second ask: saved %r" % got)


@scenario
def save_as_while_editing(s):
    """Ctrl+Shift+S in the middle of a formula: the file name goes to Save as, not the document."""
    blank_document(s)
    s.click(*MATH)
    s.type("a:=2")
    p = s.path("e.quire")
    save_as(s, p)
    got = exprs(read_doc(p))
    check(got == ["a:=2"], "saved %r" % got)


@scenario
def table_focus(s):
    """A new table takes what is typed without a click first."""
    table_cell(s, click=False)


@scenario
def table_cell(s, click=True):
    """Editing a table cell reaches the file."""
    p = s.write_doc("t.quire", [])
    s.start(p)
    s.key("k", ctrl=True)
    s.click(*PALETTE_FIELD)
    s.type("table")
    s.shot("palette")
    s.key("Return")
    s.shot("inserted")
    if click:
        s.click(*CELL_A1)
    s.type("Span")
    s.key("Tab")
    s.type("12 m")
    s.shot("typed")
    s.click(*OUTSIDE)
    s.shot("after")
    d = saved_in(s, p)
    check(len(d["regions"]) == 1 and d["regions"][0]["kind"] == "table", "inserted %r" % d["regions"])
    rows = d["regions"][0]["rows"]
    check(rows[0][:2] == ["Span", "12 m"], "typed Span, Tab, 12 m; saved %r" % rows)


@scenario
def palette_focus(s):
    """Ctrl+K takes what is typed without a click first."""
    s.start(s.write_doc("p.quire", THREE))
    s.key("k", ctrl=True)
    opened = s.pixels()
    s.type("table")
    s.shot("typed")
    check(s.pixels() != opened, "typing did not change the palette")


@scenario
def palette_enter(s):
    """Ctrl+K, a name, Enter runs the first command."""
    p = s.write_doc("p.quire", THREE)
    s.start(p)
    s.key("k", ctrl=True)
    s.shot("open")
    s.click(*PALETTE_FIELD)
    s.type("table")
    s.key("Return")
    s.shot("ran")
    s.key("Escape")
    s.click(*OUTSIDE)
    kinds = [r["kind"] for r in saved_in(s, p, "palette")["regions"]]
    check("table" in kinds, "Enter did not run the command: %r" % kinds)


@scenario
def menus(s):
    """Each toolbar menu opens and closes again with Escape; nothing is changed or saved."""
    p = s.write_doc("m.quire", THREE)
    s.start(p)
    before = read_doc(p)
    dead = []
    for name, at in MENUS.items():
        s.click(*OUTSIDE)
        s.key("Escape")
        closed = s.pixels()
        s.click(*at)
        s.shot(name)
        s.must_live(name + " menu")
        if s.pixels() == closed:
            dead.append(name)
        s.key("Escape")
        s.must_live("Escape in " + name)
    check(read_doc(p) == before, "opening menus changed the file")
    check(not dead, "nothing opened for: " + ", ".join(dead))


@scenario
def context_menu(s):
    """A right click on a region selects it and opens its menu; Escape closes it."""
    p = s.write_doc("c.quire", THREE)
    s.start(p)
    x, y = s.region_at(1)
    before = s.pixels()
    s.click(x, y, button=3)
    s.shot("open")
    s.must_live("right click")
    opened = s.pixels()
    check(opened != before, "no menu")
    s.key("Escape")
    s.shot("closed")
    check(s.pixels() != opened, "Escape did not close the menu")
    check(exprs(saved_in(s, p)) == ["a:=2", "b:=a*3", "c:=b+1"], "the menu changed the document")


@scenario
def undo_typing(s):
    """Undo after typing in a formula brings the formula back."""
    p = s.write_doc("u.quire", THREE)
    s.start(p)
    x, y = s.region_at(1)
    s.click(x, y)
    s.key("Return")
    s.key("End")
    s.type("+1")
    s.key("Escape")
    changed = exprs(saved_in(s, p))
    check(changed[1] != "b:=a*3", "typing did not change the formula: %r" % changed)
    s.key("z", ctrl=True)
    got = exprs(saved_in(s, p, "undo"))
    check(got == ["a:=2", "b:=a*3", "c:=b+1"], "typed %r, after undo %r" % (changed[1], got))


@scenario
def changed_on_disk(s):
    """disk-safety: a file someone else changed is not saved over without asking."""
    p = s.write_doc("d.quire", THREE)
    s.start(p)
    theirs = [math(0, "theirs := 1")]
    time.sleep(1.1)
    s.write_doc("d.quire", theirs)
    add_math(s, "mine:=2")
    s.key("s", ctrl=True)
    s.must_live("saving over a changed file")
    s.shot("asked")
    got = exprs(read_doc(p))
    check(got == ["theirs:=1"], "their change was overwritten without asking: %r" % got)


def export(s, ext, item, regions=None):
    p = s.write_doc("x.quire", regions or THREE)
    s.start(p)
    s.click(*MENUS["file"])
    s.click(*item)
    s.shot("asked")
    out = s.path("out." + ext)
    s.key("a", ctrl=True)
    s.type(out)
    s.key("Return")
    s.must_live("export")
    s.settle(2)
    s.shot("done")
    check(os.path.exists(out), "no file written")
    with open(out, "rb") as f:
        head = f.read(4)
    check(head == (b"%PDF" if ext == "pdf" else b"PK\x03\x04"), "not a %s: %r" % (ext, head))


@scenario
def export_pdf(s):
    """File menu, Export as PDF, a name: a PDF is written."""
    export(s, "pdf", EXPORT_PDF)


@scenario
def export_word(s):
    """File menu, Export as Word, a name: a docx is written, with a picture of each plot."""
    plots = [{"id": "p2", "kind": "plot2d", "at": [0, 240], "size": [400, 220],
              "series": [{"y": "x^2", "x": "x", "range": "0..10"}]},
             {"id": "p3", "kind": "plot3d", "at": [0, 480], "size": [320, 240],
              "series": [{"surface": "x*y", "xrange": "-1..1", "yrange": "-1..1"}]}]
    export(s, "docx", EXPORT_WORD, THREE + plots)
    with zipfile.ZipFile(s.path("out.docx")) as z:
        pictures = [z.read(n) for n in z.namelist() if n.startswith("word/media/") and n.endswith(".png")]
        for i, data in enumerate(pictures):
            with open(os.path.join(s.out, "%s-picture%d.png" % (s.name, i)), "wb") as f:
                f.write(data)
    sizes = sorted((int.from_bytes(d[16:20], "big"), int.from_bytes(d[20:24], "big")) for d in pictures)
    check(sizes == [(640, 480), (800, 440)], "the plot pictures are %r" % sizes)
    return "pictures %r" % sizes


@scenario
def dark_theme(s):
    """Theme Dark darkens the chrome, the page only with "Dark page in the dark theme"; both are
    kept over a restart and the document is left alone."""
    p = s.write_doc("k.quire", THREE)
    s.start(p)

    def light(x0, y0, x1, y1):
        data, width = s.pixels(), min(s.win.get_geometry().width, 1600)
        total = [data[4 * (y * width + x) + 1] for y in range(y0, y1, 3) for x in range(x0, x1, 7)]
        return sum(total) / len(total)

    def chrome():
        return light(0, 2, 1280, 38)

    def page():
        return light(300, 400, 1000, 700)

    was = chrome(), page()
    s.key("comma", ctrl=True)
    s.click(*THEME_SELECT)
    s.click(*THEME_DARK)
    s.key("Escape")
    s.shot("theme")
    check(chrome() < was[0] / 2, "toolbar %.0f then %.0f" % (was[0], chrome()))
    check(page() > 200, "the page went dark without the dark page option (%.0f)" % page())
    s.key("comma", ctrl=True)
    s.click(*DARK_PAGE)
    s.key("Escape")
    s.shot("page")
    check(page() < 90, "ticking dark page left the page at %.0f" % page())
    s.start(p)
    s.shot("restarted")
    check(chrome() < was[0] / 2, "after a restart the toolbar is light (%.0f)" % chrome())
    check(page() < 90, "after a restart the page is light (%.0f)" % page())
    check(read_doc(p)["regions"][1]["expr"] == "b := a*3", "the document changed")


@scenario
def resize(s):
    """The window shrinks and grows without dying, and redraws."""
    p = s.write_doc("z.quire", THREE)
    s.start(p)
    for w, h in [(700, 500), (400, 300), (1600, 1000), (1280, 820)]:
        s.resize(w, h)
        s.must_live("resizing to %dx%d" % (w, h))
        s.shot("%dx%d" % (w, h))


@scenario
def scroll(s):
    """The wheel reaches the last page."""
    p = s.write_doc("s.quire", [math(i, "x%d := %d =" % (i, i), 0, 40 + 150 * i) for i in range(30)])
    s.start(p)
    before = s.pixels()
    s.wheel(630, 500, 120)
    s.must_live("scrolling")
    s.shot("end")
    check(s.pixels() != before, "the page did not scroll")


@scenario
def ctrl_wheel_zoom(s):
    """Ctrl+wheel on the free canvas zooms at the pointer; a plain wheel only pans."""
    p = s.write_doc("z.quire", [math(1, "x := 1", 0, 40)])
    s.start(p)
    zoom = lambda: s.d.screen().root.get_image(1150, 0, 80, 40, X.ZPixmap, 0xffffffff).data
    before = zoom()
    s.wheel(630, 500, 2)
    check(zoom() == before, "a plain wheel changed the zoom")
    ctrl = s.d.keysym_to_keycode(XK.XK_Control_L)
    xtest.fake_input(s.d, X.KeyPress, ctrl)
    s.d.sync()
    try:
        s.wheel(630, 500, -3)
    finally:
        xtest.fake_input(s.d, X.KeyRelease, ctrl)
        s.d.sync()
    s.must_live("zooming")
    s.shot("zoomed")
    check(zoom() != before, "Ctrl+wheel did not zoom")


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--app", default=os.path.join(HERE, "..", "build", "quire-app"))
    ap.add_argument("--oracle", help="the original CLI, to re-evaluate saved documents")
    ap.add_argument("--out", default=os.path.join(tempfile.gettempdir(), "quire-drive-out"))
    ap.add_argument("--list", action="store_true")
    ap.add_argument("names", nargs="*")
    a = ap.parse_args()
    if a.list:
        print("\n".join(SCENARIOS))
        return 0
    os.environ.pop("WAYLAND_DISPLAY", None)
    os.environ.pop("DISPLAY", None)
    os.makedirs(a.out, exist_ok=True)
    bad = 0
    for name in a.names or list(SCENARIOS):
        try:
            with Session(os.path.abspath(a.app), a.out, name) as s:
                s.oracle = a.oracle
                try:
                    note = SCENARIOS[name](s)
                    print("PASS %s %s" % (name, note or ""))
                except Exception:
                    bad += 1
                    if s.alive() and s.win:
                        s.shot("failed")
                    raise
        except Failed as e:
            print("FAIL %s: %s" % (name, e))
        except Exception:
            print("ERROR %s: %s" % (name, traceback.format_exc(limit=4)))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
