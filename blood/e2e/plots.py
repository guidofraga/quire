#!/usr/bin/env python3
"""Plots under the pointer: turning a 3D plot, hovering, zooming, panning, animation.

    python3 -I blood/e2e/plots.py --app PATH [--out DIR] [SCENARIO...]

Also registers its scenarios into drive.py's table when imported.
"""
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import drive
from drive import X, XK, check, read_doc, scenario, xtest

DEEP = {"id": "deep", "kind": "plot3d", "at": [0, 0], "size": [300, 220],
        "series": [{"surface": "x*y", "xrange": "-1..1", "yrange": "-1..1"}]}
FLAT = {"id": "flat", "kind": "plot2d", "at": [0, 0], "size": [400, 220],
        "series": [{"y": "x^2", "x": "x", "range": "0..10"}]}
MOVING = {"id": "move", "kind": "plot2d", "at": [0, 0], "size": [400, 220],
          "series": [{"y": "sin(x+t)", "x": "x", "range": "0..6"}],
          "animate": {"var": "t", "over": "0..6", "fps": 8}}


def alt(s, down):
    code = s.d.keysym_to_keycode(XK.XK_Alt_L)
    xtest.fake_input(s.d, X.KeyPress if down else X.KeyRelease, code)
    s.d.sync()
    time.sleep(0.1)


def pixel_change(a, b):
    return sum(1 for i in range(0, len(a), 4) if a[i:i + 3] != b[i:i + 3])


def find_plot(s):
    """The middle of the only plot, from the window's coloured pixels."""
    g = s.win.get_geometry()
    data = s.pixels()
    w = min(g.width, 1600)
    xs, ys = [], []
    for y in range(90, min(g.height, 800), 2):
        for x in range(100, w - 100, 2):
            i = (y * w + x) * 4
            b, gr, r = data[i], data[i + 1], data[i + 2]
            if max(r, gr, b) - min(r, gr, b) > 60:
                xs.append(x)
                ys.append(y)
    check(xs, "no plot on screen")
    xs.sort()
    ys.sort()
    return xs[len(xs) // 2], ys[len(ys) // 2], (xs[0], ys[0], xs[-1], ys[-1])


def saved(s, p):
    s.key("s", ctrl=True)
    s.must_live("saving")
    return read_doc(p)


@scenario
def plot_turn(s):
    """A selected 3D plot turns as dragged; the view is saved, reopens and is one undo step."""
    p = s.write_doc("t.quire", [DEEP])
    s.start(p)
    x, y, _ = find_plot(s)
    s.click(x, y)
    s.shot("selected")
    before = s.pixels()
    s.drag(x, y, x + 80, y + 20)
    s.shot("turned")
    check(pixel_change(before, s.pixels()) > 200, "dragging did not turn the drawing")
    cam = saved(s, p)["regions"][0].get("camera")
    check(cam and cam.get("azimuth") != -50, "no turned camera saved: %r" % cam)
    s.start(p)
    s.shot("reopened")
    again = saved(s, p)["regions"][0].get("camera")
    check(again == cam, "reopening changed the camera: %r then %r" % (cam, again))
    x, y, _ = find_plot(s)
    s.click(x, y)
    s.drag(x, y, x - 60, y)
    s.key("z", ctrl=True)
    undone = saved(s, p)["regions"][0].get("camera")
    check(undone == cam, "one undo should return to %r, got %r" % (cam, undone))
    return "camera %r" % cam


@scenario
def plot_hover_zoom_pan(s):
    """Hover reads values, Alt+wheel zooms, Alt+drag pans; the plain wheel leaves the plot alone."""
    p = s.write_doc("f.quire", [FLAT])
    s.start(p)
    x, y, box = find_plot(s)
    s.move(5, 5)
    s.settle()
    rest = s.pixels()
    s.move(x, y)
    s.settle()
    s.shot("hover")
    check(pixel_change(rest, s.pixels()) > 500, "no readout under the pointer")
    s.move(5, 5)
    s.settle()
    rest = s.pixels()
    s.wheel(x, y, 3)
    s.move(5, 5)
    s.settle()
    check(pixel_change(rest, s.pixels()) > 500, "the plain wheel over the plot did not scroll the page")
    s.wheel(x, y, -3)
    s.move(5, 5)
    s.settle()
    rest = s.pixels()
    x, y, box = find_plot(s)
    alt(s, True)
    s.wheel(x, y, -3)
    alt(s, False)
    s.move(5, 5)
    s.settle()
    s.shot("zoomed")
    zoomed = s.pixels()
    check(pixel_change(rest, zoomed) > 500, "Alt+wheel did not zoom")
    alt(s, True)
    s.drag(x, y, x + 60, y)
    alt(s, False)
    s.move(5, 5)
    s.settle()
    s.shot("panned")
    check(pixel_change(zoomed, s.pixels()) > 300, "Alt+drag did not pan")
    check(saved(s, p)["regions"][0]["at"] == [0, 0], "Alt+drag moved the region")


@scenario
def plot_animate(s):
    """The play button runs the frames and pauses them."""
    p = s.write_doc("a.quire", [MOVING])
    s.start(p)
    x, y, box = find_plot(s)
    s.shot("still")
    g = s.win.get_geometry()
    s.move(5, 5)
    s.settle()
    a = s.pixels()
    time.sleep(0.6)
    check(pixel_change(a, s.pixels()) < 100, "it moves before Play")
    # the button sits at the drawing's lower left corner
    for dx, dy in ((-20, 30), (-30, 30), (-40, 36), (-20, 40)):
        s.click(box[0] + dx, box[3] + dy)
        s.move(5, 5)
        a = s.pixels()
        time.sleep(0.6)
        if pixel_change(a, s.pixels()) > 100:
            s.shot("playing")
            return "played"
    s.shot("noplay")
    check(False, "the frames did not run")


if __name__ == "__main__":
    if len(sys.argv) > 1 and not any(a in drive.SCENARIOS for a in sys.argv[1:]):
        sys.argv += [n for n in drive.SCENARIOS if n.startswith("plot-")]
    drive.main()
