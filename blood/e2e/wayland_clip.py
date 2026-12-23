#!/usr/bin/env python3
"""The clipboard on Wayland, on a private headless mutter with its own session bus and runtime
directory: the user's session is never touched.

    python3 -I blood/e2e/wayland_clip.py --app PATH [--work DIR]

The other program is mutter's RemoteDesktop clipboard (its own selection source, fed and read
through pipes), which also types and moves the pointer; wl-copy and wl-paste are a second client.
"""
import argparse
import base64
import json
import os
import re
import select
import shutil
import subprocess
import sys
import tempfile
import threading
import time

from gi.repository import Gio, GLib

PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==")
RD = "org.gnome.Mutter.RemoteDesktop"
TEXT = "text/plain;charset=utf-8"


def check(ok, message):
    if not ok:
        raise AssertionError(message)


class Desk:
    def __init__(self, app, work):
        self.app, self.proc, self.kids = app, None, []
        self.tmp = tempfile.mkdtemp(prefix="wl-", dir=work)
        for d in ("run", "home", "config", "data", "cache", "state", "docs"):
            os.makedirs(os.path.join(self.tmp, d), mode=0o700)
        t = self.tmp
        self.env = {"PATH": "/usr/bin:/bin", "LANG": "en_US.UTF-8", "HOME": t + "/home", "XDG_RUNTIME_DIR": t + "/run",
                    "XDG_CONFIG_HOME": t + "/config", "XDG_DATA_HOME": t + "/data", "XDG_CACHE_HOME": t + "/cache",
                    "XDG_STATE_HOME": t + "/state", "GSETTINGS_BACKEND": "memory", "UI_NO_PORTAL": "1"}
        bus = subprocess.Popen(["dbus-daemon", "--session", "--nofork", "--print-address=1"], env=self.env,
                               stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
        self.kids.append(bus)
        address = bus.stdout.readline().strip()
        check(address, "no private bus")
        self.env["DBUS_SESSION_BUS_ADDRESS"] = address
        # mutter takes its layout from localed: answer for it on the private bus (br, dead keys),
        # so neither the machine's configured keymap nor its system bus is used
        locale = subprocess.Popen(["python3", "-I", os.path.join(os.path.dirname(os.path.abspath(__file__)),
                                   "wayland_locale1.py"), address], env=self.env, stdout=subprocess.PIPE, text=True)
        self.kids.append(locale)
        check(locale.stdout.readline(), "no locale1")
        self.kids.append(subprocess.Popen(
            ["mutter", "--headless", "--wayland", "--no-x11", "--wayland-display", "wl-quire-test",
             "--virtual-monitor", "1280x820"], env=dict(self.env, DBUS_SYSTEM_BUS_ADDRESS=address), stdout=subprocess.DEVNULL,
            stderr=open(t + "/mutter.log", "w")))
        self.env["WAYLAND_DISPLAY"] = "wl-quire-test"
        self.bus = Gio.DBusConnection.new_for_address_sync(
            address, Gio.DBusConnectionFlags.AUTHENTICATION_CLIENT | Gio.DBusConnectionFlags.MESSAGE_BUS_CONNECTION,
            None, None)
        deadline = time.time() + 15
        while True:
            try:
                self.session = self.bus.call_sync(RD, "/org/gnome/Mutter/RemoteDesktop", RD, "CreateSession", None,
                                                  None, 0, 2000, None).unpack()[0]
                break
            except GLib.Error:
                check(time.time() < deadline, "mutter did not come up")
                time.sleep(0.2)
        self.offered, self.serve, self.threads, self.asked = [], None, [], []
        self.bus.signal_subscribe(None, RD + ".Session", None, self.session, None, 0, self.signal)
        self.call("Start")
        self.call("EnableClipboard", GLib.Variant("(a{sv})", ({},)))

    def call(self, method, args=None):
        return self.bus.call_sync(RD, self.session, RD + ".Session", method, args, None, 0, 5000, None)

    def signal(self, _c, _s, _p, _i, name, params):
        if name == "SelectionOwnerChanged":
            options = params.unpack()[0]
            self.offered = list(options.get("mime-types", ([],))[0] if isinstance(options.get("mime-types"), tuple)
                                else options.get("mime-types", []))
            self.ours = options.get("session-is-owner", False)
        elif name == "SelectionTransfer" and self.serve:
            mime, serial = params.unpack()
            self.serve(mime, serial)

    def pump(self, seconds):
        end = time.time() + seconds
        ctx = GLib.MainContext.default()
        while True:
            while ctx.iteration(False):
                pass
            for t, serial in [x for x in self.threads if not x[0].is_alive()]:
                self.threads.remove((t, serial))
                try:
                    self.call("SelectionWriteDone", GLib.Variant("(ub)", (serial, True)))
                except GLib.Error:
                    pass
            if time.time() >= end:
                return
            time.sleep(0.005)

    def fd_of(self, method, args):
        result, fds = self.bus.call_with_unix_fd_list_sync(RD, self.session, RD + ".Session", method, args, None, 0,
                                                           5000, None, None)
        return fds.get(result.unpack()[0])

    # the other program

    def own(self, data, mode="whole"):
        """Takes the clipboard with `data` (mime -> bytes); `mode`: whole, cut (closes half way) or mute."""
        self.asked = []

        def serve(mime, serial):
            self.asked.append(mime)
            if mode == "mute":
                return
            fd = self.fd_of("SelectionWrite", GLib.Variant("(u)", (serial,)))
            body = data.get(mime, b"")

            def write():
                view = memoryview(body if mode == "whole" else body[: len(body) // 2])
                try:
                    while view:
                        view = view[os.write(fd, view):]
                except OSError:
                    pass
                os.close(fd)

            t = threading.Thread(target=write, daemon=True)
            t.start()
            self.threads.append((t, serial))

        self.serve = serve
        self.call("SetSelection", GLib.Variant("(a{sv})", ({"mime-types": GLib.Variant("as", list(data))},)))
        self.pump(0.5)

    def read(self, mime, seconds=8.0):
        try:
            fd = self.fd_of("SelectionRead", GLib.Variant("(s)", (mime,)))
        except GLib.Error as e:
            return None
        parts, end = [], time.time() + seconds
        while time.time() < end:
            self.pump(0)
            if select.select([fd], [], [], 0.05)[0]:
                got = os.read(fd, 1 << 16)
                if not got:
                    os.close(fd)
                    return b"".join(parts)
                parts.append(got)
        os.close(fd)
        return None

    # input

    def key(self, code, ctrl=False):
        for k, down in ([(29, True)] if ctrl else []) + [(code, True), (code, False)] + ([(29, False)] if ctrl else []):
            self.call("NotifyKeyboardKeycode", GLib.Variant("(ub)", (k, down)))
            self.pump(0.03)

    def pointer(self):
        with open(self.log, errors="replace") as f:
            found = re.findall(r"wl_pointer[#@]\d+\.(?:motion\(\d+|enter\(\d+, wl_surface[#@]\d+), ([-\d.]+), ([-\d.]+)\)", f.read())
        return (float(found[-1][0]), float(found[-1][1])) if found else None

    def move_by(self, dx, dy):
        self.call("NotifyPointerMotionRelative", GLib.Variant("(dd)", (dx, dy)))
        self.pump(0.15)

    def goto(self, x, y):
        """Moves the pointer to (x, y) of the app's window, finding it by what the app is told."""
        # the seat gains its pointer with the first motion, and the app binds it only then
        self.key(1)  # the keyboard first, as a person's session has it
        self.move_by(1, 1)
        self.pump(0.5)
        self.move_by(-4000, -4000)
        here = None
        for step in range(40):
            self.move_by(40, 30)
            here = self.pointer()
            if here:
                break
        check(here, "the pointer never entered the window")
        for _ in range(4):
            here = self.pointer()
            self.move_by(x - here[0], y - here[1])
        here = self.pointer()
        check(abs(here[0] - x) < 3 and abs(here[1] - y) < 3, "pointer at %r, wanted %r" % (here, (x, y)))

    def click(self, x, y, button=272, straight=False):
        if straight:
            # straight from where it is, as a hand does inside an open menu
            here = self.pointer()
            self.move_by(x - here[0], y - here[1])
        else:
            self.goto(x, y)
        for down in (True, False):
            self.call("NotifyPointerButton", GLib.Variant("(ib)", (button, down)))
            self.pump(0.1)

    # the app

    def doc(self, name, regions):
        return self.folder(name, regions, {})

    def folder(self, name, regions, files):
        path = os.path.join(self.tmp, "docs", name)
        os.makedirs(os.path.join(path, "assets"))
        with open(os.path.join(path, "document.json"), "w") as f:
            json.dump({"format": "quire/1", "meta": {}, "regions": regions}, f)
        for n, data in files.items():
            with open(os.path.join(path, n), "wb") as f:
                f.write(data)
        return path

    def start(self, path):
        self.stop()
        self.path, self.log = path, os.path.join(self.tmp, "app.log")
        env = dict(self.env, WAYLAND_DEBUG="client")
        self.proc = subprocess.Popen([self.app, path], env=env, cwd=self.tmp + "/docs",
                                     stdout=subprocess.DEVNULL, stderr=open(self.log, "w"))
        self.pump(3.0)
        check(self.proc.poll() is None, "the app exited %s" % self.proc.returncode)

    def stop(self):
        if self.proc:
            self.proc.kill()
            self.proc.wait()
            self.proc = None

    def saved(self, within=1.5):
        """Saves and reads the document."""
        self.key(31, ctrl=True)
        self.pump(within)
        check(self.proc.poll() is None, "the app exited %s" % self.proc.returncode)
        file = os.path.join(self.path, "document.json") if os.path.isdir(self.path) else self.path
        with open(file) as f:
            return json.load(f)["regions"]

    def copies_within(self, seconds):
        """Seconds until the app answers Ctrl+A, Ctrl+C by taking the clipboard."""
        start = time.time()
        self.ours = True
        self.key(30, ctrl=True)
        self.key(46, ctrl=True)
        while self.ours:
            check(time.time() - start < seconds, "no answer in %ss: the app is stuck" % seconds)
            check(self.proc.poll() is None, "the app exited %s" % self.proc.returncode)
            self.pump(0.05)
        return round(time.time() - start, 1)

    def close(self):
        self.stop()
        for k in reversed(self.kids):
            k.terminate()
            try:
                k.wait(5)
            except subprocess.TimeoutExpired:
                k.kill()
                k.wait()
        shutil.rmtree(self.tmp, ignore_errors=True)


def math(y, expr, **more):
    return dict({"id": "m%d" % y, "kind": "math", "at": [0, y], "expr": expr}, **more)


BIG = PNG + bytes(1_500_000)
PIC = "assets/0123456789abcdef.png"


def paste(d, data, mode="whole"):
    d.own(data, mode)
    d.key(47, ctrl=True)
    d.pump(1.5)
    d.pump(0.5)


def accents(d):
    """A dead acute then a letter, and c-cedilla, on a Brazilian keyboard."""
    d.start(d.doc("a.quire", [math(0, "a := 1")]))
    d.click(600, 500)
    d.pump(0.5)
    for code in (26, 18, 26, 30, 39):
        d.key(code)
    d.pump(1.0)
    got = [r.get("expr") for r in d.saved()]
    check("éáç" in got, "typed %r" % got)
    return "typed éáç"


def copy_out(d):
    d.start(d.folder("one.quire", [math(0, "alpha := 12"), {"id": "pic", "kind": "image", "at": [0, 60], "src": PIC, "size": [80, 80]}], {PIC: BIG}))
    d.key(30, ctrl=True)
    d.key(46, ctrl=True)
    d.pump(1.5)
    check(TEXT in d.offered and "text/html" in d.offered, "the app offers %r" % d.offered)
    text, page = d.read(TEXT), d.read("text/html")
    check(text is not None and text.decode().strip() == "alpha := 12", "text read %r" % text)
    check(page and len(page) > 1_900_000 and b"data-quire-clip" in page and b"<math" in page,
          "html read %s bytes" % (page and len(page)))
    got = subprocess.run(["wl-paste", "-n"], env=d.env, capture_output=True, timeout=10).stdout
    check(got.decode().strip() == "alpha := 12", "wl-paste read %r" % got[:80])
    d.pump(0.5)
    return "text and %d bytes of HTML read by mutter; text by wl-paste" % len(page)


def copy_inside(d):
    d.start(d.doc("in.quire", [math(0, "alpha := 12", note="mine")]))
    d.key(30, ctrl=True)
    d.key(46, ctrl=True)
    d.pump(1.0)
    d.key(47, ctrl=True)
    d.pump(1.5)
    got = d.saved()
    check(len(got) == 2 and [r.get("note") for r in got] == ["mine", "mine"], "saved %r" % got)
    return "copied and pasted a line with its note"


def copy_between(d):
    d.start(d.folder("src.quire", [{"id": "pic", "kind": "image", "at": [0, 0], "src": PIC, "size": [80, 80]}], {PIC: BIG}))
    d.key(30, ctrl=True)
    d.key(46, ctrl=True)
    d.pump(1.5)
    page = d.read("text/html")
    check(page and len(page) > 1_900_000, "a picture region alone offers %s" % (page and len(page)))
    paste_data = {"text/html": page}
    path = d.folder("dst.quire", [math(0, "b := 1")], {})
    d.start(path)
    paste(d, paste_data)
    got = d.saved()
    pics = [r for r in got if r["kind"] == "image"]
    check(pics and os.path.getsize(os.path.join(path, pics[0]["src"])) == len(BIG), "saved %r" % got)
    return "a picture region carried over in HTML alone, %d bytes" % len(BIG)


def copy_plot(d):
    """The one picture the app itself puts on the clipboard: a plot, from its menu."""
    plot = {"id": "flat", "kind": "plot2d", "at": [0, 0], "size": [400, 220],
            "series": [{"y": "x^2", "x": "x", "range": "0..10"}]}
    path = d.folder("plot.quire", [plot], {})
    d.start(path)
    d.click(250, 180, 273)
    d.pump(0.5)
    d.click(310, 351, straight=True)
    d.pump(3)
    check("image/png" in d.offered, "after Copy image the app offers %r" % d.offered)
    data = d.read("image/png")
    check(data and data[:8] == PNG[:8] and len(data) > 1000, "read %r" % (data and data[:8]))
    d.key(47, ctrl=True)
    d.pump(2)
    got = d.saved()
    check(len([r for r in got if r["kind"] == "image"]) == 1, "pasting our own copy gave %r" % got)
    return "read %d bytes of PNG and pasted them back" % len(data)


def paste_text(d):
    d.start(d.doc("t.quire", []))
    lines = "".join("v%d := %d\n" % (i, i) for i in range(3))
    paste(d, {TEXT: lines.encode()})
    got = d.saved()
    check([r.get("expr") for r in got] == ["v0 := 0", "v1 := 1", "v2 := 2"], "saved %r" % got)
    d.start(d.doc("big.quire", []))
    big = "word " * 300_000
    paste(d, {TEXT: big.encode()})
    d.pump(3)
    got = d.saved(3)
    check(len(got) == 1 and len(got[0].get("text", "")) > 1_400_000, "a 1.5 MB text gave %d regions, %d characters"
          % (len(got), len(got[0].get("text", "")) if got else 0))
    d.start(d.doc("w.quire", []))
    w = subprocess.Popen(["wl-copy", "-f", "-o", "q := 4"], env=d.env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    d.pump(1.5)
    d.key(47, ctrl=True)
    d.pump(1.5)
    if w.poll() is None:
        w.kill()
    w.wait()
    got = d.saved()
    check([r.get("expr") for r in got] == ["q := 4"], "from wl-copy: %r" % got)
    return "lines, 1.5 MB of text, and wl-copy's"


def paste_html(d):
    d.start(d.doc("h.quire", []))
    rows = "".join("<tr><td>row %d</td><td>%s</td></tr>" % (i, "x" * 1000) for i in range(1100))
    html = "<table><tr><th>a</th><th>b</th></tr>" + rows + "</table>"
    paste(d, {TEXT: b"a b", "text/html": html.encode()})
    d.pump(3)
    got = d.saved(3)
    check(len(got) == 1 and got[0]["kind"] == "table" and len(got[0]["rows"]) == 1101, "saved %d regions" % len(got))
    return "a table from %d bytes of HTML" % len(html)


def paste_picture(d):
    path = d.folder("p.quire", [math(0, "b := 1")], {})
    d.start(path)
    paste(d, {"image/png": BIG, "text/html": b'<img src="https://a.example/p.png">'})
    d.pump(3)
    got = d.saved(3)
    pics = [r for r in got if r["kind"] == "image"]
    check(pics and os.path.getsize(os.path.join(path, pics[0]["src"])) == len(BIG), "saved %r" % got)
    return "a %d byte picture" % len(BIG)


def closes_half_way(d):
    d.start(d.doc("c.quire", [math(0, "b := 1")]))
    paste(d, {TEXT: ("word " * 400_000).encode()}, "cut")
    got = d.saved(3)
    check(got[0]["expr"] == "b := 1", "saved %r" % got[:1])
    left = [(r["kind"], len(r.get("text", r.get("expr", "")))) for r in got[1:]]
    path = d.folder("cp.quire", [math(0, "b := 1")], {})
    d.start(path)
    paste(d, {"image/png": BIG}, "cut")
    pics = [r for r in d.saved(3) if r["kind"] == "image"]
    sizes = [os.path.getsize(os.path.join(path, r["src"])) for r in pics]
    return "app kept running; half a text left %r, half a picture left %r" % (left, sizes)


def never_answers(d):
    took = []
    for mimes in ([TEXT], [TEXT, "text/html"], ["image/png"]):
        d.start(d.doc("n%d.quire" % len(took), [math(0, "b := 1")]))
        d.own({m: b"" for m in mimes}, "mute")
        d.key(47, ctrl=True)
        d.pump(0.2)
        d.key(1)  # Escape
        took.append(d.copies_within(12))
        check(d.asked, "the app never asked")
    return "answered again after %r seconds" % took


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--app", required=True)
    ap.add_argument("--work", default=None)
    ap.add_argument("--out", default=None, help="kept for e2e/run.py")
    ap.add_argument("--only", default="")
    a = ap.parse_args()
    failed = 0
    for f in (accents, copy_out, copy_inside, copy_between, copy_plot, paste_text, paste_html, paste_picture, closes_half_way, never_answers):
        if a.only and f.__name__ not in a.only.split(","):
            continue
        d = None
        try:
            d = Desk(os.path.abspath(a.app), a.work)
            print("PASS", f.__name__, f(d), flush=True)
        except Exception as e:
            failed += 1
            print("FAIL", f.__name__, "%s: %s" % (type(e).__name__, str(e)[:300]), flush=True)
        finally:
            if d:
                d.close()
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
