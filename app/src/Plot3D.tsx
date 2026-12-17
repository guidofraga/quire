// 3D plots (SMath's 3D graph): surfaces z(x, y), parametric curves and surfaces, and data,
// sampled by the engine (crates/quire-eval/src/plot3d.rs) and drawn here on a canvas with an
// orthographic camera (geom3d.ts). Drag a selected plot to turn it, ⌥ + scroll to zoom; from
// the keyboard, Enter focuses the plot, the arrows turn it and + / − zoom. The view is saved
// with the plot.
import { createEffect, createMemo, createSignal, Index, onCleanup, Show } from "solid-js";
import { announce } from "./a11y";
import { t } from "./i18n";
import { openPlotPopover } from "./plotPopoverState";
import { focusCanvas } from "./Canvas";
import { Field, Select } from "./controls";
import { Text } from "./Inspector";
import { prettyValue } from "./math";
import { plotFontStack } from "./typography";
import { functionToPlot, guessRange, SERIES_COLORS, SMATH_COLORS } from "./Plot";
import {
  bounds,
  type Camera,
  cameraOf,
  faces,
  heat,
  normalize,
  project,
  stepFor,
  ticks3,
  type Vec3,
  zoomOf,
} from "./geom3d";
import {
  contentBottom,
  flash,
  heights,
  insertRegion,
  layout,
  LINE,
  setState,
  snap,
  state,
  updateRegion,
} from "./store";
import type { Plot3SeriesView, Plot3View, Region } from "./types";
import { engineText } from "./i18n/engine";

export const DEFAULT_SIZE_3D: [number, number] = [420, 340];

/**
 * Faces drawn at rest, and while the plot turns or zooms. A plot a few hundred pixels across
 * can't show more than tens of thousands of faces, and drawing them all on every frame of a
 * turn would freeze the app (issue #63): a larger surface is drawn with every few rows and
 * columns, the finer grid once it stops moving. The data itself is never thinned.
 */
export const RESTING_FACES = 80_000;
export const MOVING_FACES = 12_000;
/** Points of a curve drawn while the plot moves. */
const MOVING_POINTS = 20_000;

/** A surface's faces, scaled into the box and coloured by height, ready to project. */
interface Faces {
  /** Four corners of each face, x y z after x y z, in the cube −1…1. */
  corners: Float64Array;
  colours: string[];
}

/** The faces of every surface, sharing `max` between them. */
function prepareFaces(surfaces: Plot3SeriesView[], box: [Vec3, Vec3], max: number): Faces {
  const corners: number[] = [];
  const colours: string[] = [];
  const share = Math.max(1, Math.floor(max / Math.max(1, surfaces.length)));
  for (const s of surfaces) {
    const [lo, hi] = bounds([s]).map((b) => b[2]);
    for (const f of faces(s, stepFor(s, share))) {
      for (const p of f) corners.push(...normalize(p, box));
      colours.push(heat((f.reduce((acc, p) => acc + p[2], 0) / 4 - lo) / (hi - lo)));
    }
  }
  return { corners: Float64Array.from(corners), colours };
}

/** One series as saved in the document (docs/02-file-format.md §4.7). */
export interface Series3 {
  /** A height z(x, y) over `xrange` × `yrange`, or a matrix of heights. */
  surface?: string;
  /** x, y and z of `t` over `range`, of `u` and `v` over `urange` × `vrange`, or three vectors. */
  parametric?: [string, string, string];
  /** Quire 0.2.0's importer wrote the height here; it is read as `surface` (series3Of). */
  y?: string;
  xrange?: string;
  yrange?: string;
  range?: string;
  urange?: string;
  vrange?: string;
  label?: string;
}

type Kind3 = "surface" | "curve" | "parametric";

/** The series, with the height Quire 0.2.0's importer wrote as `y` read as `surface`. */
export function series3Of(r: Region): Series3[] {
  const list = Array.isArray(r.series) ? (r.series as Series3[]) : [];
  return list.map((s) =>
    s.surface === undefined && s.parametric === undefined && s.y !== undefined
      ? { ...s, surface: s.y, y: undefined }
      : s,
  );
}

const kindOf = (s: Series3): Kind3 => (!s.parametric ? "surface" : s.urange || s.vrange ? "parametric" : "curve");
const fmt = (v: number) => String(Number(v.toPrecision(4)));
const view3Of = (id: string) => state.views[id]?.plot?.three as Plot3View | undefined;

export function Plot3DBody(props: { r: Region; selected: boolean }) {
  const r = () => props.r;
  const size = () => r().size ?? DEFAULT_SIZE_3D;
  const view = () => view3Of(r().id);
  // a view being turned; saved to the region when the drag ends
  const [live, setLive] = createSignal<Camera | null>(null);
  const cam = () => live() ?? cameraOf(r().camera);
  let canvas!: HTMLCanvasElement;

  // the data's box and faces, worked out once per result rather than on every frame
  const prepared = createMemo(() => {
    const ok = (view()?.series ?? []).filter((s) => !s.error && s.xs.length);
    const box = bounds(ok);
    const surfaces = ok.filter((s) => s.shape === "surface");
    // a lighter grid while turning, worked out the first time the plot moves
    let light: Faces | undefined;
    return {
      ok,
      box,
      resting: prepareFaces(surfaces, box, RESTING_FACES),
      moving: () => (light ??= prepareFaces(surfaces, box, MOVING_FACES)),
    };
  });
  // ready before the first turn: worked out just after a new result arrives, not on the first drag
  createEffect(() => {
    const { moving } = prepared();
    const soon = setTimeout(moving, 50);
    onCleanup(() => clearTimeout(soon));
  });

  const labelFont = () => plotFontStack(state.doc);
  const draw = () => {
    const v = view();
    const [w, h] = size();
    const dpr = Math.min(3, window.devicePixelRatio || 1) * (state.printing ? 2 : 1);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    const g = canvas.getContext("2d");
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const { ok, box, resting, moving: movingSet } = prepared();
    const moving = live() !== null;
    const c = cam();
    const scale = (Math.min(w, h) / 3.4) * zoomOf(c);
    const screen = (p: Vec3): Vec3 => {
      const [sx, sy, d] = project(p, c);
      return [w / 2 + sx * scale, h / 2 + 8 - sy * scale, d];
    };
    const at = (p: Vec3) => screen(normalize(p, box));

    // the box: its 12 edges, faint
    const corners: Vec3[] = [];
    for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) corners.push([x, y, z]);
    g.strokeStyle = "#d9d8d4";
    g.lineWidth = 1;
    for (let i = 0; i < 8; i++)
      for (let j = i + 1; j < 8; j++) {
        if (corners[i].filter((q, k) => q !== corners[j][k]).length !== 1) continue;
        const [a, b] = [screen(corners[i]), screen(corners[j])];
        g.beginPath();
        g.moveTo(a[0], a[1]);
        g.lineTo(b[0], b[1]);
        g.stroke();
      }

    // surfaces: faces coloured by height over each surface's own heights, the farthest drawn first
    const set = moving ? movingSet() : resting;
    const n = set.colours.length;
    const xy = new Float64Array(n * 8);
    const depth = new Float64Array(n);
    for (let f = 0; f < n; f++) {
      let d = 0;
      for (let k = 0; k < 4; k++) {
        const o = f * 12 + k * 3;
        const [sx, sy, sd] = screen([set.corners[o], set.corners[o + 1], set.corners[o + 2]]);
        xy[f * 8 + k * 2] = sx;
        xy[f * 8 + k * 2 + 1] = sy;
        d += sd;
      }
      depth[f] = d;
    }
    const order = Uint32Array.from({ length: n }, (_, f) => f).sort((a, b) => depth[b] - depth[a]);
    g.lineWidth = 0.5;
    g.strokeStyle = "rgba(40, 40, 40, 0.28)";
    for (const f of order) {
      const o = f * 8;
      g.beginPath();
      g.moveTo(xy[o], xy[o + 1]);
      g.lineTo(xy[o + 2], xy[o + 3]);
      g.lineTo(xy[o + 4], xy[o + 5]);
      g.lineTo(xy[o + 6], xy[o + 7]);
      g.closePath();
      g.fillStyle = set.colours[f];
      g.fill();
      g.stroke();
    }
    canvas.dataset.faces = String(n);

    // curves and lines through points, on top
    const palette = r().palette === "smath" ? SMATH_COLORS : SERIES_COLORS;
    ok.forEach((s, n) => {
      if (s.shape !== "curve") return;
      g.strokeStyle = palette[n % palette.length];
      g.lineWidth = 2;
      g.beginPath();
      let pen = false;
      // a long curve keeps its shape with every few points while it moves
      const stride = moving ? Math.max(1, Math.ceil(s.xs.length / MOVING_POINTS)) : 1;
      s.xs.forEach((x, k) => {
        if (k % stride !== 0 && k !== s.xs.length - 1) return;
        const p = [x, s.ys[k], s.zs[k]];
        if (!p.every((q) => typeof q === "number" && Number.isFinite(q))) {
          pen = false;
          return;
        }
        const [sx, sy] = at(p as Vec3);
        if (pen) g.lineTo(sx, sy);
        else g.moveTo(sx, sy);
        pen = true;
      });
      g.stroke();
    });

    // numbers along the edges nearest the viewer: x and y along the bottom of the box,
    // z up its leftmost vertical edge; axis names with their units
    g.fillStyle = "#52514e";
    g.textAlign = "center";
    const names = ["x", "y", "z"];
    const units = v?.units ?? ["", "", ""];
    // the axes' own labels (`axes.z.label`), else the letter
    const given = r().axes && typeof r().axes === "object" ? (r().axes as Record<string, { label?: string }>) : {};
    // every label is kept whole inside the drawing, a small plot too. Tick numbers are placed
    // first, then each title beyond them (a title never sits on a number); a number that a title
    // would still touch is left out. The boxes are recorded for the tests.
    interface Lab {
      text: string;
      x: number;
      y: number;
      x0: number;
      x1: number;
      y0: number;
      y1: number;
    }
    const boxOf = (text: string, x: number, y: number): Lab => {
      const half = g.measureText(text).width / 2;
      const px = Math.min(Math.max(x, half + 2), w - half - 2);
      // the baseline keeps room for letters that hang below it
      const py = Math.min(Math.max(y, 11), h - 4);
      return { text, x: px, y: py, x0: px - half, x1: px + half, y0: py - 9, y1: py + 3 };
    };
    const touch = (p: Lab, q: Lab, gap = 3) =>
      p.x0 < q.x1 + gap && q.x0 < p.x1 + gap && p.y0 < q.y1 + gap && q.y0 < p.y1 + gap;
    const tickLabs: Lab[] = [];
    const titleLabs: Lab[] = [];
    const mids: { mx: number; my: number; dx: number; dy: number; text: string }[] = [];
    for (let a = 0; a < 3; a++) {
      const others = [0, 1, 2].filter((k) => k !== a);
      let best: { p0: Vec3; d: number } | null = null;
      for (const s0 of [-1, 1])
        for (const s1 of [-1, 1]) {
          const p0: Vec3 = [0, 0, 0];
          p0[others[0]] = s0;
          p0[others[1]] = s1;
          if (a !== 2 && p0[2] !== -1) continue;
          const d = a === 2 ? project(p0, c)[0] : project(p0, c)[2];
          if (!best || d < best.d) best = { p0, d };
        }
      if (!best) continue;
      const outward = (p: Vec3, by: [number, number]) => {
        const [sx, sy] = screen(p);
        const len = Math.hypot(sx - w / 2, sy - h / 2) || 1;
        return [sx + ((sx - w / 2) / len) * by[0], sy + ((sy - h / 2) / len) * by[1]];
      };
      const [lo, hi] = [box[0][a], box[1][a]];
      g.font = `10px ${labelFont()}`;
      for (const t of ticks3(lo, hi, 4)) {
        const p: Vec3 = [...best.p0];
        p[a] = ((t - lo) / (hi - lo)) * 2 - 1;
        const [tx, ty] = outward(p, [14, 12]);
        tickLabs.push(boxOf(fmt(t), tx, ty + 3));
      }
      const mid: Vec3 = [...best.p0];
      mid[a] = 0;
      const [sx, sy] = screen(mid);
      const len = Math.hypot(sx - w / 2, sy - h / 2) || 1;
      mids.push({
        mx: sx,
        my: sy,
        dx: (sx - w / 2) / len,
        dy: (sy - h / 2) / len,
        text: (given[names[a]]?.label || names[a]) + (units[a] ? ` (${prettyValue(units[a])})` : ""),
      });
    }
    g.font = `italic 11px ${labelFont()}`;
    for (const m of mids) {
      // out from the axis in steps until the title is clear of every number and earlier title
      let lab = boxOf(m.text, m.mx + m.dx * 30, m.my + m.dy * 26 + 4);
      for (let k = 1; k <= 14 && [...tickLabs, ...titleLabs].some((o) => touch(lab, o)); k++)
        lab = boxOf(m.text, m.mx + m.dx * (30 + k * 5), m.my + m.dy * (26 + k * 5) + 4);
      titleLabs.push(lab);
    }
    // a number is also left out when it would sit on one before it (the corner two axes share)
    const shownTicks: Lab[] = [];
    for (const t of tickLabs)
      if (!titleLabs.some((l) => touch(t, l)) && !shownTicks.some((o) => touch(t, o, 1))) shownTicks.push(t);
    g.font = `10px ${labelFont()}`;
    for (const t of shownTicks) g.fillText(t.text, t.x, t.y);
    g.font = `italic 11px ${labelFont()}`;
    for (const t of titleLabs) g.fillText(t.text, t.x, t.y);
    const rec = (kind: string, l: Lab) =>
      [kind, l.text, ...[l.x0, l.y0, l.x1, l.y1].map((n) => n.toFixed(1))].join("|");
    canvas.dataset.labels = [...shownTicks.map((l) => rec("tick", l)), ...titleLabs.map((l) => rec("title", l))].join(
      ";",
    );
  };

  // at most one drawing per screen frame, however fast the pointer moves; printing draws at once
  let frame = 0;
  createEffect(() => {
    prepared();
    cam();
    size();
    // labels in the document's face: drawn again once a face not yet loaded is in
    const font = labelFont();
    if (typeof document !== "undefined" && document.fonts && !document.fonts.check(`10px ${font}`))
      void document.fonts.load(`10px ${font}`).then(
        () => draw(),
        () => {},
      );
    if (state.printing) {
      cancelAnimationFrame(frame);
      frame = 0;
      draw();
    } else if (!frame)
      frame = requestAnimationFrame(() => {
        frame = 0;
        draw();
      });
  });
  onCleanup(() => cancelAnimationFrame(frame));

  // drag a selected plot to turn it (an unselected one is selected and moved as any region)
  let from: { x: number; y: number; c: Camera } | null = null;
  // whether the plot was already selected when the pointer went down: by mousedown, the page
  // has selected it either way
  let wasSelected = false;
  const onDown = (e: PointerEvent) => {
    wasSelected = props.selected;
    if (e.button !== 0 || !props.selected) return;
    e.stopPropagation();
    // a click on the selected plot also gives it the keyboard
    canvas.focus({ preventScroll: true });
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    from = { x: e.clientX, y: e.clientY, c: cam() };
  };
  const onMove = (e: PointerEvent) => {
    if (!from) return;
    // the surface follows the pointer as if grabbed: drag right and its front turns right,
    // drag down and its top tilts towards you
    const elevation = Math.max(-89, Math.min(89, from.c.elevation + (e.clientY - from.y) * 0.5));
    setLive({ ...from.c, azimuth: ((from.c.azimuth + (e.clientX - from.x) * 0.5 + 540) % 360) - 180, elevation });
  };
  // the live view goes into the document once, so a turn or a zoom is one step to undo
  const save = () => {
    const c = live();
    if (c)
      updateRegion(r().id, {
        camera: { azimuth: Math.round(c.azimuth), elevation: Math.round(c.elevation), distance: c.distance },
      });
    setLive(null);
  };
  const onUp = () => {
    from = null;
    save();
  };
  // ⌥ + scroll zooms live; the zoom is saved once the scrolling stops
  let zooming: ReturnType<typeof setTimeout> | undefined;
  const onWheel = (e: WheelEvent) => {
    if (!e.altKey) return;
    e.preventDefault();
    const c = cam();
    const distance = Math.max(0.75, Math.min(10, Number((c.distance * (e.deltaY > 0 ? 1.1 : 0.9)).toFixed(3))));
    setLive({ ...c, distance });
    // a drag rebuilds the view from where it started, so it keeps the zoom too
    if (from) from.c = { ...from.c, distance };
    clearTimeout(zooming);
    zooming = setTimeout(() => {
      zooming = undefined;
      if (!from) save();
    }, 300);
  };
  onCleanup(() => {
    from = null;
    clearTimeout(zooming);
    // a turn or zoom still in progress is kept, not lost with the plot (unless the plot itself is
    // gone: deleted, or another document opened in its place)
    if (live() && layout().byId.has(props.r.id)) save();
  });

  // the keyboard, once the plot has focus (Enter on the selected plot, or a click on it): each
  // key is one change of view, saved at once, so one undo takes it back
  const turnTo = (c: Camera) => {
    const camera = { azimuth: Math.round(c.azimuth), elevation: Math.round(c.elevation), distance: c.distance };
    updateRegion(r().id, { camera });
    return camera;
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const c = cam();
    const by = e.shiftKey ? 45 : 15;
    // the same way a drag goes: → turns the front right, ↓ tilts the top towards you
    const turn: Record<string, [number, number]> = {
      ArrowLeft: [-by, 0],
      ArrowRight: [by, 0],
      ArrowUp: [0, -by],
      ArrowDown: [0, by],
    };
    if (turn[e.key]) {
      const [da, de] = turn[e.key];
      const v = turnTo({
        ...c,
        azimuth: ((c.azimuth + da + 540) % 360) - 180,
        elevation: Math.max(-89, Math.min(89, c.elevation + de)),
      });
      announce(t("plot3d.turned", { azimuth: v.azimuth, elevation: v.elevation }));
    } else if (e.key === "+" || e.key === "=" || e.key === "-") {
      const factor = e.key === "-" ? 1.25 : 0.8;
      const v = turnTo({ ...c, distance: Math.max(0.75, Math.min(10, Number((c.distance * factor).toFixed(3)))) });
      announce(t("plot3d.zoom", { percent: Math.round(zoomOf(v) * 100) }));
    } else if (e.key === "0") {
      updateRegion(r().id, { camera: undefined });
      announce(t("plot3d.standardView"));
    } else if (e.key === "Enter") editPlot3d(r().id);
    else if (e.key === "Escape") focusCanvas();
    else {
      // Tab and the rest: back to the page, which takes the key from there
      if (e.key === "Tab") focusCanvas();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
  };

  const what = () =>
    series3Of(r())
      .map((s) => s.label || s.surface || s.parametric?.join(", "))
      .filter(Boolean)
      .join("; ");
  return (
    <div class="plot plot3d" style={{ width: `${size()[0]}px`, height: `${size()[1]}px` }}>
      <canvas
        ref={canvas}
        role="img"
        aria-label={t("plot3d.aria", { what: what() || t("plot3d.nothingYet") })}
        tabIndex={-1}
        onKeyDown={onKey}
        onFocus={() => announce(t("plot3d.keys"))}
        style={{ width: `${size()[0]}px`, height: `${size()[1]}px`, cursor: props.selected ? "grab" : undefined }}
        onPointerDown={onDown}
        // a click on a plot that isn't selected yet only selects it, and the page keeps the
        // keyboard, as for any region; the plot takes it once selected (a click on it, or Enter)
        onMouseDown={(e) => {
          if (wasSelected) return;
          e.preventDefault();
          focusCanvas();
        }}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onWheel={onWheel}
      />
      <Show when={props.selected && !state.printing && r().camera !== undefined}>
        <button
          class="plot3d-reset"
          title={t("plot3d.backToStandard")}
          aria-label={t("plot3d.backToStandard")}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => updateRegion(r().id, { camera: undefined })}
        >
          ⟲
        </button>
      </Show>
    </div>
  );
}

/** Enter on a selected 3D plot: the keyboard turns and zooms it until Esc. */
export function focusPlot3d(id: string) {
  document
    .querySelector<HTMLCanvasElement>(`[data-region="${CSS.escape(id)}"] .plot3d canvas`)
    ?.focus({ preventScroll: true });
}

/**
 * Insert ▸ 3D Plot, under the selection or at the insertion point: the surface of the selected
 * function of two variables (or the nearest one above), else one to start from.
 */
export function insertPlot3d() {
  const selected = state.selection.length === 1 ? layout().byId.get(state.selection[0]) : undefined;
  const at: [number, number] = selected
    ? [selected.x, snap(selected.y + (heights[selected.region.id] ?? 20) + LINE)]
    : (state.caret ?? [36, snap(contentBottom() + LINE)]);
  const id = insertRegion({
    kind: "plot3d",
    at,
    size: [...DEFAULT_SIZE_3D],
    series: [surfaceToStart()],
  });
  openPlotPopover(id);
  return id;
}

/** A function `f(x, y) :=` to plot as `f(x, y)` over ranges for its parameters, or sin(x)·cos(y). */
function surfaceToStart(): Series3 {
  const fn = functionToPlot();
  if (!fn || fn.params.length !== 2) return { surface: "sin(x)*cos(y)", xrange: "-π..π", yrange: "-π..π" };
  // the surface's own variables are x and y, whatever the function calls its parameters
  return {
    surface: `${fn.name}(x, y)`,
    xrange: guessRange(fn.expr, fn.params[0]),
    yrange: guessRange(fn.expr, fn.params[1]),
  };
}

/** Double-click or Enter on a 3D plot: its series in a popover, ready to type in. */
export function editPlot3d(id: string) {
  setState({ selection: [id], caret: null });
  openPlotPopover(id);
}

/** Right-click ▸ Copy as Image: the plot as drawn, as a PNG. */
export async function copyPlot3dImage(id: string) {
  const canvas = document.querySelector<HTMLCanvasElement>(`[data-region="${CSS.escape(id)}"] .plot3d canvas`);
  if (!canvas) return;
  // drawn inside the clipboard item, so the write starts while the click still counts
  const png = new Promise<Blob>((ok, fail) => {
    const out = document.createElement("canvas");
    [out.width, out.height] = [canvas.width, canvas.height];
    const g = out.getContext("2d");
    if (!g) return fail(new Error("no image"));
    g.fillStyle = "#fff";
    g.fillRect(0, 0, out.width, out.height);
    g.drawImage(canvas, 0, 0);
    out.toBlob((b) => (b ? ok(b) : fail(new Error("no image"))), "image/png");
  });
  try {
    await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
    flash(t("plot3d.copied"));
  } catch (e) {
    flash(t("plot3d.copyFailed", { error: String(e instanceof Error ? e.message : e) }));
  }
}

/** Inspector ▸ 3D Plot: each series, then the axis units. */
export function Plot3DFields(props: { r: Region; compact?: boolean }) {
  const list = () => series3Of(props.r);
  const write = (next: Series3[]) =>
    updateRegion(props.r.id, (d) => {
      d.series = next.map((s) => {
        const o = { ...s } as Record<string, unknown>;
        for (const k of Object.keys(o)) if (o[k] === undefined || o[k] === "") delete o[k];
        return o;
      });
    });
  const set = (i: number, patch: Partial<Series3>) => write(list().map((s, k) => (k === i ? { ...s, ...patch } : s)));
  const setPart = (i: number, axis: number, v: string) => {
    const p: [string, string, string] = [...(list()[i]?.parametric ?? ["", "", ""])];
    p[axis] = v;
    set(i, { parametric: p });
  };
  const setKind = (i: number, kind: Kind3) => {
    const s = list()[i] ?? {};
    const keep = { label: s.label };
    if (kind === "surface") set(i, { ...blank, ...keep, surface: "sin(x)*cos(y)", xrange: "-π..π", yrange: "-π..π" });
    else if (kind === "curve") set(i, { ...blank, ...keep, parametric: ["cos(t)", "sin(t)", "t"], range: "0..4*π" });
    else
      set(i, {
        ...blank,
        ...keep,
        parametric: ["cos(u)*cos(v)", "sin(u)*cos(v)", "sin(v)"],
        urange: "0..2*π",
        vrange: "-π/2..π/2",
      });
  };
  const axes = () =>
    (props.r.axes && typeof props.r.axes === "object" ? props.r.axes : {}) as Record<
      string,
      { unit?: string } | undefined
    >;
  const setUnit = (a: string, unit: string) =>
    updateRegion(props.r.id, (d) => {
      const all = { ...(d.axes && typeof d.axes === "object" ? d.axes : {}) } as Record<string, unknown>;
      const one = { ...(all[a] as object | undefined), unit: unit || undefined } as Record<string, unknown>;
      if (!unit) delete one.unit;
      if (Object.keys(one).length) all[a] = one;
      else delete all[a];
      if (Object.keys(all).length) d.axes = all;
      else delete d.axes;
    });
  const view = () => view3Of(props.r.id);
  return (
    <>
      <Index each={list()}>
        {(s, i) => (
          <div class="insp-sub plot-series">
            <div class="insp-subtitle">
              {t("plot3d.series", { n: i + 1 })}
              <button
                class="insp-mini"
                title={t("plot3d.removeSeries")}
                aria-label={t("plot3d.removeSeries")}
                onClick={() => write(list().filter((_, k) => k !== i))}
              >
                ✕
              </button>
            </div>
            <Field label={t("plot3d.kind")}>
              <Select<Kind3>
                value={kindOf(s())}
                options={[
                  ["surface", t("plot3d.kindSurface")],
                  ["curve", t("plot3d.kindCurve")],
                  ["parametric", t("plot3d.kindParametric")],
                ]}
                onChange={(k) => setKind(i, k)}
              />
            </Field>
            <Show
              when={kindOf(s()) === "surface"}
              fallback={
                <>
                  <Index each={["x", "y", "z"]}>
                    {(name, a) => (
                      <Field
                        label={`${name()}(${kindOf(s()) === "curve" ? "t" : "u, v"})`}
                        hint={t("plot3d.pointsHint")}
                      >
                        <Text value={s().parametric?.[a]} mono onCommit={(v) => setPart(i, a, v)} />
                      </Field>
                    )}
                  </Index>
                  <Show
                    when={kindOf(s()) === "curve"}
                    fallback={
                      <div class="insp-row">
                        <Field label={t("plot3d.uRange")}>
                          <Text value={s().urange} mono placeholder="0..2*π" onCommit={(v) => set(i, { urange: v })} />
                        </Field>
                        <Field label={t("plot3d.vRange")}>
                          <Text value={s().vrange} mono placeholder="0..π" onCommit={(v) => set(i, { vrange: v })} />
                        </Field>
                      </div>
                    }
                  >
                    <Field label={t("plot3d.tRange")} hint={t("plot3d.tRangeHint")}>
                      <Text
                        value={s().range}
                        mono
                        placeholder={t("plot3d.data")}
                        onCommit={(v) => set(i, { range: v })}
                      />
                    </Field>
                  </Show>
                </>
              }
            >
              <Field label="z(x, y)" hint={t("plot3d.surfaceHint")}>
                <Text value={s().surface} mono placeholder="x^2 - y^2" onCommit={(v) => set(i, { surface: v })} />
              </Field>
              <div class="insp-row">
                <Field label={t("plot3d.xRange")} hint={t("plot3d.xRangeHint")}>
                  <Text
                    value={s().xrange}
                    mono
                    placeholder={t("plot3d.matrix")}
                    onCommit={(v) => set(i, { xrange: v })}
                  />
                </Field>
                <Field label={t("plot3d.yRange")}>
                  <Text
                    value={s().yrange}
                    mono
                    placeholder={t("plot3d.matrix")}
                    onCommit={(v) => set(i, { yrange: v })}
                  />
                </Field>
              </div>
            </Show>
            <Show when={!props.compact}>
              <Field label={t("plot3d.label")}>
                <Text
                  value={s().label}
                  placeholder={t("plot3d.seriesPlaceholder")}
                  onCommit={(v) => set(i, { label: v })}
                />
              </Field>
            </Show>
            <Show when={view()?.series[i]?.error}>
              <div class="err">{engineText(view()!.series[i].error)}</div>
            </Show>
          </div>
        )}
      </Index>
      <button class="btn insp-add" onClick={() => write([...list(), { surface: "" }])}>
        {t("plot3d.addSeries")}
      </button>
      <Show when={!props.compact}>
        <div class="insp-row">
          <Index each={["x", "y", "z"]}>
            {(a, k) => (
              <Field label={t("plot3d.axisUnit", { axis: a() })}>
                <Text
                  value={axes()[a()]?.unit}
                  mono
                  placeholder={view()?.units[k] || t("plot3d.auto")}
                  onCommit={(v) => setUnit(a(), v)}
                />
              </Field>
            )}
          </Index>
        </div>
      </Show>
    </>
  );
}

const blank: Series3 = {
  surface: undefined,
  parametric: undefined,
  y: undefined,
  xrange: undefined,
  yrange: undefined,
  range: undefined,
  urange: undefined,
  vrange: undefined,
};
