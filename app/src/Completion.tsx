// The list under the caret shared by the math and text editors: `\name` completion, the units
// after `=`, and the meanings of a name in math (Ctrl+Space, or by itself after two letters).
import { createEffect, createSignal, For, type JSX, onCleanup, Show } from "solid-js";
import { announce, pointerMoved } from "./a11y";
import { type Key, t } from "./i18n";
import { isTemplate, type Sym, symbolLabel } from "./symbols";
import type { Completion } from "./types";

/** A row: a symbol or unit, or one meaning of a name (`kind`, the name drawn as math in `html`). */
export type Item = Sym & {
  kind?: Completion["kind"];
  html?: string;
  /** What a screen reader says for the row (`G, constant, 6.674·10⁻¹¹ m³/(kg·s²)`). */
  speak?: string;
  /** A unit's name, muted beside the result in it (`kilonewton metre`). */
  detail?: string;
};

/** `symbols`: `\name`; `units`: the units after `=`; `names`: what a name can mean. */
export type ListKind = "symbols" | "units" | "names";

/** The editor that opened the list: Escape tells it to drop the lists it is still looking up. */
export interface ListOwner {
  cancel(): void;
}

interface Popup {
  x: number;
  y: number;
  /** The top of the caret's line: the list goes above it when there is no room below. */
  top?: number;
  items: Item[];
  index: number;
  pick: (s: Item) => void;
  list: ListKind;
  /** A suggestion the user didn't ask for: Enter keeps finishing the line unless they moved through the list. */
  soft?: boolean;
  touched?: boolean;
  by?: ListOwner;
}

const [popup, setPopup] = createSignal<Popup | null>(null);

/** The list open now, if any: which one, and whether it opened by itself. */
export const openList = () => {
  const p = popup();
  return p ? { list: p.list, soft: !!p.soft } : null;
};

export function showCompletions(
  x: number,
  y: number,
  items: Item[],
  pick: (s: Item) => void,
  soft = false,
  list: ListKind = soft ? "units" : "symbols",
  top?: number,
  by?: ListOwner,
) {
  if (!items.length) return hideCompletions();
  const prev = popup();
  // the same list again keeps the row chosen with the arrows, if that row is still in it
  const same = prev && prev.soft === soft && prev.list === list;
  const was = same && prev.touched ? prev.items[prev.index] : undefined;
  const at = was ? items.findIndex((it) => it.insert === was.insert && it.name === was.name) : -1;
  setPopup({
    x,
    y,
    top,
    items,
    index: Math.max(0, at),
    pick,
    list,
    soft,
    touched: at >= 0,
    by,
  });
}

/** Closes the list; with `by`, only if that editor opened it. */
export function hideCompletions(by?: ListOwner) {
  if (by && popup()?.by !== by) return;
  setPopup(null);
}

const KIND_WORD: Record<Completion["kind"], Key> = {
  variable: "math.kindVariable",
  function: "math.kindFunction",
  unit: "math.kindUnit",
  constant: "math.kindConstant",
};
/** What a name is, said after it ("G, constant, …"), in the interface's language. */
export const kindWord = (kind: Completion["kind"]) => t(KIND_WORD[kind]);

const spoken = (item: Item) =>
  item.speak ?? `${item.label ?? item.insert}, ${item.note ?? item.name}${item.detail ? `, ${item.detail}` : ""}`;

/** Say the row a list starts on, when it was asked for (the list itself never takes focus). */
export function announceFirst() {
  const p = popup();
  if (p) announce(t("math.firstOf", { item: spoken(p.items[0]), total: p.items.length }));
}

/** Take the row chosen, or the first of a list that opened by itself; false when none is open. */
export function pickFirst(): boolean {
  const p = popup();
  if (!p) return false;
  p.pick(p.items[p.index]);
  hideCompletions();
  return true;
}

/** Arrow keys, Enter/Tab and Escape while the list is open. Returns true when handled. */
export function completionKey(e: KeyboardEvent): boolean {
  const p = popup();
  if (!p) return false;
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    const n = p.items.length;
    // the first arrow on a suggestion list selects its first entry
    const index =
      p.soft && !p.touched ? (e.key === "ArrowDown" ? 0 : n - 1) : (p.index + (e.key === "ArrowDown" ? 1 : n - 1)) % n;
    setPopup({ ...p, index, touched: true });
    // the list isn't focused (the editor keeps the caret), so say what the arrows landed on
    announce(spoken(p.items[index]));
    return true;
  }
  if (e.key === "Tab" && p.soft && !p.touched) {
    // a suggestion the user never looked at: Tab keeps its usual job, nothing is inserted
    hideCompletions();
    return false;
  }
  if (e.key === "Enter" && p.soft && (!p.touched || p.list !== "names")) {
    // Enter still finishes the line; if a unit was chosen with the arrows, it goes in first
    if (p.touched) p.pick(p.items[p.index]);
    hideCompletions();
    return false;
  }
  if (e.key === "Enter" || e.key === "Tab") {
    // (a name chosen from a list that opened by itself goes in, and the line goes on)
    p.pick(p.items[p.index]);
    hideCompletions();
    return true;
  }
  if (e.key === "Escape") {
    p.by?.cancel();
    hideCompletions();
    return true;
  }
  return false;
}

/** The kind of a name, as a small glyph: ≔ yours, ƒ a function, a ruler a unit, ◆ a constant. */
const KIND_GLYPH: Record<Completion["kind"], () => JSX.Element> = {
  variable: () => (
    <svg aria-hidden="true" viewBox="0 0 12 12" fill="currentColor">
      <circle cx="2.2" cy="4" r="0.9" />
      <circle cx="2.2" cy="8" r="0.9" />
      <path d="M5 4h6M5 8h6" fill="none" stroke="currentColor" stroke-width="1.2" />
    </svg>
  ),
  function: () => (
    <svg aria-hidden="true" viewBox="0 0 12 12" fill="currentColor">
      <path
        d="M9 2.2C7.4 1.6 6.2 2.2 5.9 3.8L4.6 9.6C4.3 10.9 3.3 11.2 2.2 10.7M3.6 5.2h5"
        fill="none"
        stroke="currentColor"
        stroke-width="1.2"
        stroke-linecap="round"
      />
    </svg>
  ),
  unit: () => (
    <svg aria-hidden="true" viewBox="0 0 12 12" fill="currentColor">
      <rect x="0.8" y="3.6" width="10.4" height="4.8" rx="0.8" fill="none" stroke="currentColor" stroke-width="1.1" />
      <path d="M3.4 3.6v2M6 3.6v2.6M8.6 3.6v2" fill="none" stroke="currentColor" stroke-width="1.1" />
    </svg>
  ),
  constant: () => (
    <svg aria-hidden="true" viewBox="0 0 12 12" fill="currentColor">
      <path d="M6 1.4 10.6 6 6 10.6 1.4 6z" />
    </svg>
  ),
};

/** The structures a sign of their own stands for; the others show the empty box that is filled in. */
const SIGNS: Record<string, string> = { sqrt: "√", cbrt: "∛", root: "√", int: "∫", sum: "∑", prod: "∏" };
const glyph = (x: Item) => (x.note ? (x.label ?? x.insert) : isTemplate(x) ? (SIGNS[x.name] ?? "□") : x.insert); // i18n-ignore

/** A row's name and what it is: `\plot` and "plot this function", `\sqrt` and "Square root". */
const words = (x: Item): [string, string | undefined] => {
  if (!x.note) return [`\\${x.name}`, isTemplate(x) ? symbolLabel(x) : undefined];
  const cut = x.note.startsWith("\\") ? x.note.indexOf("  ") : -1;
  return cut < 0 ? [x.note, undefined] : [x.note.slice(0, cut), x.note.slice(cut + 2)];
};

function Row(props: { item: Item; i: number; p: Popup }) {
  const on = () => props.i === props.p.index && (!props.p.soft || !!props.p.touched);
  let el!: HTMLButtonElement;
  // a long list scrolls with the arrows
  createEffect(() => on() && el.scrollIntoView?.({ block: "nearest" }));
  return (
    <button
      ref={el}
      id={`completion-${props.i}`}
      class="completion-item"
      classList={{ on: on() }}
      role="option"
      tabIndex={-1}
      aria-selected={on()}
      data-kind={props.item.kind}
      onPointerMove={() => pointerMoved() && !on() && setPopup({ ...props.p, index: props.i, touched: true })}
      onClick={() => {
        props.p.pick(props.item);
        hideCompletions();
      }}
    >
      <Show
        when={props.item.kind}
        fallback={
          <>
            <span class="completion-glyph">{glyph(props.item)}</span>
            <span class="completion-name">{words(props.item)[0]}</span>
            <Show when={words(props.item)[1]}>{(about) => <span class="completion-about">{about()}</span>}</Show>
            <Show when={props.item.detail}>
              <span class="completion-detail">{props.item.detail}</span>
            </Show>
            <Show when={props.item.textOnly}>
              <span class="completion-note">{t("math.textOnly")}</span>
            </Show>
          </>
        }
      >
        {(kind) => (
          <>
            <span class={`kind-glyph ${kind()}`} aria-hidden="true">
              {KIND_GLYPH[kind()]()}
            </span>
            <span class="completion-glyph name-glyph" innerHTML={props.item.html} />
            <span class="completion-preview">{props.item.note}</span>
            {/* the glyph's meaning, for screen readers browsing the list */}
            <span class="sr-only">, {kindWord(kind())}</span>
          </>
        )}
      </Show>
    </button>
  );
}

/**
 * Where the list goes: below the caret, or above its line when it would run off the bottom of
 * the window, so it never covers what is being typed; and inside the window sideways.
 */
export function placeList(
  p: { x: number; y: number; top?: number },
  size: { width: number; height: number },
  view: { width: number; height: number },
): { left: number; top: number } {
  const margin = 8;
  const below = p.y + size.height <= view.height - margin;
  const above = p.top !== undefined && p.top - size.height >= margin;
  const top = below || !above ? p.y : p.top! - size.height;
  const left = Math.max(margin, Math.min(p.x, view.width - size.width - margin));
  return { left, top };
}

export function CompletionPopup() {
  const [size, setSize] = createSignal({ width: 0, height: 0 });
  let observer: ResizeObserver | undefined;
  onCleanup(() => observer?.disconnect());
  const measure = (el: HTMLDivElement) => {
    observer?.disconnect();
    observer = new ResizeObserver(() => setSize({ width: el.offsetWidth, height: el.offsetHeight }));
    observer.observe(el);
    setSize({ width: el.offsetWidth, height: el.offsetHeight });
  };
  return (
    <Show when={popup()}>
      {(p) => (
        <div
          ref={measure}
          class="completion"
          classList={{ units: p().list === "units", names: p().list === "names" }}
          role="listbox"
          aria-label={t(
            ({ symbols: "math.completions", units: "math.showIn", names: "math.names" } as const)[p().list],
          )}
          style={(() => {
            const at = placeList(p(), size(), { width: window.innerWidth, height: window.innerHeight });
            return { left: `${at.left}px`, top: `${at.top}px` };
          })()}
          onMouseDown={(e) => e.preventDefault()}
        >
          <Show when={p().list === "units"}>
            <div class="completion-head" aria-hidden="true">
              {t("math.showIn")}
            </div>
          </Show>
          <For each={p().items}>{(item, i) => <Row item={item} i={i()} p={p()} />}</For>
        </div>
      )}
    </Show>
  );
}
