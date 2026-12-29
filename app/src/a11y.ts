// Keyboard and screen-reader plumbing shared by dialogs, menus, galleries and toolbars:
// focus traps that hand focus back, arrow keys between buttons, F6 between the parts of
// the window, and a live region for messages a screen reader should speak.
import { createSignal, onCleanup, onMount } from "solid-js";

// ---------------------------------------------------------------------------
// Live region
// ---------------------------------------------------------------------------

const [spoken, setSpoken] = createSignal("");
const [spokenNow, setSpokenNow] = createSignal("");
/** What the polite and assertive live regions (rendered by App) say. */
export { spoken, spokenNow };

let clearTimer: ReturnType<typeof setTimeout> | undefined;

/** Have a screen reader say `text`; `urgent` interrupts (errors). */
export function announce(text: string, urgent = false) {
  const set = urgent ? setSpokenNow : setSpoken;
  // the same words twice in a row are only spoken if the region changes in between
  set("");
  clearTimeout(clearTimer);
  setTimeout(() => set(text), 30);
  // cleared afterwards, so browsing the page doesn't land on stale text
  clearTimer = setTimeout(() => (setSpoken(""), setSpokenNow("")), 6000);
}

// ---------------------------------------------------------------------------
// Keyboard or pointer: menus opened from the keyboard take focus, ones opened with the
// mouse leave it where it is (in the text being edited, say).
// ---------------------------------------------------------------------------

let keyboard = false;
if (typeof window !== "undefined") {
  window.addEventListener("keydown", () => (keyboard = true), true);
  window.addEventListener("pointerdown", () => (keyboard = false), true);
}
export const fromKeyboard = () => keyboard;

// a browser also says the pointer is over what opens or scrolls under it while it rests
let resting = "";
let moved = false;
if (typeof window !== "undefined")
  window.addEventListener(
    "pointermove",
    (e) => {
      // in the window: some systems (WebKit on Linux) don't say where on the screen it is
      const at = `${e.clientX},${e.clientY}`;
      moved = at !== resting;
      resting = at;
    },
    true,
  );
/**
 * In a `pointermove`: whether the hand moved the pointer. A row that a list happens to open under
 * the pointer isn't chosen by it, or Enter would put in a unit nobody pointed at.
 */
export const pointerMoved = () => moved;

// ---------------------------------------------------------------------------
// Focus
// ---------------------------------------------------------------------------

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';

/** The elements Tab reaches inside `root`, in order. */
export function focusables(root: ParentNode): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (el) => el.getClientRects().length > 0 && !el.closest("[inert]"),
  );
}

/** Where a dialog is taken hold of: its header, or the words of one without a header. */
const HANDLE = ".settings > header, .welcome-head, .nb-dialog-body";
/** What keeps its own press: a drag never starts on it. */
const PRESSED = "button, a, input, select, textarea, [role=button], ul, [contenteditable=true]";

/**
 * Let a dialog be moved by its header, to see the page behind it; a double-click puts it back in
 * the middle. Its header can't leave the window. It opens in its own place every time.
 */
export function movable(el: HTMLElement): () => void {
  let x = 0;
  let y = 0;
  const place = (toX: number, toY: number) => {
    // moved with left and top: a transform would become the frame of the fixed things inside
    const r = el.getBoundingClientRect();
    const homeX = r.left - x;
    const homeY = r.top - y;
    const seen = Math.min(120, r.width);
    const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
    x = Math.round(clamp(homeX + toX, seen - r.width, window.innerWidth - seen) - homeX);
    y = Math.round(clamp(homeY + toY, 0, Math.max(0, window.innerHeight - 48)) - homeY);
    el.style.position = "relative";
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
  };
  const onHandle = (e: MouseEvent) => {
    const at = e.target as Element;
    return !!at.closest(HANDLE) && !at.closest(PRESSED);
  };
  let from: { id: number; x: number; y: number } | null = null;
  const down = (e: PointerEvent) => {
    if (e.button !== 0 || from || !onHandle(e)) return;
    from = { id: e.pointerId, x: e.clientX - x, y: e.clientY - y };
  };
  const move = (e: PointerEvent) => {
    if (from?.id !== e.pointerId) return;
    // let go outside the window, before there was anything to capture
    if (!e.buttons) return void (from = null);
    // captured once it moves, not on the press: a double-click is still the header's
    if (!el.hasPointerCapture(e.pointerId)) el.setPointerCapture(e.pointerId);
    place(e.clientX - from.x, e.clientY - from.y);
  };
  const up = (e: PointerEvent) => {
    if (from?.id === e.pointerId) from = null;
  };
  const home = (e: MouseEvent) => onHandle(e) && place(0, 0);
  // a smaller window brings it back in
  const resized = () => (x || y) && place(x, y);
  el.addEventListener("pointerdown", down);
  el.addEventListener("pointermove", move);
  el.addEventListener("pointerup", up);
  el.addEventListener("pointercancel", up);
  el.addEventListener("dblclick", home);
  window.addEventListener("resize", resized);
  return () => window.removeEventListener("resize", resized);
}

/** How many modal dialogs are open: one that opens by itself (the Welcome screen) waits for them. */
export const [modalsOpen, setModalsOpen] = createSignal(0);

/**
 * A modal dialog: focus moves into it, Tab and ⇧Tab stay inside, and when it closes
 * focus goes back to where it was; it can be moved by its header. Call while the dialog's component is set up.
 */
/** Whether a dialog has another over it (⌘K, or one it opened), which Esc closes first. */
export const covered = (el: HTMLElement | undefined) => !!el?.closest("[inert]");

/** Esc closes the dialog, as everywhere; captured first so that the page behind doesn't see it. */
export function useEscape(root: () => HTMLElement | undefined, close: () => void) {
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || covered(root())) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    close();
  };
  onMount(() => window.addEventListener("keydown", onKey, true));
  onCleanup(() => window.removeEventListener("keydown", onKey, true));
}

export function useModal(root: () => HTMLElement | undefined) {
  setModalsOpen((n) => n + 1);
  onCleanup(() => setModalsOpen((n) => n - 1));
  const previous = document.activeElement as HTMLElement | null;
  const onKey = (e: KeyboardEvent) => {
    const el = root();
    if (e.key !== "Tab" || !el) return;
    // a menu or popover on top of the dialog handles its own keys
    if (!el.contains(e.target as Node) && (e.target as Element).closest?.("[role=menu], [role=dialog]")) return;
    const list = focusables(el);
    const active = document.activeElement;
    if (!list.length) return e.preventDefault();
    // moved by hand: the engine's own order can skip controls (WebKit leaves some out
    // depending on system settings) and so walk out of the dialog
    const at = list.indexOf(active as HTMLElement);
    e.preventDefault();
    if (at < 0) return list[e.shiftKey ? list.length - 1 : 0].focus();
    list[(at + (e.shiftKey ? -1 : 1) + list.length) % list.length].focus();
  };
  // everything around the dialog is out of reach while it is open (aria-modal alone isn't
  // honoured everywhere); live regions stay, so messages are still spoken
  const hidden: HTMLElement[] = [];
  let still: (() => void) | undefined;
  onMount(() => {
    window.addEventListener("keydown", onKey, true);
    const el = root();
    if (el) still = movable(el);
    for (let node = el; node && node !== document.body; node = node.parentElement ?? undefined) {
      for (const sib of node.parentElement?.children ?? []) {
        if (
          sib === node ||
          !(sib instanceof HTMLElement) ||
          sib.inert ||
          sib.hasAttribute("aria-live") ||
          sib.matches("script, style")
        )
          continue;
        sib.inert = true;
        sib.setAttribute("aria-hidden", "true");
        hidden.push(sib);
      }
    }
    if (el && !el.contains(document.activeElement)) {
      const first = el.querySelector<HTMLElement>("[autofocus]") ?? focusables(el)[0];
      // a dialog that starts with its × opens on the dialog itself: Return must not close it
      if (first && !first.matches(".settings-close")) return first.focus({ preventScroll: true });
      if (el.tabIndex < 0) el.tabIndex = -1;
      el.focus({ preventScroll: true });
    }
  });
  onCleanup(() => {
    window.removeEventListener("keydown", onKey, true);
    still?.();
    for (const sib of hidden) {
      sib.inert = false;
      sib.removeAttribute("aria-hidden");
    }
    // back to the opener, unless focus has moved on into another open dialog (or a command run
    // from this one put it somewhere deliberate, outside the page's body)
    queueMicrotask(() => {
      const now = document.activeElement;
      const elsewhere = now && now !== document.body && !!now.closest('[role="dialog"], [aria-modal="true"]');
      const nowhere = !now || now === document.body;
      if (previous?.isConnected && (nowhere || (!elsewhere && !now?.isConnected))) {
        previous.focus({ preventScroll: true });
      }
    });
  });
}

/**
 * Arrow keys between `items`: ←/→ step through them in order, ↑/↓ go to the nearest one
 * above or below (rows of a list, or a grid of tiles), Home/End to the ends.
 * Returns true when the key was handled.
 */
export function arrowFocus(
  e: KeyboardEvent,
  items: HTMLElement[],
  axis: "both" | "horizontal" | "vertical" = "both",
): boolean {
  if (e.metaKey || e.ctrlKey || e.altKey || !items.length) return false;
  const at = items.indexOf(document.activeElement as HTMLElement);
  let next: HTMLElement | undefined;
  const horizontal = axis !== "vertical";
  const vertical = axis !== "horizontal";
  if (e.key === "Home") next = items[0];
  else if (e.key === "End") next = items[items.length - 1];
  // i18n-ignore-next: key names
  else if (at < 0 && ["ArrowDown", "ArrowRight"].includes(e.key)) next = items[0];
  // i18n-ignore-next
  else if (at < 0 && ["ArrowUp", "ArrowLeft"].includes(e.key)) next = items[items.length - 1];
  else if (horizontal && e.key === "ArrowRight") next = items[(at + 1) % items.length];
  else if (horizontal && e.key === "ArrowLeft") next = items[(at - 1 + items.length) % items.length];
  else if (vertical && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
    next =
      axis === "vertical"
        ? items[(at + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]
        : below(items, at, e.key === "ArrowDown" ? 1 : -1);
  } else return false;
  e.preventDefault();
  e.stopPropagation();
  next?.focus();
  next?.scrollIntoView?.({ block: "nearest" });
  return true;
}

/** The item nearest straight below (or above) item `at`; on the last row, stays put. */
function below(items: HTMLElement[], at: number, dir: 1 | -1): HTMLElement | undefined {
  const a = items[at].getBoundingClientRect();
  const cx = a.left + a.width / 2;
  let best: [number, HTMLElement] | null = null;
  for (const el of items) {
    const b = el.getBoundingClientRect();
    const gap = dir > 0 ? b.top - (a.bottom - 2) : a.top + 2 - b.bottom;
    if (gap < 0) continue;
    const cost = gap * 4 + Math.abs(b.left + b.width / 2 - cx);
    if (!best || cost < best[0]) best = [cost, el];
  }
  return best?.[1] ?? items[at];
}

/** A toolbar's keys: arrows between its buttons (not into open popovers); Esc runs `escape`. */
export function toolbarKeys(e: KeyboardEvent, escape: () => void) {
  const bar = e.currentTarget as HTMLElement;
  if ((e.target as Element).closest("input, select, textarea, .fb-pop")) return;
  if (e.key === "Escape") {
    e.preventDefault();
    return escape();
  }
  if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key))
    arrowFocus(
      e,
      focusables(bar).filter((el) => !el.closest(".fb-pop")),
      "horizontal",
    );
}

// ---------------------------------------------------------------------------
// F6: between the toolbar, the strip of icons, the sidebar, the format bar, the page and the inspector
// ---------------------------------------------------------------------------

const PANES = [
  ".toolbar",
  ".rail:not(.collapsed)",
  ".sidebar:not(.collapsed)",
  ".formatbar",
  ".viewport",
  ".findbar",
  ".focus-bar",
  ".inspector:not(.collapsed)",
];

/** Focus the next (or previous) part of the window; the page is reached through `focusPage`. */
export function cyclePanes(by: 1 | -1, focusPage: () => void) {
  const panes = PANES.map((s) => document.querySelector<HTMLElement>(s)).filter((el): el is HTMLElement => !!el);
  const active = document.activeElement;
  let at = panes.findIndex((p) => p.contains(active));
  if (at < 0) at = panes.findIndex((p) => p.matches(".viewport"));
  for (let k = 1; k <= panes.length; k++) {
    const pane = panes[(at + by * k + panes.length * k) % panes.length];
    if (pane.matches(".viewport")) return focusPage();
    const all = focusables(pane).filter((el) => !el.closest(".fb-pop"));
    // where the arrows move, the one Tab would stop at
    const first = all.find((el) => el.tabIndex >= 0) ?? all[0];
    if (first) return first.focus();
  }
}
