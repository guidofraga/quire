#!/usr/bin/env python3
"""A random user in the real window: looks for crashes and corrupted documents.

    python3 -I blood/e2e/monkey.py --app PATH --oracle PATH [--seeds 1..20] [--steps 40]
    python3 -I blood/e2e/monkey.py ... --seeds 7 --reduce

On the private X server of drive.py, with the app confined by bwrap to its temporary folder.
After each run: the app is alive, its memory is bounded, the saved document loads in the
original, reopening gives the same regions, and undoing everything gives the first ones back.
A failure prints its seed; --reduce shortens it to the actions that are needed.
"""
import argparse
import glob
import json
import os
import random
import shutil
import subprocess
import sys
import tempfile
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import drive  # noqa: E402

REPO = drive.REPO
MEMORY_LIMIT_MB = 1500
EMPTY = (1150, 760)


class Monkey(drive.Session):
    def __enter__(self):
        super().__enter__()
        # no browser or file chooser of the desktop
        os.makedirs(self.tmp + "/bin")
        for name in ("xdg-open", "zenity", "kdialog", "gio"):
            p = os.path.join(self.tmp, "bin", name)
            with open(p, "w") as f:
                f.write("#!/bin/sh\nexit 0\n")
            os.chmod(p, 0o755)
        return self

    def env(self):
        env = super().env()
        env["UI_NO_PORTAL"] = "1"
        env["PATH"] = self.tmp + "/bin:" + env["PATH"]
        env["QUIRE_FONTS"] = os.path.join(REPO, "blood", "app", "fonts")
        return env

    def windows(self):
        found = []
        for w in self.d.screen().root.query_tree().children:
            try:
                if w.get_attributes().map_state == drive.X.IsViewable and w.get_geometry().width > 200:
                    found.append(w)
            except Exception:  # gone between the two calls
                pass
        return found

    def stop_app(self):
        """The app dies a moment after bwrap: its window must be gone before the next one."""
        super().stop_app()
        deadline = time.time() + 5
        while self.d and self.windows() and time.time() < deadline:
            time.sleep(0.1)

    def settle(self, seconds=0.5):
        self.d.sync()
        time.sleep(min(seconds, 0.12))

    def rss_mb(self):
        """The resident memory of the app and its children."""
        if not self.proc:
            return 0
        pids, total = [self.proc.pid], 0
        while pids:
            pid = pids.pop()
            try:
                with open("/proc/%d/task/%d/children" % (pid, pid)) as f:
                    pids += [int(x) for x in f.read().split()]
                with open("/proc/%d/status" % pid) as f:
                    for line in f:
                        if line.startswith("VmRSS:"):
                            total += int(line.split()[1]) // 1024
            except OSError:
                pass
        return total


def wrapper(tmp, app):
    """A script that runs the app with everything but its own folder read-only."""
    path = os.path.join(tmp, "app.sh")
    with open(path, "w") as f:
        f.write("#!/bin/sh\nexec bwrap --die-with-parent --ro-bind / / --dev-bind /dev /dev --bind %s %s "
                "--bind /tmp/.X11-unix /tmp/.X11-unix %s \"$@\"\n" % (tmp, tmp, app))
    os.chmod(path, 0o755)
    return path


def sources():
    found = sorted(glob.glob(os.path.join(REPO, "crates", "quire-service", "templates", "*.json")))
    found += sorted(glob.glob(os.path.join(REPO, "docs", "examples", "*.quire")))
    found += sorted(glob.glob(os.path.join(REPO, "crates", "*", "tests", "fixtures", "*.quire")))
    return found


TEXTS = ["x:=2", "y:=x*3=", "q:=12 kN/m", "f(t):=t^2", "a/b", "sqrt(2)=", "1/0=", "M:=[1,2;3,4]=", "\"note", "abc", "12 m",
         "=A1+1", "=SUM(A1:B2)", "# Title", "((((", ")", "^", "_", ":", "=", "'m", "x+", "int(x,x,0,1)=", "  ", "é∞"]
KEYS = [("Return", 0, 0), ("Escape", 0, 0), ("Tab", 0, 0), ("Tab", 0, 1), ("Delete", 0, 0), ("BackSpace", 0, 0), ("Up", 0, 0),
        ("Down", 0, 0), ("Left", 0, 0), ("Right", 0, 0), ("Home", 0, 0), ("End", 0, 0), ("Prior", 0, 0), ("Next", 0, 0),
        ("z", 1, 0), ("z", 1, 1), ("y", 1, 0), ("d", 1, 0), ("a", 1, 0), ("c", 1, 0), ("x", 1, 0), ("v", 1, 0), ("s", 1, 0),
        ("k", 1, 0), ("f", 1, 0), ("equal", 1, 0), ("minus", 1, 0), ("space", 0, 0), ("Return", 0, 1)]


def actions(seed, steps):
    rng = random.Random(seed)

    def point():
        r = rng.random()
        if r < 0.6:
            return rng.randint(40, 700), rng.randint(70, 700)
        if r < 0.75:
            return rng.randint(5, 1275), rng.randint(8, 40)
        if r < 0.9:
            return rng.randint(900, 1275), rng.randint(60, 800)
        return rng.randint(5, 1275), rng.randint(5, 815)

    out = []
    for _ in range(steps):
        kind = rng.choices(["click", "double", "right", "drag", "wheel", "type", "key"], [30, 8, 6, 8, 5, 20, 23])[0]
        if kind in ("click", "double", "right"):
            out.append((kind, *point()))
        elif kind == "drag":
            out.append((kind, *point(), *point()))
        elif kind == "wheel":
            out.append((kind, *point(), rng.randint(-8, 8)))
        elif kind == "type":
            out.append((kind, rng.choice(TEXTS)))
        else:
            out.append((kind, *rng.choice(KEYS)))
    return out


def perform(s, a):
    kind = a[0]
    if kind == "click":
        s.click(a[1], a[2])
    elif kind == "double":
        s.click(a[1], a[2], times=2)
    elif kind == "right":
        s.click(a[1], a[2], button=3)
    elif kind == "drag":
        s.drag(*a[1:])
    elif kind == "wheel":
        s.wheel(*a[1:])
    elif kind == "type":
        s.type(a[1])
    else:
        s.key(a[1], ctrl=bool(a[2]), shift=bool(a[3]))


def leave(s):
    """Out of every field, menu and dialog."""
    for _ in range(3):
        s.key("Escape")
    s.click(*EMPTY)
    s.key("Escape")


def regions(path):
    """The regions of a saved document, without the empty lines a click on the paper starts."""
    return drive.read_doc(path)["regions"]


def save_to(s, name):
    path = s.path(name)
    for attempt in range(2):
        leave(s)
        s.key("s", ctrl=True, shift=True)
        time.sleep(0.4)
        s.key("a", ctrl=True)
        s.type(path)
        s.key("Return")
        time.sleep(0.6)
        s.must_live("Save as")
        if os.path.exists(path):
            return path
    drive.check(False, "nosave: Save as wrote nothing")


def loads(oracle, path):
    out = subprocess.run([oracle, "eval", path], capture_output=True, text=True, timeout=30)
    drive.check(out.returncode in (0, 1), "the original cannot read the saved document: %s %s"
                % (out.returncode, out.stderr[-300:]))


def run(app, oracle, out, seed, todo):
    """None when the run passes, else what failed."""
    src = sources()[seed % len(sources())]
    try:
        with Monkey(os.path.abspath(app), out, "seed%d" % seed) as s:
            s.app = wrapper(s.tmp, s.app)
            doc = s.path("doc.quire")
            if os.path.isdir(src):
                shutil.copytree(src, doc)
            else:
                os.makedirs(doc)
                shutil.copy(src, doc + "/document.json")
            try:
                s.start(doc)
                first = regions(save_to(s, "first.quire"))
                s.start(s.path("first.quire"))
                start_mb = s.rss_mb()
                for i, a in enumerate(todo):
                    perform(s, a)
                    s.must_live("action %d %r" % (i, a))
                    if i % 5 == 4:
                        mb = s.rss_mb()
                        drive.check(mb < MEMORY_LIMIT_MB, "memory: %d MB (from %d) after action %d" % (mb, start_mb, i))
                last = save_to(s, "last.quire")
                loads(oracle, last)
                kept = regions(last)
                for i in range(len(todo) + 5):
                    s.key("z", ctrl=True)
                    s.must_live("undo %d" % i)
                undone = regions(save_to(s, "undone.quire"))
                # another document may have been opened by the random actions
                title = lambda p: drive.read_doc(p).get("meta", {}).get("title")
                if title(s.path("undone.quire")) == title(s.path("first.quire")):
                    drive.check(undone == first, "undo: undoing everything differs: " + difference(first, undone))
                s.start(last)
                again = regions(save_to(s, "again.quire"))
                drive.check(again == kept, "reopen: regions differ: " + difference(kept, again))
                loads(oracle, s.path("again.quire"))
            except Exception:
                if s.alive() and s.win:
                    s.shot("failed")
                raise
    except drive.Failed as e:
        return str(e)
    except Exception as e:
        return "harness: %r" % e
    return None


def difference(a, b):
    ids = lambda x: [r.get("id") for r in x]
    if ids(a) != ids(b):
        return "ids %s -> %s (%d -> %d)" % (sorted(set(ids(a)) - set(ids(b)))[:4], sorted(set(ids(b)) - set(ids(a)))[:4], len(a), len(b))
    for x, y in zip(a, b):
        if x != y:
            return "%s -> %s" % (json.dumps(x)[:200], json.dumps(y)[:200])
    return "?"


def reduce(app, oracle, out, seed, todo, what, budget):
    """Removes ever smaller chunks while the same kind of failure stays."""
    kind = what.split(":")[0][:12]
    size = max(len(todo) // 2, 1)
    end = time.time() + budget
    while size and time.time() < end:
        i = 0
        while i < len(todo) and time.time() < end:
            shorter = todo[:i] + todo[i + size:]
            got = run(app, oracle, out, seed, shorter)
            if got and got.split(":")[0][:12] == kind:
                todo, what = shorter, got
            else:
                i += size
        size //= 2
    return todo, what


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--app", default=os.path.join(REPO, "blood", "build", "quire-app"))
    ap.add_argument("--oracle", required=True)
    ap.add_argument("--out", default=os.path.join(tempfile.gettempdir(), "quire-monkey"))
    ap.add_argument("--seeds", default="1..10")
    ap.add_argument("--steps", type=int, default=40)
    ap.add_argument("--reduce", action="store_true")
    ap.add_argument("--budget", type=int, default=240, help="seconds to reduce one failure")
    ap.add_argument("--replay", help="a JSON list of actions to run for the first seed")
    ap.add_argument("--until", type=float, default=0, help="stop starting runs after this many seconds")
    a = ap.parse_args()
    os.environ.pop("WAYLAND_DISPLAY", None)
    os.environ.pop("DISPLAY", None)
    os.makedirs(a.out, exist_ok=True)
    first, _, last = a.seeds.partition("..")
    began, failures, runs = time.time(), 0, 0
    for seed in range(int(first), int(last or first) + 1):
        if a.until and time.time() - began > a.until:
            break
        todo = json.loads(a.replay) if a.replay else actions(seed, a.steps)
        what = run(a.app, a.oracle, a.out, seed, todo)
        runs += 1
        if what:
            failures += 1
            if a.reduce:
                todo, what = reduce(a.app, a.oracle, a.out, seed, todo, what, a.budget)
            print("FAIL seed %d (%s): %s\n  %s" % (seed, os.path.basename(sources()[seed % len(sources())]), what,
                                                   json.dumps(todo)), flush=True)
        else:
            print("ok seed %d" % seed, flush=True)
    print("%d runs, %d failures" % (runs, failures))
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
