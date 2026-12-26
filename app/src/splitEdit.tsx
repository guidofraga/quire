// Editing text split across pages (#206). The editor is one element, on the text's first page,
// cut off at the page break as it is when the text is read. Each later part shows a live copy of
// it: the same lines, with the caret and the selection drawn where they are, so typing, moving
// the caret and selecting carry on across the break as in a word processor. A click on a copy
// puts the caret in the editor at the same spot.
import { createEffect, createSignal, For, onCleanup, Show } from "solid-js";
import { TextSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { setState, state } from "./store";

interface Live {
  host: HTMLElement;
  view: EditorView;
}

/** The editor of each text region being edited, by region id (`RichTextEditor`). */
const [editors, setEditors] = createSignal<Record<string, Live>>({});

/** Make an editor known to the copies of its text; returns how to forget it. */
export function registerEditor(id: string, host: HTMLElement, view: EditorView): () => void {
  setEditors((m) => ({ ...m, [id]: { host, view } }));
  // a drag begun on the first page may go on onto a later one
  const down = (e: PointerEvent) => dragSelect(id, e, false);
  host.addEventListener("pointerdown", down);
  return () => {
    host.removeEventListener("pointerdown", down);
    setEditors((m) => {
      if (m[id]?.view !== view) return m;
      const { [id]: _gone, ...rest } = m;
      return rest;
    });
  };
}

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * The selected text's rectangles, line by line, as the browser highlights it on the first page:
 * only the text's own (a range's rectangles also hold every paragraph it takes in whole).
 */
function textRects(range: Range): DOMRect[] {
  const out: DOMRect[] = [];
  const root = range.commonAncestorContainer;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const part = document.createRange();
  for (let n: Node | null = root.nodeType === Node.TEXT_NODE ? root : walker.nextNode(); n; n = walker.nextNode()) {
    if (!range.intersectsNode(n)) continue;
    part.selectNodeContents(n);
    if (n === range.startContainer) part.setStart(n, range.startOffset);
    if (n === range.endContainer) part.setEnd(n, range.endOffset);
    for (const r of part.getClientRects()) if (r.width > 0) out.push(r);
    if (n === root) break;
  }
  return out;
}

/** A client rectangle as a box in the text's own coordinates (from its top left, unzoomed). */
function boxIn(r: DOMRect | { left: number; top: number; right: number; bottom: number }, host: DOMRect): Box {
  const z = state.view.zoom;
  return {
    left: (r.left - host.left) / z,
    top: (r.top - host.top) / z,
    width: (r.right - r.left) / z,
    height: (r.bottom - r.top) / z,
  };
}

/**
 * A later part of split text while it is edited: the lines from `from` to `from + height` of a
 * copy of the editor, kept up to date, with the caret and the selection.
 */
export function PartMirror(props: { id: string; from: number; height: number }) {
  let copyBox!: HTMLDivElement;
  const [caret, setCaret] = createSignal<Box | null>(null);
  const [selection, setSelection] = createSignal<Box[]>([]);
  createEffect(() => {
    const live = editors()[props.id];
    if (!live) return;
    const { host, view } = live;
    const marks = () => {
      const h = host.getBoundingClientRect();
      const sel = view.state.selection;
      if (!view.hasFocus()) {
        setCaret(null);
        setSelection([]);
        return;
      }
      if (sel.empty) {
        setSelection([]);
        try {
          const c = view.coordsAtPos(sel.head);
          setCaret(boxIn({ ...c, right: c.left + 1 }, h));
        } catch {
          setCaret(null);
        }
      } else {
        setCaret(null);
        const dom = document.getSelection();
        const range = dom?.rangeCount ? dom.getRangeAt(0) : null;
        setSelection(
          range && host.contains(range.commonAncestorContainer) ? textRects(range).map((r) => boxIn(r, h)) : [],
        );
      }
    };
    const copy = () => {
      const c = host.cloneNode(true) as HTMLElement;
      for (const e of [c, ...c.querySelectorAll("[contenteditable]")]) e.removeAttribute("contenteditable");
      c.classList.add("mirror-copy");
      c.setAttribute("aria-hidden", "true");
      copyBox.replaceChildren(c);
      marks();
    };
    copy();
    const mo = new MutationObserver(copy);
    mo.observe(host, { subtree: true, childList: true, characterData: true, attributes: true });
    // the caret moves without changing the text; moved by a key (typing, arrows) the page
    // follows it, not when it is put somewhere (a click, or where the editor opens)
    let keyed = 0;
    const key = () => (keyed = performance.now());
    const moved = () => {
      marks();
      if (performance.now() - keyed < 400) keepCaretInView(props, copyBox, caret());
    };
    host.addEventListener("keydown", key);
    document.addEventListener("selectionchange", moved);
    onCleanup(() => {
      mo.disconnect();
      host.removeEventListener("keydown", key);
      document.removeEventListener("selectionchange", moved);
    });
  });
  return (
    <div class="part-window" style={{ height: `${props.height}px` }}>
      <div class="part-shift part-mirror" style={{ "margin-top": `${-props.from}px` }}>
        {/* the marks are placed from the copy's own corner, inside the part's padding */}
        <div class="mirror-layer">
          <div ref={copyBox} />
          <For each={selection()}>
            {(b) => (
              <div
                class="mirror-selection"
                style={{ left: `${b.left}px`, top: `${b.top}px`, width: `${b.width}px`, height: `${b.height}px` }}
              />
            )}
          </For>
          <Show when={caret()}>
            {(b) => (
              <div
                class="mirror-caret"
                style={{ left: `${b().left}px`, top: `${b().top}px`, height: `${b().height}px` }}
              />
            )}
          </Show>
        </div>
      </div>
    </div>
  );
}

/** Typing or moving past the bottom of the window: the page scrolls to keep the caret in sight. */
function keepCaretInView(part: { from: number; height: number }, copyBox: HTMLElement, caret: Box | null) {
  if (!caret || caret.top < part.from || caret.top >= part.from + part.height) return;
  const viewport = copyBox.closest(".viewport")?.getBoundingClientRect();
  if (!viewport) return;
  const z = state.view.zoom;
  const top = copyBox.getBoundingClientRect().top + caret.top * z;
  const bottom = top + caret.height * z;
  const margin = 32;
  if (bottom > viewport.bottom - margin) setState("view", "y", state.view.y - (bottom - viewport.bottom + margin));
  else if (top < viewport.top + margin) setState("view", "y", state.view.y + (viewport.top + margin - top));
}

/** Where in the document a point falls (WebKit and Blink, or the standard one). */
function pointAt(x: number, y: number): { node: Node; offset: number } | null {
  const d = document as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
  };
  if (d.caretPositionFromPoint) {
    const p = d.caretPositionFromPoint(x, y);
    return p ? { node: p.offsetNode, offset: p.offset } : null;
  }
  const r = document.caretRangeFromPoint?.(x, y);
  return r ? { node: r.startContainer, offset: r.startOffset } : null;
}

/** The position in the editor of a point on a copy of its text (`PartMirror`), if it is on one. */
function posInMirror(id: string, x: number, y: number): number | null {
  const live = editors()[id];
  const hit = pointAt(x, y);
  const el = hit?.node instanceof Element ? hit.node : hit?.node.parentElement;
  const copy = el?.closest(`[data-part-of="${CSS.escape(id)}"] .mirror-copy`);
  if (!live || !hit || !copy) return null;
  // the same node in the editor: the copy has the editor's structure, child for child
  const path: number[] = [];
  for (let n: Node = hit.node; n !== copy; n = n.parentNode!)
    path.unshift([...n.parentNode!.childNodes].indexOf(n as ChildNode));
  let node: Node = live.host;
  for (const i of path) {
    const next = node.childNodes[i];
    if (!next) return null;
    node = next;
  }
  try {
    return live.view.posAtDOM(node, hit.offset);
  } catch {
    return null;
  }
}

/** The position in the editor of a point on the text, on its first page or on a later one. */
function posAtPoint(id: string, view: EditorView, x: number, y: number): number | null {
  const onCopy = posInMirror(id, x, y);
  if (onCopy !== null) return onCopy;
  const hit = document.elementFromPoint(x, y);
  if (!hit || !view.dom.contains(hit)) return null;
  return view.posAtCoords({ left: x, top: y })?.pos ?? null;
}

function select(view: EditorView, anchor: number, head: number) {
  const sel = view.state.selection;
  if (sel.anchor === anchor && sel.head === head) return;
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, anchor, head)));
}

/** Where the page's own selection starts, in the editor. */
function pageAnchor(view: EditorView): number | null {
  const dom = document.getSelection();
  return dom?.anchorNode && view.dom.contains(dom.anchorNode) ? view.posAtDOM(dom.anchorNode, dom.anchorOffset) : null;
}

/** Puts the page's own selection where the editor's is: in Chromium the editor leaves it be during a press. */
function showSelection(view: EditorView) {
  const dom = document.getSelection();
  if (!dom || !view.hasFocus()) return;
  const { anchor, head } = view.state.selection;
  const [a, h] = [view.domAtPos(anchor), view.domAtPos(head)];
  const at = (node: Node | null, offset: number) =>
    node && view.dom.contains(node) ? view.posAtDOM(node, offset) : undefined;
  if (at(dom.anchorNode, dom.anchorOffset) === anchor && at(dom.focusNode, dom.focusOffset) === head) return;
  dom.setBaseAndExtent(a.node, a.offset, h.node, h.offset);
}

/**
 * A click on a copy of split text being edited (`PartMirror`): the caret goes to the same spot in
 * the editor (with Shift, the selection reaches there). False when the point is not on a copy.
 */
export function placeInMirror(id: string, x: number, y: number, extend = false): boolean {
  const live = editors()[id];
  const pos = posInMirror(id, x, y);
  if (!live || pos === null) return false;
  select(live.view, extend ? live.view.state.selection.anchor : pos, pos);
  live.view.focus();
  return true;
}

/** While a press that selects text is held: near the top or bottom of the window, the page scrolls. */
function scrollNearEdge(y: number) {
  const vp = document.querySelector(".viewport")?.getBoundingClientRect();
  if (!vp) return;
  const edge = 28;
  if (y < vp.top + edge) setState("view", "y", state.view.y + Math.min(24, vp.top + edge - y));
  else if (y > vp.bottom - edge) setState("view", "y", state.view.y - Math.min(24, y - (vp.bottom - edge)));
}

/**
 * Selecting by dragging, across the page break. Pressed on a copy (`fromCopy`), the selection is
 * ours from the start; pressed on the first page, the editor selects as usual until the pointer
 * reaches a copy, then the selection follows it there (and back).
 */
export function dragSelect(id: string, e: PointerEvent, fromCopy: boolean) {
  const live = editors()[id];
  if (!live || e.button !== 0) return;
  const { view } = live;
  let anchor: number | null = null;
  let head: number | null = null;
  let onCopy = false;
  let released = false;
  if (fromCopy) {
    const pos = posInMirror(id, e.clientX, e.clientY);
    if (pos === null) return;
    anchor = e.shiftKey ? view.state.selection.anchor : pos;
    select(view, anchor, pos);
    view.focus();
    onCopy = true;
  }
  const move = (ev: PointerEvent) => {
    // the text was closed mid-drag
    if (view.isDestroyed) return up();
    // the press has put its anchor down by now: on the page, which Chromium tells the editor later
    anchor ??= pageAnchor(view) ?? view.state.selection.anchor;
    const over = posInMirror(id, ev.clientX, ev.clientY);
    onCopy = over !== null;
    // on the first page, a press that began there is the editor's own
    if (!onCopy && !fromCopy) return;
    head = over ?? posAtPoint(id, view, ev.clientX, ev.clientY) ?? head;
    if (head !== null) select(view, anchor, head);
    if (fromCopy) scrollNearEdge(ev.clientY);
  };
  // pressed on the first page and now on a copy: the browser goes on moving the selection to the
  // editor's own lines running on, hidden, under the pointer; it is put back where the copy says
  const kept = () => {
    if (view.isDestroyed) return document.removeEventListener("selectionchange", kept);
    if (!onCopy || fromCopy || anchor === null || head === null) return;
    select(view, anchor, head);
    if (released) showSelection(view);
  };
  const up = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", up);
    // the browser's last move of the selection comes after the release
    released = true;
    kept();
    setTimeout(() => document.removeEventListener("selectionchange", kept), 100);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", up);
  document.addEventListener("selectionchange", kept);
}

/**
 * The caret where the click that opened the editor landed. On a later page of split text, it
 * goes to the same spot of the copy there, which is drawn a frame or two after the editor opens.
 */
export function placeAtStart(
  id: string,
  view: EditorView,
  at: [number, number],
  place: (view: EditorView, x: number, y: number) => void,
) {
  const [x, y] = at;
  const onPart = [...document.querySelectorAll(`[data-part-of="${CSS.escape(id)}"]`)].some((e) => {
    const r = e.getBoundingClientRect();
    return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  });
  if (!onPart) return place(view, x, y);
  const tryAt = (left: number) => {
    if (view.isDestroyed || placeInMirror(id, x, y)) return;
    if (left > 0) requestAnimationFrame(() => tryAt(left - 1));
  };
  tryAt(20);
}
