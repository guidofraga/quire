import { headerRoom } from "./HeaderFooterBand";
import { goToRelated } from "./related";
import { openChoice, nameChoice } from "./Choice";
import { focusControl } from "./Control";
import { t } from "./i18n";
import { createEffect, createMemo, createSignal, For, Index, on, onCleanup, onMount, Show, untrack } from "solid-js";
import { focusedTextField } from "./fieldKeys";
import { openRegionMenu, openRegionMenuAt } from "./menu";
import { allKeys } from "./hotkeys";
import { PAGE_BREAK_KEYS } from "./shortcuts";
import { SHEET_GAP } from "./pages";
import { forwardTyping } from "./MathEditor";
import { activeView } from "./richtext";
import { forwardTypingToTable } from "./TableEditor";
import { RegionBox, resizable, resizeBy } from "./Region";
import { announce } from "./a11y";
import { isMac } from "./api";
import { lowest, nearestRegion, stepRegion } from "./nav";
import { editPlot } from "./Plot";
import { focusPlot3d } from "./Plot3D";
import { Sheet } from "./Sheet";
import { welcomeOpen } from "./Welcome";
import { BlankHint } from "./BlankHint";
import { RenameHint } from "./RenameHint";
import { type Fitted, refit } from "./pageFit";
import { phone } from "./phone";
import { openValueSheet } from "./ValueSheet";
import { prefs } from "./settings";
import { bodySize, docFontStack, mathFontStack, typeset } from "./typography";
import {
  checkpoint,
  commitEditing,
  contentBottom,
  deleteRegions,
  flash,
  GRID,
  insertAtCaret,
  insertPageBreak,
  LINE,
  pagedLayout,
  shiftBelow,
  atPageTop,
  pullToPreviousPage,
  removeBlankPage,
  keptPages,
  returnToLeftBox,
  type Placed,
  layout,
  moveTo,
  nudge,
  originsOf,
  regroup,
  heights,
  setRevealHandler,
  widths,
  setState,
  touch,
  placeAt,
  snap,
  underRegion,
  caretAt,
  loadCount,
  startEditing,
  state,
  toggleArea,
} from "./store";

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 4;

let viewportEl: HTMLDivElement | undefined;

export function zoomAt(clientX: number, clientY: number, factor: number) {
  if (!viewportEl) return;
  const rect = viewportEl.getBoundingClientRect();
  const { x, y, zoom } = state.view;
  const z = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom * factor));
  const lx = clientX - rect.left;
  const ly = clientY - rect.top;
  setState("view", { zoom: z, x: lx - ((lx - x) * z) / zoom, y: ly - ((ly - y) * z) / zoom });
}

export function zoomCenter(factor: number | "reset") {
  if (!viewportEl) return;
  const rect = viewportEl.getBoundingClientRect();
  const f = factor === "reset" ? 1 / state.view.zoom : factor;
  zoomAt(rect.left + rect.width / 2, rect.top + rect.height / 3, f);
}

/** Room around the pages in page view: less on a phone, where the screen is all page. */
const pagePad = () => (phone() ? 8 : 32);

const [viewportSize, setViewportSize] = createSignal({ w: 0, h: 0 });

/** Height of the + New page button under the last page. */
const NEW_PAGE_H = 44;

/** The page view's pages, stacked (and the + New page button): width and height in scene px. */
function pagesExtent() {
  const l = layout();
  const button = state.printing ? 0 : SHEET_GAP + NEW_PAGE_H;
  return { w: l.geom.paperW, h: l.pages * (l.geom.paperH + SHEET_GAP) - SHEET_GAP + button };
}

/**
 * Page view: the pages centred while they fit across the window, and never scrolled off;
 * the free canvas goes on in every direction.
 */
function clampView(v: { x: number; y: number; zoom: number }) {
  const { w, h } = viewportSize();
  if (!layout().pageView || !w) return v;
  const e = pagesExtent();
  const sw = e.w * v.zoom;
  const sh = e.h * v.zoom;
  const top = Math.max(pagePad(), headerRoom());
  const within = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
  return {
    ...v,
    x: sw + 2 * pagePad() <= w ? (w - sw) / 2 : within(v.x, w - sw - pagePad(), pagePad()),
    y: sh + 2 * pagePad() <= h ? top : within(v.y, h - sh - pagePad(), top),
  };
}

/** View ▸ Zoom to Width / Zoom to Page: the page (or the canvas's printable column) fills the window. */
/** The zoom at which the page (or the canvas's printable column) fills the window's width. */
function fitWidthZoom(): number {
  const l = layout();
  const width = l.pageView ? l.geom.paperW : l.geom.contentW + 96;
  return (viewportSize().w - 2 * pagePad()) / width;
}

export function zoomToFit(kind: "width" | "page") {
  const { w, h } = viewportSize();
  if (!w) return;
  const l = layout();
  const { zoom, y } = state.view;
  let z = fitWidthZoom();
  if (kind === "page" && l.pageView) z = Math.min(z, (h - 2 * pagePad()) / l.geom.paperH);
  z = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));
  // keep the same part of the document at the top of the window
  let top = -y / zoom;
  if (kind === "page" && l.pageView) {
    const stride = l.geom.paperH + SHEET_GAP;
    top = Math.round(Math.max(0, top + h / 3 / zoom) / stride - 0.5) * stride;
  }
  setState("view", {
    zoom: z,
    x: l.pageView ? 0 : 48 * z,
    y: (kind === "page" && l.pageView ? pagePad() : 0) - top * z,
  });
}

/** A window point in document coordinates (for drops). */
export function clientToDoc(cx: number, cy: number): [number, number] {
  if (!viewportEl) return [0, 0];
  const rect = viewportEl.getBoundingClientRect();
  const sx = (cx - rect.left - state.view.x) / state.view.zoom;
  const sy = (cy - rect.top - state.view.y) / state.view.zoom;
  return placeAt(sx, sy);
}

/** The document point at the top left of what is in view, or null before the page is shown. */
export function viewportTopLeft(): [number, number] | null {
  if (!viewportEl) return null;
  const rect = viewportEl.getBoundingClientRect();
  return clientToDoc(rect.left, rect.top);
}

/** Scroll so a region is in view and select it. */
export function reveal(id: string) {
  // open any collapsed areas around it first (undoable, like a manual expand)
  let parent = layout().byId.get(id)?.parent ?? null;
  while (parent) {
    if (parent.collapsed) toggleArea(parent.id);
    parent = layout().byId.get(parent.id)?.parent ?? null;
  }
  const p = layout().byId.get(id);
  if (!p || !viewportEl) return;
  const rect = viewportEl.getBoundingClientRect();
  const [sx, sy] = layout().toScene(p.x, p.y);
  if (phone()) {
    // a whole page fits a phone's width too small to read: zoom in on the line, as wide as it
    // fits on the screen up to its full size, with its left edge at the screen's
    const el = viewportEl.querySelector<HTMLElement>(`.region[data-region="${CSS.escape(id)}"]`);
    const w = el?.offsetWidth ?? 0;
    const z = Math.max(state.view.zoom, Math.min(1, (rect.width - 16) / Math.max(w, 1)));
    setState("view", { zoom: z, x: 8 - sx * z, y: rect.height / 3 - sy * z });
  } else {
    const z = state.view.zoom;
    setState("view", { x: rect.width / 3 - sx * z, y: rect.height / 3 - sy * z });
  }
  setState({ selection: [id], caret: null });
}

setRevealHandler(reveal);

let sinkEl: HTMLTextAreaElement | undefined;

/**
 * Give the page the keyboard (F6, Esc from a toolbar): typing then starts a region. With
 * nothing selected and no insertion point, the insertion point goes to the top left of
 * what is in view.
 */
export function focusCanvas() {
  if (!sinkEl || !viewportEl) return;
  // back into the region being edited, where it was left
  const editor =
    state.editing &&
    viewportEl.querySelector<HTMLElement>(
      ".region.editing :is(input, textarea.mip-sink, [contenteditable=true], .sheet-wrap)",
    );
  if (editor) return editor.focus({ preventScroll: true });
  if (!state.caret && !state.selection.length && !state.editing) {
    const rect = viewportEl.getBoundingClientRect();
    setState({ caret: clientToDoc(rect.left + 48, rect.top + 48) });
  }
  sinkEl.focus({ preventScroll: true });
}

/** Select a region, scrolling only if it is out of view (keyboard moves). */
export function selectInView(id: string) {
  const p = layout().byId.get(id);
  if (!p || !viewportEl) return;
  const rect = viewportEl.getBoundingClientRect();
  const z = state.view.zoom;
  const [sx, sy] = layout().toScene(p.x, p.y);
  const left = sx * z + state.view.x;
  const top = sy * z + state.view.y;
  const w = (widths[id] ?? 0) * z;
  const h = (heights[id] ?? 0) * z;
  if (p.hidden || left < 0 || top < 0 || left + w > rect.width || top + h > rect.height) return reveal(id);
  setState({ selection: [id], caret: null });
}

/**
 * The scene is zoomed with CSS `zoom`, which lays it out at size, rather than a scale
 * transform: WebKit draws a scaled scene as a bitmap while a text field inside it has the
 * caret, so editing went blurry, and switching between the two on every edit flickered.
 * Engines that report zoomed boxes differently from transforms keep the transform (checked
 * once). The scene is also kept on a layer of its own: WebKit spaces text slightly
 * differently inside one, and a text field with the caret otherwise moved it on and off
 * a layer, so text that wasn't even being edited shifted on every edit.
 *
 * Zoomed out, the scene is scaled with the transform instead (#116): laid out at a small
 * size, text isn't a scaled-down copy of itself (the system font's tracking follows its size,
 * and line boxes round to whole screen pixels), so lines got longer, wrapped differently and
 * overlapped, and the regions' measured heights changed the layout. A scaled-down bitmap
 * stays sharp, so the blurring that `zoom` avoids zoomed in doesn't arise.
 */
const zoomKeepsCoordinates = (() => {
  const outer = document.createElement("div");
  outer.style.cssText = "position:absolute;visibility:hidden;zoom:2";
  const inner = document.createElement("div");
  inner.style.width = "10px";
  outer.append(inner);
  document.body.append(outer);
  const w = inner.getBoundingClientRect().width;
  outer.remove();
  return Math.abs(w - 20) < 0.5;
})();

function sceneStyle(): Record<string, string> {
  const { zoom } = state.view;
  if (state.printing) return { transform: `translate(${state.view.x}px, ${state.view.y}px) scale(${zoom})` };
  // on a whole pixel of the screen: a page centred between two was blurred (Region.tsx `wholePixel`)
  const dpr = window.devicePixelRatio || 1;
  const x = Math.round(state.view.x * dpr) / dpr;
  const y = Math.round(state.view.y * dpr) / dpr;
  if (zoomKeepsCoordinates && zoom >= 1)
    return { transform: `translate(${x / zoom}px, ${y / zoom}px)`, zoom: String(zoom), "will-change": "transform" };
  return { transform: `translate(${x}px, ${y}px) scale(${zoom})`, "will-change": "transform" };
}

/** Smart guides shown while dragging: a vertical and/or horizontal line, in scene px. */
const [guides, setGuides] = createSignal<{ v?: [number, number, number]; h?: [number, number, number] }>({});

const SNAP_PX = 6;

/**
 * Snap the dragged group to edges and centres of the other regions.
 * Returns the adjusted delta per axis, or null when nothing is close enough.
 */
function smartSnap(ids: Set<string>, origins: Map<string, [number, number]>, dx: number, dy: number) {
  const l = layout();
  const box = (id: string, x: number, y: number) => ({ x, y, w: widths[id] ?? 40, h: heights[id] ?? 20 });
  const moving = [...origins.keys()].map((id) => {
    const p = l.byId.get(id)!;
    return box(id, p.x + dx, p.y + dy);
  });
  if (!moving.length) return { dx: null, dy: null };
  const g = {
    x0: Math.min(...moving.map((b) => b.x)),
    x1: Math.max(...moving.map((b) => b.x + b.w)),
    y0: Math.min(...moving.map((b) => b.y)),
    y1: Math.max(...moving.map((b) => b.y + b.h)),
  };
  const others = l.list
    .filter(
      (p) => !p.hidden && !ids.has(p.region.id) && p.region.kind !== "area" && !(p.parent && ids.has(p.parent.id)),
    )
    .map((p) => box(p.region.id, p.x, p.y));
  const tol = SNAP_PX / state.view.zoom;
  let bestX: { d: number; at: number; other: (typeof others)[number] } | null = null;
  let bestY: { d: number; at: number; other: (typeof others)[number] } | null = null;
  const mineX = [g.x0, (g.x0 + g.x1) / 2, g.x1];
  const mineY = [g.y0, (g.y0 + g.y1) / 2, g.y1];
  for (const o of others) {
    for (const t of [o.x, o.x + o.w / 2, o.x + o.w])
      for (const m of mineX)
        if (Math.abs(t - m) < tol && (!bestX || Math.abs(t - m) < Math.abs(bestX.d)))
          bestX = { d: t - m, at: t, other: o };
    for (const t of [o.y, o.y + o.h / 2, o.y + o.h])
      for (const m of mineY)
        if (Math.abs(t - m) < tol && (!bestY || Math.abs(t - m) < Math.abs(bestY.d)))
          bestY = { d: t - m, at: t, other: o };
  }
  const lines: { v?: [number, number, number]; h?: [number, number, number] } = {};
  if (bestX) {
    const [sx, sy0] = l.toScene(bestX.at, Math.min(g.y0, bestX.other.y));
    const [, sy1] = l.toScene(bestX.at, Math.max(g.y1, bestX.other.y + bestX.other.h));
    lines.v = [sx, sy0 - 8, sy1 + 8];
  }
  if (bestY) {
    const [sx0, sy] = l.toScene(Math.min(g.x0, bestY.other.x), bestY.at);
    const [sx1] = l.toScene(Math.max(g.x1, bestY.other.x + bestY.other.w), bestY.at);
    lines.h = [sy, sx0 - 8, sx1 + 8];
  }
  setGuides(lines);
  return { dx: bestX ? dx + bestX.d : null, dy: bestY ? dy + bestY.d : null };
}

export function Canvas() {
  const [marquee, setMarquee] = createSignal<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [panning, setPanning] = createSignal(false);
  let spaceDown = false;
  let sink!: HTMLTextAreaElement;

  // A hidden field at the insertion point receives typing, so dead keys (á, ã, ç),
  // IME composition, dictation and paste all start a region — not just plain keydowns.
  // The welcome screen keeps focus while it is open and hands it back when it closes,
  // so typing starts at the insertion point right after "Blank document".
  // A text field outside the page keeps the keyboard, though: a note that finishes opening
  // while its name is being typed in the sidebar must not end the rename.
  createEffect(() => {
    if (!state.caret || state.editing || state.hfEditing || welcomeOpen()) return;
    const field = untrack(focusedTextField);
    if (field && !viewportEl?.contains(field)) return;
    sink.focus({ preventScroll: true });
  });

  function onSinkInput(e: InputEvent) {
    if (e.isComposing) return;
    takeSink();
  }

  function takeSink() {
    const text = sink.value;
    sink.value = "";
    if (!text) return;
    if (state.editing) {
      handOver({ text });
      return;
    }
    if (!state.caret) return;
    if (text.startsWith('"')) insertAtCaret("text", text.slice(1));
    else insertAtCaret("math", text);
  }

  // Keys that reach the hidden field while a new region is being edited came too early for
  // the region's editor to take focus. They wait here, in order, and go to the editor once it
  // is on the page.
  type Held = { text: string } | { key: KeyboardEventInit };
  let held: Held[] = [];
  let handing = false;

  /** The editor of the region being edited, once it is on the page. */
  function editorElement() {
    if (!state.editing) return null;
    return (
      viewportEl?.querySelector<HTMLElement>(
        ".region.editing :is(input, textarea.mip-sink, [contenteditable=true], .sheet-wrap)",
      ) ?? null
    );
  }

  function sendText(text: string) {
    if (forwardTyping(text) || forwardTypingToTable(text)) return true;
    const view = activeView();
    if (!view) return false;
    view.focus();
    document.execCommand("insertText", false, text);
    return true;
  }

  function handOver(op: Held) {
    held.push(op);
    void drain();
  }

  async function drain() {
    if (handing) return;
    handing = true;
    // an editor that is not there yet shows up within a few frames
    for (let waited = 0; held.length && state.editing && waited < 120;) {
      const editor = editorElement();
      const op = held[0];
      if (!editor || ("text" in op && !sendText(op.text))) {
        waited++;
        await new Promise((r) => requestAnimationFrame(r));
        continue;
      }
      held.shift();
      if ("key" in op) {
        // a key goes to what has focus now: the table's cell field, once typing has opened it
        if (document.activeElement === sink || !document.activeElement) editor.focus({ preventScroll: true });
        (document.activeElement ?? editor).dispatchEvent(
          new KeyboardEvent("keydown", { ...op.key, bubbles: true, cancelable: true }),
        );
      }
      // the editor's own focus moves (a table opening a cell) land before the next key
      await Promise.resolve();
    }
    held = [];
    handing = false;
  }

  /** Never leave the keyboard on the hidden field while a region is being edited. */
  function leaveSink() {
    if (document.activeElement !== sink) return;
    const editor = editorElement();
    if (editor) editor.focus({ preventScroll: true });
    else if (state.editing) requestAnimationFrame(leaveSink);
  }

  createEffect(
    on(
      () => state.editing,
      (id) => {
        if (id) queueMicrotask(leaveSink);
      },
    ),
  );

  const HANDED_KEYS = /^(Tab|Escape|Enter|Backspace|Delete|Arrow(Up|Down|Left|Right)|Home|End|F2)$/;

  function onSinkKeyDown(e: KeyboardEvent) {
    if (!state.editing || e.isComposing || e.metaKey || e.ctrlKey || e.altKey || !HANDED_KEYS.test(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    const { key, shiftKey } = e;
    handOver({ key: { key, shiftKey } });
  }

  /** Screen point → scene point (undo pan and zoom). */
  const toScene = (cx: number, cy: number): [number, number] => {
    const rect = viewportEl!.getBoundingClientRect();
    return [(cx - rect.left - state.view.x) / state.view.zoom, (cy - rect.top - state.view.y) / state.view.zoom];
  };

  // canvas view: where each page starts, from the same layout as the page view and the PDF
  // (margins, keep-together pushes and page breaks included), and the printable column they
  // share. Canvas scene y is the document's visible y, which is what `pageStarts` holds.
  const guidesShown = () => !layout().pageView && prefs.pageBreaks;
  const pageBreaks = createMemo(() => (guidesShown() ? pagedLayout().pageStarts : []));
  const columnHeight = () =>
    Math.max(contentBottom(), pageBreaks().at(-1) ?? 0) + Math.max(layout().geom.contentH / 3, 160);

  // the pan or marquee being dragged: it ends in one place, however it ends (release, the system
  // cancelling the touch, the window losing focus, the canvas going away)
  let endDrag: (() => void) | null = null;

  function startPan(e: PointerEvent) {
    endDrag?.();
    const start = { x: e.clientX, y: e.clientY, vx: state.view.x, vy: state.view.y };
    setPanning(true);
    const move = (ev: PointerEvent) =>
      setState("view", { x: start.vx + ev.clientX - start.x, y: start.vy + ev.clientY - start.y });
    const end = () => {
      // the hand stays while Space is held
      setPanning(spaceDown);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      if (endDrag === end) endDrag = null;
    };
    endDrag = end;
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  }

  /** The window lost focus: keys released elsewhere never reach us, and no pointerup will come. */
  function onBlur() {
    spaceDown = false;
    endDrag?.();
    setPanning(false);
    readerReset();
  }

  // where Tab goes on from when nothing is selected: the region last selected or edited, so
  // Tab after Enter leaves a region moves to the next one rather than to the document's first
  let tabFrom: string | null = null;
  createEffect(() => {
    const at = state.editing ?? state.selection[state.selection.length - 1];
    if (at) tabFrom = at;
  });

  // What was selected or edited can go without a word on where to go on from: deleted, cut, undone,
  // or a line left empty. The insertion point then takes its place, so typing is never lost.
  let place: { at: [number, number]; load: number } | null = null;
  createEffect(() => {
    const ids = state.editing ? [state.editing] : state.selection;
    const there = ids.map((id) => layout().byId.get(id)).filter((p) => p && !p.hidden);
    if (!there.length) return;
    const top = there.reduce((a, b) => (b!.y < a!.y ? b : a))!;
    place = { at: [top.x, top.y], load: loadCount() };
  });
  const nowhere = () =>
    !state.caret && !state.selection.length && !state.editing && !state.hfEditing && !state.printing && !phone();
  createEffect(() => {
    if (!nowhere()) return;
    // once whatever is going on has said where it goes on
    queueMicrotask(() => {
      if (nowhere() && place && place.load === loadCount()) caretAt(place.at);
    });
  });

  /** The click that opened a selected region for editing. */
  let openedBy: { id: string; x: number; y: number; when: number } | null = null;
  const DOUBLE_CLICK = 500;

  function onBackgroundDown(e: PointerEvent) {
    if (e.button === 1 || spaceDown) {
      e.preventDefault();
      startPan(e);
      return;
    }
    if (e.button !== 0) return;
    // the rest of a double-click on a selected region: its first click opened it, and an open formula
    // is narrower than it was with its result and note, so this one can land beside it
    if (
      openedBy &&
      state.editing === openedBy.id &&
      performance.now() - openedBy.when < DOUBLE_CLICK &&
      Math.hypot(e.clientX - openedBy.x, e.clientY - openedBy.y) < 4
    )
      return e.preventDefault();
    commitEditing();
    const start = { x: e.clientX, y: e.clientY };
    let dragging = false;
    endDrag?.();
    const move = (ev: PointerEvent) => {
      if (!dragging && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) > 3) dragging = true;
      if (dragging) setMarquee({ x0: start.x, y0: start.y, x1: ev.clientX, y1: ev.clientY });
    };
    // cancelled: the box goes away and nothing is selected or placed
    const cancel = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      if (endDrag === cancel) endDrag = null;
      setMarquee(null);
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      if (endDrag === cancel) endDrag = null;
      const box = marquee();
      setMarquee(null);
      if (!dragging || !box) {
        setState({ caret: placeAt(...toScene(ev.clientX, ev.clientY)), selection: [] });
        // a click on the page starts Tab afresh, from the top
        tabFrom = null;
        return;
      }
      const [l, r] = [Math.min(box.x0, box.x1), Math.max(box.x0, box.x1)];
      const [t, b] = [Math.min(box.y0, box.y1), Math.max(box.y0, box.y1)];
      const hit: string[] = [];
      for (const el of viewportEl!.querySelectorAll<HTMLElement>("[data-region]")) {
        const rc = el.getBoundingClientRect();
        if (rc.width && rc.right > l && rc.left < r && rc.bottom > t && rc.top < b) hit.push(el.dataset.region!);
      }
      const ids = hit.filter((id) => layout().byId.get(id)?.region.kind !== "area");
      setState({ selection: e.shiftKey ? [...new Set([...state.selection, ...ids])] : ids, caret: null });
    };
    endDrag = cancel;
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
  }

  /** How far these regions can move right before one passes the content area (page view). */
  function rightRoom(ids: Iterable<string>) {
    const l = layout();
    if (!l.pageView) return Infinity;
    let room = Infinity;
    for (const id of ids) {
      const p = l.byId.get(id);
      const w = widths[id];
      if (p && w !== undefined) room = Math.min(room, l.geom.contentW - (p.x - p.pulled) - w);
    }
    return Math.max(0, room);
  }

  function onRegionDown(id: string, e: PointerEvent) {
    if (e.button === 1 || spaceDown) {
      e.preventDefault();
      startPan(e);
      return;
    }
    if (e.button !== 0) return;
    e.stopPropagation();
    commitEditing();
    if (e.shiftKey) {
      const sel = state.selection.includes(id) ? state.selection.filter((s) => s !== id) : [...state.selection, id];
      setState({ selection: sel, caret: null });
      return;
    }
    const wasOnlySelection = state.selection.length === 1 && state.selection[0] === id;
    if (!state.selection.includes(id)) setState({ selection: [id], caret: null });
    const origins = originsOf(state.selection);
    const start = { x: e.clientX, y: e.clientY };
    // deltas are measured in document space, so dragging across a page gap works
    const anchor = layout().fromScene(...toScene(e.clientX, e.clientY));
    let moved = false;
    const dxMax = rightRoom(origins.keys());
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return;
      if (!moved && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 3) return;
      if (!moved) {
        moved = true;
        checkpoint();
      }
      const [x, y] = layout().fromScene(...toScene(ev.clientX, ev.clientY));
      const raw = [x - anchor[0], y - anchor[1]];
      // page view: the content area's right edge stops a drag (a region already outside may
      // still come back in); vertical moves go on across pages
      raw[0] = Math.min(raw[0], dxMax);
      // edges and centres of other regions win over the grid; ⌘ disables snapping
      const s = ev.metaKey ? { dx: raw[0], dy: raw[1] } : smartSnap(new Set(origins.keys()), origins, raw[0], raw[1]);
      if (ev.metaKey) setGuides({});
      moveTo(origins, Math.round(s.dx ?? snap(raw[0])), Math.round(s.dy ?? snap(raw[1])));
    };
    // a cancelled pointer (the system took it over) keeps the position reached so far, like a
    // release; so does leaving the window, where the release would never be heard
    const end = (ev?: Event) => {
      if (ev instanceof PointerEvent && ev.pointerId !== e.pointerId) return;
      setGuides({});
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", end);
      window.removeEventListener("blur", end);
      if (moved) {
        regroup([...origins.keys()]);
        touch();
      }
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return;
      end();
      // a second click on a selected box edits it, with the caret where it was clicked
      if (!moved && wasOnlySelection && ["text", "math"].includes(layout().byId.get(id)?.region.kind ?? "")) {
        startEditing(id, [ev.clientX, ev.clientY]);
        openedBy = { id, x: ev.clientX, y: ev.clientY, when: performance.now() };
      }
      // and one on the name of a selected choice renames it
      else if (!moved && wasOnlySelection && (ev.target as Element | null)?.closest?.(".choice-name")) nameChoice(id);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", end);
    window.addEventListener("blur", end);
  }

  function onWheel(e: WheelEvent) {
    e.preventDefault();
    // a mouse wheel may count in lines or pages (Firefox) rather than pixels
    const unit =
      e.deltaMode === WheelEvent.DOM_DELTA_LINE
        ? 16
        : e.deltaMode === WheelEvent.DOM_DELTA_PAGE
          ? viewportSize().h || 1
          : 1;
    const [dx, dy] = [e.deltaX * unit, e.deltaY * unit];
    if (e.ctrlKey || e.metaKey) zoomAt(e.clientX, e.clientY, Math.exp(-dy * 0.01));
    else if (e.shiftKey && !dx) setState("view", { x: state.view.x - dy, y: state.view.y });
    else setState("view", { x: state.view.x - dx, y: state.view.y - dy });
    flashScrollbar();
  }

  // the page view is wider than the window (a narrow or split screen): an overlay scrollbar
  // shows that it pans sideways, and drags it. It appears on hover and while panning.
  const [barActive, setBarActive] = createSignal(false);
  let barTimer: number | undefined;
  function flashScrollbar() {
    setBarActive(true);
    clearTimeout(barTimer);
    barTimer = window.setTimeout(() => setBarActive(false), 900);
  }
  onCleanup(() => clearTimeout(barTimer));
  /** Scrolled distance and the most it can be, when the pages are wider than the window. */
  const hscroll = () => {
    const { w } = viewportSize();
    if (!layout().pageView || !w) return null;
    const total = pagesExtent().w * state.view.zoom + 2 * pagePad();
    if (total <= w + 1) return null;
    return { w, total, pos: pagePad() - state.view.x };
  };
  const barGeom = () => {
    const h = hscroll();
    if (!h) return null;
    const track = h.w - 16;
    const thumb = Math.max(32, (h.w / h.total) * track);
    const max = h.total - h.w;
    return { track, thumb, max, left: 8 + (h.pos / max) * (track - thumb) };
  };
  function dragBar(e: PointerEvent) {
    const g = barGeom();
    if (!g || e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const x0 = e.clientX;
    const x = state.view.x;
    const move = (m: PointerEvent) =>
      setState("view", { x: x - ((m.clientX - x0) * g.max) / (g.track - g.thumb), y: state.view.y });
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  }

  /**
   * Whether a key is aimed at the page: typed into the hidden field, on the page itself,
   * or with nothing focused (a click on the page leaves focus on the body). Keys from
   * anywhere else (the sidebar tree, the inspector, a toolbar) belong to what has focus,
   * and must not delete or move regions the user isn't looking at.
   */
  function aimedAtPage(target: EventTarget | null) {
    if (target === sink || target === document.body || target === document.documentElement) return true;
    if (!(target instanceof Element) || !viewportEl!.contains(target)) return false;
    return !target.closest("input, textarea, button, select, [role=dialog], [role=menu]");
  }

  /** Off the selection, with the insertion point under it: what is typed next goes there. */
  function leaveSelection() {
    const last = lowest(state.selection);
    // in a collapsed area it has no place on the page
    if (!last || !underRegion(last)) setState({ selection: [], caret: [36, snap(contentBottom() + LINE)] });
    focusCanvas();
  }

  function editRegion(id: string) {
    const kind = layout().byId.get(id)?.region.kind;
    if (kind === "choice") nameChoice(id);
    else if (kind === "plot2d") editPlot(id);
    else if (kind === "plot3d") focusPlot3d(id);
    else startEditing(id);
  }

  /** Delete or Backspace is still down from deleting the selection. */
  let deleting = false;

  function onKeyDown(e: KeyboardEvent) {
    // a header or footer being edited keeps its keys (HeaderFooterBand.tsx)
    if (state.editing || state.hfEditing || !aimedAtPage(e.target)) return;
    const sel = state.selection;
    // a choice selected: Enter or Space opens its list (Choice.tsx); ⌥↓ goes on to the next region
    if (
      sel.length === 1 &&
      layout().byId.get(sel[0])?.region.kind === "choice" &&
      !e.metaKey &&
      !e.ctrlKey &&
      !e.altKey &&
      !e.shiftKey &&
      (e.key === "Enter" || e.key === " ")
    ) {
      e.preventDefault();
      openChoice(sel[0]);
      return;
    }
    // a slider or a field on the selected line: Space takes the keyboard to it (Control.tsx)
    if (sel.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey && e.key === " " && focusControl(sel[0])) {
      e.preventDefault();
      return;
    }
    if (e.key === " " && !e.repeat) {
      spaceDown = true;
      setPanning(true);
      e.preventDefault();
      return;
    }
    if ((e.key === "Backspace" || e.key === "Delete") && sel.length) {
      e.preventDefault();
      deleteRegions(sel);
      deleting = true;
      return;
    }
    // the same press, held: it was for what is gone, not to close up the empty space there
    if ((e.key === "Backspace" || e.key === "Delete") && e.repeat && deleting) return e.preventDefault();
    deleting = false;
    // F2 edits what is selected, as in a spreadsheet: of a choice, its name (Enter opens its list)
    if (e.key === "F2" && sel.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
      e.preventDefault();
      editRegion(sel[0]);
      return;
    }
    // Tab / ⇧Tab: the next region in reading order; ⌥ + arrow: the nearest one that way
    if (e.key === "Tab" && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      const next = stepRegion(sel.length ? sel[sel.length - 1] : tabFrom, e.shiftKey ? -1 : 1);
      if (next) selectInView(next);
      return;
    }
    const way: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    };
    if (e.altKey && !e.metaKey && !e.ctrlKey && way[e.key]) {
      e.preventDefault();
      const from = sel.length ? sel[sel.length - 1] : state.caret;
      const next = from ? nearestRegion(from, ...way[e.key]) : stepRegion(null, 1);
      if (next) selectInView(next);
      // past the last one: under it, to go on writing
      else if (sel.length && e.key === "ArrowDown") leaveSelection();
      return;
    }
    // ⌘↩ on the page: a page break (not a menu accelerator: in text, ⌘↩ continues below the box)
    const breaks = e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.altKey;
    if (breaks && allKeys("insert_pagebreak").includes(PAGE_BREAK_KEYS)) {
      e.preventDefault();
      insertPageBreak();
      return;
    }
    // ⌥↩ on a line whose error is about another one: go there (#239)
    if (e.key === "Enter" && e.altKey && !e.metaKey && !e.ctrlKey && sel.length === 1 && goToRelated(sel[0])) {
      e.preventDefault();
      return;
    }
    if (e.key === "Enter" && sel.length === 1) {
      e.preventDefault();
      editRegion(sel[0]);
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      // the insertion point stays, so typing always lands somewhere
      if (sel.length) leaveSelection();
      else focusCanvas();
      // Tab starts again from the top
      tabFrom = null;
      return;
    }
    // the context menu from the keyboard: for the selection, or the empty page at the insertion point
    if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) {
      e.preventDefault();
      const el = sel.length ? viewportEl!.querySelector(`[data-region="${sel[0]}"]`) : sink;
      const box = (el ?? sink).getBoundingClientRect();
      openRegionMenuAt(box.left + 8, box.bottom + 4, sel[0] ?? null);
      return;
    }
    // SMath: on empty space, Enter opens a line and Backspace/Delete close one
    if (state.caret && !sel.length && prefs.shiftContent && !e.metaKey && !e.altKey && !e.ctrlKey) {
      const y = state.caret[1];
      if (e.key === "Enter") {
        e.preventDefault();
        shiftBelow(y, LINE * (e.shiftKey ? 5 : 1));
        return;
      }
      if (e.key === "Backspace" || e.key === "Delete") {
        e.preventDefault();
        // at the top of a page, what starts it comes back onto the previous one if there is room
        // and a blank page added at the end, with nothing on it, goes
        if (removeBlankPage(y)) return;
        if (atPageTop(y)) pullToPreviousPage(y);
        else shiftBelow(y, -LINE * (e.shiftKey ? 5 : 1));
        return;
      }
    }
    const arrows: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    };
    // ⌘ + arrows resize the selected image or plot: → and ↓ grow it, ← and ↑ shrink it
    const mod = isMac ? e.metaKey : e.ctrlKey;
    if (arrows[e.key] && mod && sel.length === 1 && resizable(layout().byId.get(sel[0])?.region)) {
      e.preventDefault();
      const step = GRID * (e.shiftKey ? 5 : 1);
      const size = resizeBy(sel[0], arrows[e.key][0] * step, arrows[e.key][1] * step);
      if (size) announce(t("canvas.sizeBy", { w: size[0], h: size[1] }));
      return;
    }
    if (arrows[e.key]) {
      e.preventDefault();
      if (e.key === "ArrowUp" && !sel.length && !e.shiftKey && returnToLeftBox()) return;
      const step = GRID * (e.shiftKey ? 5 : 1);
      const [dx, dy] = arrows[e.key];
      if (sel.length) nudge(sel, dx * step, dy * step);
      else if (state.caret) {
        // the free canvas goes on above and left of the start; the page keeps it on the paper
        const floor = layout().pageView ? 0 : -Infinity;
        setState("caret", [Math.max(floor, state.caret[0] + dx * step), Math.max(floor, state.caret[1] + dy * step)]);
      }
      return;
    }
    // Printable keys fall through to the hidden field (SMath behaviour: typing at the
    // insertion point creates a math region; " starts a text region).
  }

  function onKeyUp(e: KeyboardEvent) {
    if (e.key === " ") {
      spaceDown = false;
      setPanning(false);
    }
  }

  // Reading on a phone (#76): touches never reach the editing handlers. One finger scrolls,
  // two zoom about the point between them, and a tap changes a value or opens a choice.
  const touches = new Map<number, { x: number; y: number }>();
  let downAt: { x: number; y: number } | null = null;
  let tapTarget: Element | null = null;
  let moved = false;
  // the sideways scrollbar, controls, and lists or menus drawn over the page keep working
  const LIVE =
    ".hscroll, button, input, select, textarea, a[href], .choice-list, [role=listbox], [role=menu], [role=dialog]";
  /** The clicks a browser sends after a tap: the tap was handled, so they don't select or edit. */
  function readerClick(e: MouseEvent) {
    if (!phone() || (e.target as Element).closest(LIVE)) return;
    e.stopPropagation();
    e.preventDefault();
  }
  function readerDown(e: PointerEvent) {
    if (!phone()) return;
    const target = e.target as Element;
    if (target.closest(LIVE)) return;
    e.stopPropagation();
    e.preventDefault();
    if (!touches.size) {
      tapTarget = target;
      moved = false;
      downAt = { x: e.clientX, y: e.clientY };
      window.addEventListener("pointermove", readerMove);
      window.addEventListener("pointerup", readerUp);
      window.addEventListener("pointercancel", readerUp);
    }
    if (touches.size >= 1) tapTarget = null;
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
  }
  function readerMove(e: PointerEvent) {
    const was = touches.get(e.pointerId);
    if (!was) return;
    const before = [...touches.values()];
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const after = [...touches.values()];
    // a finger that slides more than a few pixels scrolls; less is a tap
    if (!moved && downAt) moved = after.length > 1 || Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 8;
    if (!moved) return;
    tapTarget = null;
    const mid = (ps: { x: number; y: number }[]) => ({
      x: ps.reduce((a, p) => a + p.x, 0) / ps.length,
      y: ps.reduce((a, p) => a + p.y, 0) / ps.length,
    });
    const m0 = mid(before);
    const m1 = mid(after);
    if (after.length > 1) {
      const span = (ps: { x: number; y: number }[]) => Math.hypot(ps[0].x - ps[1].x, ps[0].y - ps[1].y);
      const s0 = span(before);
      if (s0 > 0) zoomAt(m1.x, m1.y, span(after) / s0);
    }
    setState("view", { x: state.view.x + m1.x - m0.x, y: state.view.y + m1.y - m0.y });
    flashScrollbar();
  }
  /** Forget the fingers down, when their release will never arrive. */
  function readerReset() {
    if (!touches.size) return;
    touches.clear();
    downAt = null;
    tapTarget = null;
    window.removeEventListener("pointermove", readerMove);
    window.removeEventListener("pointerup", readerUp);
    window.removeEventListener("pointercancel", readerUp);
  }
  function readerUp(e: PointerEvent) {
    touches.delete(e.pointerId);
    if (touches.size) return;
    window.removeEventListener("pointermove", readerMove);
    window.removeEventListener("pointerup", readerUp);
    window.removeEventListener("pointercancel", readerUp);
    downAt = null;
    const target = tapTarget;
    tapTarget = null;
    if (moved || !target || e.type === "pointercancel") return;
    const inCell = target.closest<HTMLElement>("[data-choice]")?.dataset.choice;
    if (inCell) {
      lastTap = null;
      return openChoice(inCell);
    }
    const id = target.closest<HTMLElement>(".region[data-region]")?.dataset.region;
    if (id && layout().byId.get(id)?.region.kind === "choice") {
      lastTap = null;
      return openChoice(id);
    }
    if (id && openValueSheet(id)) {
      lastTap = null;
      return;
    }
    // a double tap anywhere else zooms in there to full size, or back out to the page's width
    const now = performance.now();
    if (lastTap && now - lastTap.t < 350 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 40) {
      lastTap = null;
      if (state.view.zoom > fitWidthZoom() * 1.1) zoomToFit("width");
      else zoomAt(e.clientX, e.clientY, 1 / state.view.zoom);
      return;
    }
    lastTap = { t: now, x: e.clientX, y: e.clientY };
  }
  let lastTap: { t: number; x: number; y: number } | null = null;

  // on a phone the page fits the screen's width when a document opens and when the screen turns
  // (the width it fits: the paper in page view, the printable column on the canvas, as zoomToFit)
  const fitted = createMemo(() => (layout().pageView ? layout().geom.paperW : layout().geom.contentW));
  createEffect(
    on([phone, () => viewportSize().w, fitted], ([on]) => {
      if (on) untrack(() => zoomToFit("width"));
    }),
  );

  // elsewhere, a page seen whole stays whole when a panel opens beside it or the window narrows,
  // and goes back to its zoom when there is room again (pageFit.ts)
  let auto: Fitted | null = null;
  let seen: { doc: unknown; fit: number } | null = null;
  createEffect(
    on(
      [() => viewportSize().w, () => layout().geom.paperW, () => layout().pageView, () => state.doc],
      ([w, , pageView, doc]) => {
        if (!w || !pageView || phone() || state.printing) return;
        const now = untrack(fitWidthZoom);
        // a document just opened is shown whole too
        const was = seen?.doc === doc ? seen.fit : Infinity;
        const { x, y, zoom } = untrack(() => ({ ...state.view }));
        const next = refit(zoom, was, now, auto);
        auto = next.auto;
        const z = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next.zoom));
        // the same part of the page stays at the top
        if (z !== zoom) setState("view", { zoom: z, x, y: pagePad() - ((pagePad() - y) * z) / zoom });
        seen = { doc, fit: now };
      },
    ),
  );

  onMount(() => {
    viewportEl!.addEventListener("pointerdown", readerDown, { capture: true });
    viewportEl!.addEventListener("click", readerClick, { capture: true });
    viewportEl!.addEventListener("dblclick", readerClick, { capture: true });
    viewportEl!.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
  });
  onCleanup(() => {
    window.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("keyup", onKeyUp);
    window.removeEventListener("blur", onBlur);
    endDrag?.();
    readerReset();
  });

  const sheets = createMemo(() => {
    const l = layout();
    if (!l.pageView) return [];
    const byPage = Array.from({ length: l.pages }, () => ({ regions: [] as Placed[], parts: [] as string[] }));
    for (const p of l.list) {
      if (p.hidden) continue;
      byPage[Math.min(p.page, l.pages - 1)].regions.push(p);
      // the later parts of a region split across pages, keyed by text so they stay mounted
      p.parts?.forEach((q, i) => i && byPage[Math.min(q.page, l.pages - 1)].parts.push(`${i}:${p.region.id}`));
    }
    return byPage;
  });

  // the window's size, for centring pages and fitting the zoom
  onMount(() => {
    const ro = new ResizeObserver(() => setViewportSize({ w: viewportEl!.clientWidth, h: viewportEl!.clientHeight }));
    ro.observe(viewportEl!);
    onCleanup(() => ro.disconnect());
  });
  createEffect(() => {
    const v = state.view;
    const c = clampView(v);
    if (c.x !== v.x || c.y !== v.y) setState("view", { x: c.x, y: c.y });
  });

  // switching between pages and canvas keeps what was in front of you in place; a document
  // just opened starts at its top instead (in the page view, with the whole first page edge)
  let shownDoc = state.doc;
  createEffect(
    on(layout, (l, prev) => {
      const opened = shownDoc !== state.doc;
      shownDoc = state.doc;
      if (!prev || prev.pageView === l.pageView || opened) return;
      const { w, h } = viewportSize();
      const { x, y, zoom } = state.view;
      const doc = prev.fromScene((w / 2 - x) / zoom, (h / 3 - y) / zoom);
      const [sx, sy] = l.toScene(doc[0], doc[1]);
      setState("view", { x: w / 2 - sx * zoom, y: h / 3 - sy * zoom });
      if (l.pageView && !state.printing) notePulled();
    }),
  );

  // the page view draws what was put past the printable column on the paper, without
  // changing the document; say so once, when switching to it (after the switched view's
  // text has been measured: it wraps differently there)
  let pulledTimer: ReturnType<typeof setTimeout> | undefined;
  function notePulled() {
    clearTimeout(pulledTimer);
    pulledTimer = setTimeout(() => {
      const l = layout();
      if (!l.pageView || state.printing) return;
      const n = l.list.filter((p) => !p.hidden && p.pulled > 0).length;
      if (n) flash(t("canvas.pulled", { count: n }));
    }, 250);
  }
  onCleanup(() => clearTimeout(pulledTimer));

  // page view: "Page 2 of 5" while scrolling
  const [pageHint, setPageHint] = createSignal<string | null>(null);
  let hintTimer: ReturnType<typeof setTimeout> | undefined;
  createEffect(
    on(
      () => [state.view.y, state.view.zoom] as const,
      () => {
        const l = layout();
        const total = l.pages;
        if (!l.pageView || total < 2) return;
        const middle = (viewportSize().h / 2 - state.view.y) / state.view.zoom;
        const k = Math.min(total, Math.max(1, Math.floor(middle / (l.geom.paperH + SHEET_GAP)) + 1));
        setPageHint(t("canvas.pageOf", { n: k, total }));
        clearTimeout(hintTimer);
        hintTimer = setTimeout(() => setPageHint(null), 1200);
      },
      { defer: true },
    ),
  );

  // the free canvas: a way back after panning off into empty space
  const contentTop = () =>
    Math.min(
      ...layout()
        .list.filter((p) => !p.hidden)
        .map((p) => p.top),
    );
  const lost = createMemo(() => {
    const l = layout();
    const { w, h } = viewportSize();
    if (l.pageView || !w) return false;
    const visible = l.list.filter((p) => !p.hidden);
    if (!visible.length) return false;
    const { x, y, zoom } = state.view;
    const [vx0, vy0, vx1, vy1] = [-x / zoom, -y / zoom, (w - x) / zoom, (h - y) / zoom];
    return !visible.some((p) => {
      const pw = widths[p.region.id] ?? 40;
      const ph = heights[p.region.id] ?? 20;
      return p.left < vx1 && p.left + pw > vx0 && p.top < vy1 && p.top + ph > vy0;
    });
  });
  const backToDocument = () => {
    const z = state.view.zoom;
    setState("view", { x: 48, y: 24 - contentTop() * z });
  };

  /** + New page: a blank page after the last one, with the insertion point at its top. */
  function addPage() {
    const k = layout().pages;
    // the page first, then the insertion point on it: a blank page without it would go at once
    setState({ pagesWanted: k + 1 });
    const l = layout();
    const { margins } = l.geom;
    const stride = l.geom.paperH + SHEET_GAP;
    const [x, y] = l.fromScene(margins.left, k * stride + margins.top);
    setState({ caret: [Math.max(0, snap(x)), Math.max(0, snap(y))], selection: [] });
    // the new page's top in view
    setState("view", { y: pagePad() - (k * stride - 16) * state.view.zoom });
    sink.focus({ preventScroll: true });
  }

  // a blank page added with + New page goes when the insertion point leaves it with nothing on it
  createEffect(
    on(
      () => [state.caret, state.selection, state.editing],
      () => {
        if (!state.pagesWanted) return;
        const keep = keptPages(untrack(layout), state.caret?.[1] ?? null);
        if (keep < state.pagesWanted) setState("pagesWanted", keep);
      },
      { defer: true },
    ),
  );

  const caretScene = () => (state.caret ? layout().toScene(state.caret[0], state.caret[1]) : null);

  const gridStyle = () => {
    if (layout().pageView) return {};
    const z = state.view.zoom;
    const step = GRID * 2 * z;
    return {
      "background-size": z < 0.5 ? "0 0" : `${step}px ${step}px`,
      "background-position": `${state.view.x}px ${state.view.y}px`,
    };
  };

  return (
    <div
      ref={viewportEl}
      class="viewport"
      role="main"
      aria-label={t("canvas.document")}
      classList={{
        panning: panning(),
        "page-view": layout().pageView,
        "dark-page": prefs.darkPage && !state.printing,
        [`pattern-${prefs.canvasPattern}`]: !layout().pageView,
      }}
      style={gridStyle()}
      onPointerDown={onBackgroundDown}
      onScroll={(e) => {
        // focusing an editor can make the browser scroll this (overflow: hidden) box to
        // reveal it; turn that into a normal pan so the scene and the view stay in sync
        const el = e.currentTarget;
        if (!el.scrollLeft && !el.scrollTop) return;
        setState("view", { x: state.view.x - el.scrollLeft, y: state.view.y - el.scrollTop });
        el.scrollLeft = 0;
        el.scrollTop = 0;
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        setState({ caret: placeAt(...toScene(e.clientX, e.clientY)), selection: [] });
        openRegionMenu(e, null);
      }}
    >
      <div
        class="scene"
        classList={{ typeset: typeset(state.doc) }}
        style={{
          ...sceneStyle(),
          "--doc-size": `${bodySize(state.doc)}pt`,
          // the document's face, when it chooses one: text, notes, captions, tables, contents,
          // headers and footers, and plot labels all read it (typography.ts)
          "--doc-font": docFontStack(state.doc),
          "--plot-font": docFontStack(state.doc),
          "--math-font": mathFontStack(state.doc),
        }}
      >
        <Show when={guidesShown()}>
          {/* on screen only: hidden while printing, and not part of the document */}
          <div class="page-guides" aria-hidden="true">
            <div class="page-column" style={{ width: `${layout().geom.contentW}px`, height: `${columnHeight()}px` }} />
            {/* the top of page 1, then each page's start, across the paper's width */}
            <For each={pageBreaks()}>
              {(y, i) => (
                <div
                  class="page-break"
                  data-page={i() + 1}
                  style={{
                    top: `${y}px`,
                    left: `${-layout().geom.margins.left}px`,
                    width: `${layout().geom.paperW}px`,
                    "--fade": `${layout().geom.margins.left * 0.75}px`,
                    "--column-right": `${layout().geom.margins.left + layout().geom.contentW}px`,
                  }}
                >
                  <span class="page-label">{t("canvas.page", { n: i() + 1 })}</span>
                </div>
              )}
            </For>
          </div>
        </Show>
        <Show
          when={layout().pageView}
          fallback={
            <For each={layout().list.map((p) => p.region)}>
              {(region) => <RegionBox region={region} onDragStart={onRegionDown} />}
            </For>
          }
        >
          <div class="pages" style={{ gap: `${SHEET_GAP}px` }}>
            {/* keyed by page number: a sheet stays mounted while its contents change */}
            <Index each={sheets()}>
              {(sheet, k) => <Sheet k={k} regions={sheet().regions} parts={sheet().parts} onDragStart={onRegionDown} />}
            </Index>
            <Show when={!state.printing && !phone()}>
              <button
                class="new-page"
                style={{ width: `${layout().geom.paperW}px` }}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={addPage}
              >
                {t("canvas.newPage")}
              </button>
            </Show>
          </div>
        </Show>
        <Show when={guides().v}>
          {(v) => (
            <div class="guide v" style={{ left: `${v()[0]}px`, top: `${v()[1]}px`, height: `${v()[2] - v()[1]}px` }} />
          )}
        </Show>
        <Show when={guides().h}>
          {(h) => (
            <div class="guide h" style={{ top: `${h()[0]}px`, left: `${h()[1]}px`, width: `${h()[2] - h()[1]}px` }} />
          )}
        </Show>
        <Show when={caretScene()}>
          <div
            class="caret"
            aria-hidden="true"
            style={{ left: `${caretScene()![0]}px`, top: `${caretScene()![1]}px` }}
          />
          <BlankHint at={caretScene()!} />
        </Show>
        <RenameHint />
        <textarea
          ref={(el) => (sink = sinkEl = el)}
          class="key-sink"
          aria-label={t("canvas.keySink")}
          autocomplete="off"
          spellcheck={false}
          style={{ left: `${caretScene()?.[0] ?? 0}px`, top: `${caretScene()?.[1] ?? 0}px` }}
          onInput={onSinkInput}
          onKeyDown={onSinkKeyDown}
          onFocus={leaveSink}
          onCompositionEnd={takeSink}
        />
      </div>
      <Show when={pageHint()}>
        <div class="view-pill page-hint">{pageHint()}</div>
      </Show>
      <Show when={lost()}>
        <button
          class="view-pill back-to-doc"
          aria-label={t("canvas.backToDocument")}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={backToDocument}
        >
          ↖ {t("canvas.backToDocument")}
        </button>
      </Show>
      <Show when={barGeom()}>
        {(g) => (
          <div class="hscroll" classList={{ active: barActive() }} onPointerDown={(e) => e.stopPropagation()}>
            <div
              class="hscroll-thumb"
              aria-hidden="true" /* decorative: the arrow keys scroll the canvas */
              title={t("canvas.scrollSideways")}
              style={{ left: `${g().left}px`, width: `${g().thumb}px` }}
              onPointerDown={dragBar}
            />
          </div>
        )}
      </Show>
      <Show when={marquee()}>
        {(m) => {
          const rect = () => viewportEl!.getBoundingClientRect();
          return (
            <div
              class="marquee"
              style={{
                left: `${Math.min(m().x0, m().x1) - rect().left}px`,
                top: `${Math.min(m().y0, m().y1) - rect().top}px`,
                width: `${Math.abs(m().x1 - m().x0)}px`,
                height: `${Math.abs(m().y1 - m().y0)}px`,
              }}
            />
          );
        }}
      </Show>
    </div>
  );
}
