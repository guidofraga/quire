// Solve blocks (docs/02-file-format.md §4.10): guess values, Given, the constraints, and a
// closing `find(x, y)`, `minerr(x, y)` or `minimize(f, x, y)`, as one framed region. Each line is edited like a
// math region; the engine reports each as `<id>:g<n>`, `<id>:c<n>` and `<id>:f`.
import { bracketsOf, highlightPair, mathCaret } from "./brackets";
import { createEffect, createMemo, createRoot, createSignal, For, Index, on, Show, untrack } from "solid-js";
import { type MathLine, MathEditor, mathCaretTo } from "./MathEditor";
import { MathInPlace } from "./MathInPlace";
import { prefs } from "./settings";
import { checkMarks } from "./checks";
import { docWord } from "./labels";
import { mathml } from "./math";
import { nameMarks, solveWords } from "./describe";
import { spokenMath } from "./speech";
import {
  commitBelow,
  commitEditing,
  contentBottom,
  editClickPoint,
  findDraft,
  insertRegion,
  LINE,
  layout,
  mutate,
  noteTyping,
  onCommitEditing,
  setEditClickPoint,
  setState,
  snap,
  splitShow,
  startEditing,
  state,
} from "./store";
import type { MenuItems } from "./menu";
import { closeMenu, setLineItems } from "./menu";
import type { Region } from "./types";
import { t } from "./i18n";
import { engineText } from "./i18n/engine";
import { unsolved, withUnknown } from "./solveFind";

export type LineKey = "guesses" | "given" | "find";

export interface LineRef {
  key: LineKey;
  index: number;
}

/** The report's id for a line of block `id`. */
export const lineId = (id: string, l: LineRef) =>
  l.key === "find" ? `${id}:f` : `${id}:${l.key === "guesses" ? "g" : "c"}${l.index}`;

const lines = (r: Region | undefined, key: "guesses" | "given"): string[] =>
  Array.isArray(r?.[key]) ? (r![key] as unknown[]).map((s) => (typeof s === "string" ? s : "")) : [];

/** What a block's find line reads while it is edited: `= ` for a shown result, as math lines do. */
const findText = (r: Region) =>
  String(r.find ?? "") + (r.show === "value" ? ` =${r.display?.unit ? ` ${r.display.unit}` : ""}` : "");

/** The line of a block being edited (while the block is `state.editing`). */
const [active, setActive] = createSignal<({ id: string } & LineRef) | null>(null);

// an edit that ends without being committed (undo, another document) leaves no line behind:
// the next edit of the block opens on the line clicked, not on the one edited before
createRoot(() =>
  createEffect(
    on(
      () => state.editing,
      (id, was) => {
        if (was && id !== was && active()?.id === was) setActive(null);
      },
      { defer: true },
    ),
  ),
);

const isActive = (id: string, l: LineRef) => {
  const a = active();
  return !!a && a.id === id && a.key === l.key && a.index === l.index;
};

/** The block's lines in order: guesses, constraints, find. */
function order(r: Region): LineRef[] {
  return [
    ...lines(r, "guesses").map((_, index) => ({ key: "guesses" as const, index })),
    ...lines(r, "given").map((_, index) => ({ key: "given" as const, index })),
    { key: "find", index: 0 },
  ];
}

const blockOf = (id: string) => {
  const r = layout().byId.get(id)?.region;
  return r?.kind === "solve" ? r : undefined;
};

/** Go to line `l` of the block being edited, with the caret at `point` when a click asked for it. */
function goTo(id: string, l: LineRef, point: [number, number] | null = null) {
  setEditClickPoint(point);
  setActive({ id, key: l.key, index: l.index });
}

/** Edit line `l` of block `id` (starting to edit the block if it isn't already). */
export function editLine(id: string, l: LineRef, point?: [number, number]) {
  if (state.editing !== id) {
    setActive({ id, key: l.key, index: l.index });
    startEditing(id, point);
  } else goTo(id, l, point);
}

/** Typing in a line: the block changes as typing goes (one undo step for the whole edit). */
function setLine(id: string, l: LineRef, text: string) {
  noteTyping();
  mutate((d) => {
    const r = findDraft(d, id);
    if (!r) return;
    if (l.key === "find") {
      const { expr, show, unit } = splitShow(text);
      r.find = expr;
      if (show === "value") r.show = "value";
      else delete r.show;
      if (unit) r.display = { ...r.display, unit };
      else if (r.display?.unit) {
        delete r.display.unit;
        if (!Object.keys(r.display).length) delete r.display;
      }
      return;
    }
    const list = lines(r, l.key);
    list[l.index] = text;
    r[l.key] = list;
  }, false);
}

/** A new empty line after `l` (in its own list), edited at once. */
function addLine(id: string, key: "guesses" | "given", at: number) {
  mutate((d) => {
    const r = findDraft(d, id);
    if (!r) return;
    const list = lines(r, key);
    list.splice(at, 0, "");
    r[key] = list;
  }, false);
  goTo(id, { key, index: at });
}

/** Solve for `name` too, with the closing line as it then reads. */
function addUnknown(id: string, name: string) {
  const r = blockOf(id);
  const find = r && withUnknown(String(r.find ?? ""), name);
  if (!find) return;
  // the open line keeps what it was opened with: closed first, and the edit goes on in the one that changed
  const open = state.editing === id;
  if (open) setActive(null);
  mutate((d) => {
    const draft = findDraft(d, id);
    if (draft) draft.find = find;
  }, !open);
  if (open) goTo(id, { key: "find", index: 0 });
}

/** Line `l` goes; `edit` keeps the change in the edit under way, else it is an undo step of its own. */
function removeLine(id: string, l: LineRef, edit: boolean) {
  const { key, index } = l;
  if (key === "find") return;
  mutate((d) => {
    const r = findDraft(d, id);
    if (!r) return;
    const list = lines(r, key);
    list.splice(index, 1);
    if (list.length) r[key] = list;
    else delete r[key];
  }, !edit);
}

/** Backspace (or Delete) in an empty line: it goes, and the edit goes on in the one before (or after). */
function erase(id: string, l: LineRef, by: 1 | -1): boolean {
  const r = blockOf(id);
  if (!r || l.key === "find") return false;
  const all = order(r);
  const at = all.findIndex((x) => x.key === l.key && x.index === l.index);
  const next = all[at + by] ?? all[at + 1];
  // closed first: the line after may take its place, and has an editor of its own to open
  setActive(null);
  removeLine(id, l, true);
  // the lines after the one gone moved up by one
  goTo(id, next.key === l.key && next.index > l.index ? { key: next.key, index: next.index - 1 } : next);
  return true;
}

/** The line a right-click on a block landed on, for its menu. */
let menuLine: ({ id: string } & LineRef) | null = null;

/** The items for the line under the pointer in the menu of block `id`. */
setLineItems((id): MenuItems => {
  const r = blockOf(id);
  if (!r) return [];
  const all = order(r);
  const l =
    (menuLine?.id === id ? menuLine : active()?.id === id ? active() : null) ?? all.find((x) => x.key !== "guesses")!;
  menuLine = null;
  const { key, index } = l;
  const items: MenuItems = [
    { label: t("menu.edit"), icon: "edit", shortcut: "↩", run: () => (closeMenu(), editLine(id, l)) },
  ];
  if (key !== "find")
    items.push(
      {
        label: t("solve.lineBelow"),
        icon: "plus",
        run: () => {
          closeMenu();
          if (state.editing !== id) editLine(id, l);
          addLine(id, key, index + 1);
        },
      },
      {
        label: t("solve.deleteLine"),
        icon: "trash",
        run: () => {
          closeMenu();
          if (state.editing === id) commitEditing();
          removeLine(id, l, false);
        },
      },
    );
  return [...items, null];
});

/** Empty guess and constraint lines go when the edit ends (or the line is left with Enter). */
function dropEmpty(id: string, keep?: LineRef) {
  const r = blockOf(id);
  if (!r) return;
  const empty = (key: "guesses" | "given") =>
    lines(r, key).some((s, i) => !s.trim() && !(keep?.key === key && keep.index === i));
  if (!empty("guesses") && !empty("given")) return;
  mutate((d) => {
    const draft = findDraft(d, id);
    if (!draft) return;
    for (const key of ["guesses", "given"] as const) {
      const list = lines(draft, key).filter((s, i) => s.trim() || (keep?.key === key && keep.index === i));
      if (list.length) draft[key] = list;
      else delete draft[key];
    }
  }, false);
}

// the edit of a block ends: its empty lines go, as an empty math line does
onCommitEditing(() => {
  const id = state.editing;
  if (!id || !blockOf(id)) return;
  dropEmpty(id);
  if (active()?.id === id) setActive(null);
});

/** Enter: a new line after a guess or constraint; on an empty one, on to the next part; on find, below. */
function enter(id: string, l: LineRef) {
  const r = blockOf(id);
  if (!r) return;
  if (l.key === "find") return commitBelow(id);
  const text = lines(r, l.key)[l.index] ?? "";
  if (text.trim()) return addLine(id, l.key, l.index + 1);
  // an empty line: it goes, and the next part of the block takes over
  const next: LineRef = l.key === "guesses" ? { key: "given", index: 0 } : { key: "find", index: 0 };
  const nextKey = next.key;
  dropEmpty(id);
  const after = blockOf(id);
  if (nextKey === "given" && after && !lines(after, "given").length) return addLine(id, "given", 0);
  goTo(id, next);
}

/** Tab: the next line of the block (⇧Tab the one before); false past its ends. */
function tab(id: string, l: LineRef, by: 1 | -1): boolean {
  const r = blockOf(id);
  if (!r) return false;
  const all = order(r);
  const at = all.findIndex((x) => x.key === l.key && x.index === l.index);
  const next = all[at + by];
  if (!next) return false;
  goTo(id, next);
  return true;
}

/** Insert ▸ Solve Block: a small worked example at the insertion point, ready to change. */
export function insertSolveBlock() {
  commitEditing();
  const at = state.caret ?? [36, snap(contentBottom() + LINE)];
  const id = insertRegion({
    kind: "solve",
    at,
    guesses: ["x := 1", "y := 1"],
    given: ["x^2 + y^2 == 4", "y == 2*x"],
    find: "[x; y] := find(x, y)",
    show: "value",
  });
  setState({ caret: null });
  editLine(id, { key: "given", index: 0 });
  return id;
}

function Line(props: { r: Region; at: LineRef; text: string }) {
  const id = () => props.r.id;
  const view = () => state.views[lineId(id(), props.at)];
  const editing = () => state.editing === id() && isActive(id(), props.at);
  const shows = () => props.at.key === "find" && props.r.show === "value";
  let mathEl: HTMLSpanElement | undefined;
  // the pair at the caret lights up, on the math as drawn (brackets.ts)
  createEffect(() => {
    void rendered();
    const caret = mathCaret();
    const line = lineId(id(), props.at);
    highlightPair(mathEl, props.text, editing() && caret?.view === line ? caret.at : null);
  });
  const rendered = () => {
    const v = view();
    // an unfinished line being typed draws as far as it goes (#164)
    const input = v?.input ?? (editing() ? v?.preview : null);
    // numbered whether or not the line is being edited, so opening it doesn't draw it again
    const brackets = bracketsOf(props.text, null);
    return input
      ? mathml(input, shows() ? v!.result : null, v!.units, v!.constants, false, nameMarks(v!), brackets)
      : null;
  };
  // Settings ▸ Editing ▸ Math editor (in place): the line itself is the editor (MathInPlace.tsx)
  const inPlace = createMemo(() => editing() && untrack(() => prefs.mathEditor === "inPlace"));
  const said = () => {
    const v = view();
    return {
      result: shows() ? (v?.result ?? null) : null,
      units: v?.units ?? [],
      constants: v?.constants ?? [],
      marks: v ? nameMarks(v) : {},
    };
  };
  // at the values found, whether a constraint holds
  const holds = () => (props.at.key === "given" && !view()?.error ? view()?.check : undefined);
  const words = () => {
    const v = view();
    if (!v?.input) return props.text;
    const verdict = holds() === undefined ? "" : holds() ? ", holds" : ", does not hold";
    return `${spokenMath(v.input, shows() ? v.result : null, v.units, v.constants)}${verdict}`;
  };
  const line: MathLine = {
    view: lineId(id(), props.at),
    owner: id(),
    // as it is now, each time the line is opened: one read once would undo the edits before
    get text() {
      return props.at.key === "find" ? findText(props.r) : props.text;
    },
    equation: props.at.key === "given",
    active: () => isActive(id(), props.at),
    onInput: (text) => setLine(id(), props.at, text),
    onEnter: () => enter(id(), props.at),
    onTab: (by) => tab(id(), props.at, by),
    onErase: (by) => erase(id(), props.at, by),
  };
  return (
    <div
      class="solve-line"
      classList={{ find: props.at.key === "find", editing: editing() }}
      data-line={lineId(id(), props.at)}
    >
      <Show when={editing() && !inPlace()}>
        <MathEditor r={{ id: line.view, kind: "math", at: [0, 0], expr: line.text }} line={line} />
      </Show>
      <div
        class="math-line"
        classList={{ preview: editing(), "check-pass": holds() === true, "check-fail": holds() === false }}
        aria-hidden={(editing() && !inPlace()) || undefined}
      >
        <Show
          when={inPlace()}
          fallback={
            <Show when={rendered()} fallback={<code class="raw">{props.text || " "}</code>}>
              <span class="sr-only">{words()}</span>
              <span class="m" ref={mathEl} innerHTML={rendered()!} aria-hidden="true" />
            </Show>
          }
        >
          <span class="sr-only">{words()}</span>
          <MathInPlace r={{ id: line.view, kind: "math", at: [0, 0], expr: line.text }} line={line} said={said} />
        </Show>
        <Show when={checkMarks() && holds() !== undefined}>
          <span
            class="check-badge solve-check"
            aria-hidden="true"
            classList={{ pass: holds() === true, fail: holds() === false }}
            title={holds() ? t("solve.holds") : t("solve.doesNotHold")}
          >
            {holds() ? "✓" : "✗"}
          </span>
        </Show>
      </div>
      <Show when={view()?.error}>
        <div class="err">
          <span class="err-text">{engineText(view()!.error)}</span>
        </div>
      </Show>
    </div>
  );
}

/** Under the frame, over the page, so that the lines stay where they are when they come: not printed. */
function Tools(props: { r: Region }) {
  const id = () => props.r.id;
  const shown = () =>
    !state.printing && (state.editing === id() || (state.selection.length === 1 && state.selection[0] === id()));
  const add = (key: "guesses" | "given") => {
    const at = lines(props.r, key).length;
    if (state.editing !== id()) editLine(id(), { key: "find", index: 0 });
    addLine(id(), key, at);
  };
  const button = (key: "guesses" | "given", label: string) => (
    <button class="solve-add" onClick={(e) => (e.stopPropagation(), add(key))}>
      {label}
    </button>
  );
  const left = createMemo(() => unsolved(lines(props.r, "guesses"), String(props.r.find ?? "")).slice(0, 3), [], {
    equals: (a, b) => a.join() === b.join(),
  });
  return (
    <Show when={shown()}>
      <div
        class="solve-tools"
        onPointerDown={(e) => (e.preventDefault(), e.stopPropagation())}
        onClick={(e) => e.stopPropagation()}
        onDblClick={(e) => e.stopPropagation()}
      >
        {button("guesses", t("solve.addGuess"))}
        {button("given", t("solve.addConstraint"))}
        <For each={left()}>
          {(name) => (
            <button class="solve-add" onClick={(e) => (e.stopPropagation(), addUnknown(id(), name))}>
              {t("solve.addUnknown", { name })}
            </button>
          )}
        </For>
      </div>
    </Show>
  );
}

export function SolveBody(props: { r: Region }) {
  const r = () => props.r;
  const editing = () => state.editing === r().id;
  let frame!: HTMLDivElement;
  /** The line at a height of the window, or the nearest: the whole width of the block is its lines'. */
  const lineAt = (y: number): LineRef | undefined => {
    const off = (el: Element) => {
      const b = el.getBoundingClientRect();
      return Math.max(b.top - y, y - b.bottom, 0);
    };
    const drawn = [...frame.querySelectorAll<HTMLElement>("[data-line]")];
    const near = drawn.reduce<HTMLElement | null>((a, el) => (a && off(a) <= off(el) ? a : el), null);
    return order(r()).find((l) => lineId(r().id, l) === near?.dataset.line);
  };
  // editing started from outside (a double-click on the frame, Enter on the selected block):
  // the line under the click, else the first constraint
  createEffect(
    on(editing, (now) => {
      if (!now || active()?.id === r().id) return;
      const all = order(r());
      const picked = editClickPoint && lineAt(editClickPoint[1]);
      setActive({ id: r().id, ...(picked || (all.find((l) => l.key === "given") ?? all[0])) });
    }),
  );
  // the names at the end of the last line's call: `minimize(b*h, b, h)` has what it makes least first
  const unknowns = () => /[(,]\s*((?:[\p{L}_][^\s(),]*\s*,\s*)*[\p{L}_][^\s(),]*)\s*\)\s*$/u.exec(named())?.[1] ?? "";
  const named = () => String(r().find ?? "").replace(/(m(?:in|ax)imi[sz]e\()\s*[\p{L}_][^\s(),]*\s*,/iu, "$1");
  // said once the block is evaluated: the solution, or why there is none
  const status = () => (editing() ? "" : solveWords(r().id));
  return (
    <div
      ref={frame}
      class="solve-block"
      classList={{ open: editing() }}
      role="group"
      // while the block is edited, a click moves between its lines without leaving the edit; what
      // the open line's own editor takes doesn't come here
      onPointerDown={(e) => {
        if (!editing()) return;
        e.preventDefault();
        e.stopPropagation();
      }}
      onClick={(e) => {
        if (!editing() || (e.target as Element).closest(".solve-line.editing .m, input")) return;
        e.stopPropagation();
        const l = lineAt(e.clientY);
        if (!l) return;
        if (isActive(r().id, l)) mathCaretTo(e.clientX, e.clientY);
        else goTo(r().id, l, [e.clientX, e.clientY]);
      }}
      onDblClick={(e) => {
        e.stopPropagation();
        const l = lineAt(e.clientY);
        if (!editing() && l) editLine(r().id, l, [e.clientX, e.clientY]);
      }}
      onContextMenu={(e) => {
        const l = lineAt(e.clientY);
        menuLine = l ? { id: r().id, ...l } : null;
      }}
      aria-label={unknowns() ? t("solve.blockFor", { unknowns: unknowns() }) : t("solve.block")}
    >
      <Index each={lines(r(), "guesses")}>
        {(text, index) => <Line r={r()} at={{ key: "guesses", index }} text={text()} />}
      </Index>
      {/* printed: the document's word, not the interface's (#11, phase 2) */}
      <Show when={docWord("given")}>
        <div class="solve-given" aria-hidden="true">
          {docWord("given")}
        </div>
      </Show>
      <Index each={lines(r(), "given")}>
        {(text, index) => <Line r={r()} at={{ key: "given", index }} text={text()} />}
      </Index>
      <Line r={r()} at={{ key: "find", index: 0 }} text={String(r().find ?? "")} />
      <div class="sr-only" aria-live="polite">
        {status()}
      </div>
      <Tools r={r()} />
    </div>
  );
}
