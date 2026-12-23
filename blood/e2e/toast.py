"""The short notice at the foot of the window: it moves nothing, keeps the keys with the page, and goes.

python3 -I blood/e2e/toast.py [scenario ...] --app PATH
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import drive  # noqa: E402
from drive import check, math  # noqa: E402


def notice(s):
    """Saving says so at the foot; the page takes keys and clicks meanwhile; four seconds later it is gone."""
    from PIL import Image
    p = s.write_doc("n.quire", [math(0, "a := 2 m =", 40, 60), math(1, "b := 3 m =", 40, 120)])
    s.start(p)
    s.settle(0.5)
    s.shot("before")
    s.click(900, 500)
    s.type("c:=1")
    s.key("Escape")
    s.key("s", ctrl=True)
    s.settle(0.6)
    s.shot("shown")
    s.settle(4.6)
    s.shot("gone")

    def foot(name):
        path = [f for f in os.listdir(s.out) if f.endswith("-%s.png" % name) and "notice" in f][0]
        return Image.open(os.path.join(s.out, path)).convert("L").crop((400, 740, 880, 815))

    def dark(im):
        return sum(im.histogram()[:90])
    check(dark(foot("shown")) > 1500, "no notice after saving: %d dark points" % dark(foot("shown")))
    check(dark(foot("gone")) < 200, "the notice is still there: %d dark points" % dark(foot("gone")))


def notice_editing(s):
    """Ctrl+S in the middle of a formula, and with nothing changed, saves and says so too."""
    import json
    p = s.write_doc("m.quire", [math(0, "a := 2 m =", 40, 60)])
    s.start(p)
    s.settle(0.5)
    s.key("s", ctrl=True)
    s.settle(0.6)
    s.shot("clean")
    s.click(900, 500)
    s.type("c:=17")
    s.key("s", ctrl=True)
    s.settle(0.6)
    s.shot("typing")
    # in a formula that was there, nothing typed
    s.click(110, 135)
    s.settle(5)
    s.key("Right")
    s.key("s", ctrl=True)
    s.settle(0.6)
    shot = s.shot("inside")
    from PIL import Image
    foot = Image.open(shot).convert("L").crop((400, 740, 880, 815))
    check(sum(foot.histogram()[:90]) > 1500, "no notice after a nudge and Ctrl+S")
    path = p if os.path.isfile(p) else os.path.join(p, "document.json")
    exprs = [r.get("expr") for r in json.load(open(path))["regions"]]
    check("c:=17" in "".join(e or "" for e in exprs).replace(" ", ""), "saved while typing: %r" % exprs)


if __name__ == "__main__":
    drive.SCENARIOS.clear()
    drive.scenario(notice)
    drive.scenario(notice_editing)
    sys.exit(drive.main())
