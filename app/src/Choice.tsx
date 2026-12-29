// Choice regions (#166, docs/02-file-format.md §4.12): a variable the reader picks from a list,
// drawn `sec ≔ [W310×52 ▾]`. The engine lists the options and defines the variable
// (quire-eval `choice.rs`); this file draws the choice on the page, opens its list (type to
// filter, ↑↓ and Enter to pick, Esc to close) and keeps the pick in the file as `value`.
import { fold as foldText } from "./fold";
import { createEffect, createMemo, createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { announce, pointerMoved } from "./a11y";
import { definedIn, mathCell, optionHtml, readChoice, replaceMath, writeChoice } from "./cells";
import { choiceWords } from "./describe";
import { focusCanvas } from "./Canvas";
import { esc, nameHtml, prettyValue } from "./math";
import {
  contentBottom,
  layout,
  LINE,
  snap,
  state,
  setState,
  updateRegion,
  insertRegion,
  commitEditing,
  underRegion,
} from "./store";
import { phone } from "./phone";
import { askRename, renamable } from "./rename";
import type { ChoiceOptionView, Expr, Region } from "./types";
import { t } from "./i18n";
import { engineText } from "./i18n/engine";

/** The choice whose list is open: its region's id, or `<table>:m<n>` for one in a table's cell. */
const [openId, setOpenId] = createSignal<string | null>(null);
export const choiceOpen = openId;

/** A choice just made on the line being typed (ChoiceSource.tsx): its first pick is part of making it. */
let fresh: { id: string; back: () => void } | null = null;
export const setFresh = (f: typeof fresh) => (fresh = f);

/** Opens the panel that says where the options come from (ChoiceSource.tsx, which imports this file). */
let changeSource: (id: string) => void = () => {};
export const setSourceChanger = (open: typeof changeSource) => (changeSource = open);

/** Another name for choice `id`, everywhere it is used (F2, or a click on its name); one without a name is asked for it. */
export function nameChoice(id: string) {
  closeChoice(false);
  setState({ selection: [id], caret: null });
  if (renamable(holderOf(id))) askRename(id);
  else changeSource(id);
}

/** The most columns of a table the list shows beside each option. */
const MAX_COLUMNS = 6;

const nameOf = (r: Region) => String(r.name ?? "").trim();

/** The region a choice is in: its own, or the table whose cell holds it. */
const holderOf = (id: string): Region | undefined => layout().byId.get(id.split(":")[0])?.region;

const choiceName = (id: string): string => {
  const r = holderOf(id);
  return r?.kind === "choice" ? nameOf(r) : definedIn(state.views[id]);
};

/** Open the list of choice `id` (click, Enter, Space or ⌥↓ on it). */
export function openChoice(id: string) {
  const r = holderOf(id);
  if (!r || !(r.kind === "choice" || state.views[id]?.choice) || state.printing) return;
  // a table being edited stays so, with the list over its cell
  if (state.editing !== r.id) {
    commitEditing();
    setState({ selection: [r.id], caret: null });
  }
  setOpenId(id);
}

export function closeChoice(refocus = true) {
  if (!openId()) return;
  setOpenId(null);
  fresh = null;
  if (!refocus) return;
  const table = document.querySelector<HTMLElement>(".region.editing .sheet-wrap");
  if (table) table.focus({ preventScroll: true });
  else focusCanvas();
}

/** Pick option `key` for choice `id`: one undo step; everything below works itself out again. */
export function pickChoice(id: string, key: string) {
  const r = holderOf(id);
  if (!r) return;
  const name = choiceName(id);
  if (r.kind === "choice") {
    if (r.value !== key) updateRegion(id, { value: key }, fresh?.id === id ? null : undefined);
  } else {
    const rows = r.rows as string[][];
    const at = mathCell(rows, Number(id.split(":m")[1]));
    if (!at) return;
    const was = rows[at.r][at.c];
    const next = replaceMath(was, at.k, (math) => {
      const c = readChoice(math);
      return c ? writeChoice({ ...c, value: key }) : math;
    });
    if (next !== was)
      updateRegion(r.id, (d) => {
        d.rows = rows.map((row, i) => (i === at.r ? row.map((cell, j) => (j === at.c ? next : cell)) : row));
      });
  }
  announce(t("choice.picked", { name, key }));
}

/** A table's cell as the list shows it: `52 'kg/'m` → `52 kg/m`, a string without its quotes. */
/** Drop the next click, if one comes soon and lands where the tap did: the one a browser sends after a tap already handled. */
function swallowClick(x: number, y: number) {
  const drop = (e: MouseEvent) => {
    // a click somewhere else is the user's own
    if (Math.hypot(e.clientX - x, e.clientY - y) > 30) return;
    window.removeEventListener("click", drop, { capture: true });
    e.stopPropagation();
    e.preventDefault();
  };
  window.addEventListener("click", drop, { capture: true });
  setTimeout(() => window.removeEventListener("click", drop, { capture: true }), 600);
}

function cellText(linear: string): string {
  const s = /^"((?:[^"\\]|\\.)*)"$/.exec(linear.trim());
  return s ? s[1].replace(/\\(.)/g, "$1") : prettyValue(linear);
}

/** For type-ahead: no case, accents or spaces, and `×` typed as `x`. */
const fold = (s: string) => foldText(s).replace(/×/g, "x").replace(/\s+/g, "");

/** The options that match what is typed, best first: those that start with it, then those that contain it, then rows with a cell that does. */
export function filterOptions(options: ChoiceOptionView[], query: string): number[] {
  const q = fold(query);
  if (!q) return options.map((_, i) => i);
  const ranked: [number, number][] = [];
  options.forEach((o, i) => {
    const key = fold(o.key);
    const rank = key.startsWith(q)
      ? 0
      : key.includes(q)
        ? 1
        : o.cells.some((c) => fold(cellText(c)).includes(q))
          ? 2
          : -1;
    if (rank >= 0) ranked.push([rank, i]);
  });
  return ranked.sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(([, i]) => i);
}

const headHtml = (name: string) => {
  return name ? nameHtml(name, "variable").replace(/<\/math>$/, "<mo>≔</mo></math>") : "";
};

/** A choice as its line in the Summary of Inputs: `name ≔` and the option picked, as it prints. */
export function choiceHtml(r: Region, id = r.id): string {
  const view = state.views[id];
  const c = view?.choice;
  return `${headHtml(choiceName(id))} ${optionHtml(c?.selected != null ? c.options[c.selected] : undefined, view?.units ?? [])}`;
}

/** The choice on the page: `name ≔` and the option picked in a field with a ▾. Printed, the field is plain text. */
export function ChoiceBody(props: { r: Region }) {
  const view = () => state.views[props.r.id];
  const choice = () => view()?.choice;
  const picked = () => {
    const c = choice();
    return c?.selected != null ? c.options[c.selected] : undefined;
  };
  const head = () => headHtml(nameOf(props.r));
  const open = () => openId() === props.r.id;
  return (
    <>
      <div class="choice-line">
        <span class="sr-only">{choiceWords(props.r.id)}</span>
        <Show
          when={head()}
          fallback={
            <span class="choice-name choice-unnamed" title={t("choice.rename")} aria-hidden="true">
              ?
            </span>
          }
        >
          <span class="m choice-name" title={t("choice.rename")} innerHTML={head()} aria-hidden="true" />
        </Show>
        <button
          type="button"
          class="choice-field"
          classList={{ open: open(), empty: !picked() }}
          role="combobox"
          tabIndex={-1}
          aria-haspopup="listbox"
          aria-expanded={open()}
          aria-controls={open() ? `choice-list-${props.r.id}` : undefined}
          aria-label={`${nameOf(props.r) || t("choice.choice")}: ${picked()?.key ?? t("choice.nothingChosen")}`}
          title={t("choice.choose")}
          onPointerDown={(e) => {
            if (e.button !== 0 || e.shiftKey) return;
            // the field is a control, not a handle: it opens the list instead of moving the region
            e.stopPropagation();
            e.preventDefault();
            if (open()) closeChoice();
            else openChoice(props.r.id);
          }}
        >
          <span class="choice-value" innerHTML={picked() ? optionHtml(picked(), view()?.units ?? []) : "—"} />
          <svg class="choice-caret" viewBox="0 0 10 6" aria-hidden="true">
            <path d="M1 1l4 4 4-4" />
          </svg>
        </button>
        <Show when={props.r.note}>
          <span class="note" innerHTML={state.report?.html[`${props.r.id}:note`] ?? ""} />
        </Show>
      </div>
      <Show when={view()?.error}>
        <div class="err">
          <span class="err-text">{engineText(view()!.error)}</span>
        </div>
      </Show>
    </>
  );
}

/** The open list, over the page under its field (mounted once, in App.tsx). */
export function ChoiceList() {
  return (
    <Show when={openId()} keyed>
      {(id) => <ListPanel id={id} />}
    </Show>
  );
}

function ListPanel(props: { id: string }) {
  let panel!: HTMLDivElement;
  let input!: HTMLInputElement;
  let list!: HTMLDivElement;
  const region = () => holderOf(props.id);
  // its field on the page: a choice's own, or the one in its cell (not a copy a split table draws)
  const FIELD = props.id.includes(":")
    ? `td[data-r] [data-choice="${props.id}"]`
    : `[data-region="${props.id}"] .choice-field`;
  const view = () => state.views[props.id];
  const options = () => view()?.choice?.options ?? [];
  const header = () => view()?.choice?.header ?? [];
  const keyCol = () => view()?.choice?.column ?? 0;
  const [query, setQuery] = createSignal("");
  const shown = createMemo(() => filterOptions(options(), query()));
  const start = () => Math.max(0, shown().indexOf(view()?.choice?.selected ?? 0));
  const [active, setActive] = createSignal(start());
  // the table's columns beside the option: the key column first, then the others in order
  const columns = createMemo(() => {
    const n = Math.max(header().length, ...options().map((o) => o.cells.length), 0);
    const rest = [...Array(n).keys()].filter((c) => c !== keyCol());
    return n > 1 ? rest.slice(0, MAX_COLUMNS - 1) : [];
  });
  // one width for the option column, so the table's columns line up under their titles
  const keyWidth = () => {
    const longest = Math.max(4, header()[keyCol()]?.length ?? 0, ...options().map((o) => o.key.length));
    return `${Math.min(220, Math.round(longest * 8 + 14))}px`;
  };
  // an option in words: its key, then each column shown with its title ("W310×52, A 6600 mm²")
  const spoken = (o: ChoiceOptionView) =>
    [o.key, ...columns().map((c) => `${header()[c] ?? ""} ${cellText(o.cells[c] ?? "")}`.trim())].join(", ");
  const optionId = (i: number) => `choice-${props.id.replace(":", "-")}-opt-${i}`;
  const close = () => closeChoice();
  const pick = (i: number | undefined) => {
    const o = i === undefined ? undefined : options()[i];
    const made = fresh?.id === props.id;
    if (o) pickChoice(props.id, o.key);
    close();
    // the line is done: on to the next, as after Enter
    if (o && made) underRegion(props.id);
  };

  /** The row after the options, for another table or list: not in a cell, a new choice or on a phone. */
  const more = !props.id.includes(":") && fresh?.id !== props.id && !phone();
  const toSource = () => {
    closeChoice(false);
    changeSource(props.id);
  };
  /** The rows past the options, reached with ↓ after the last one. */
  const extras = more
    ? [
        { id: "choice-rename", label: t("choice.rename"), key: "F2", run: () => nameChoice(props.id) },
        { id: "choice-more", label: t("choice.changeSource"), key: "", run: toSource },
      ]
    : [];
  /** The extra row the keyboard is on, if any. */
  const extra = () => (shown().length || !query() ? extras[active() - shown().length] : undefined);

  // place it under the field, or above it when there's no room below; keep it in the window
  const place = () => {
    const field = document.querySelector<HTMLElement>(FIELD);
    if (!field || !panel) return;
    const f = field.getBoundingClientRect();
    const p = panel.getBoundingClientRect();
    const below = window.innerHeight - f.bottom - 12;
    const top = below >= Math.min(p.height, 220) || f.top < below ? f.bottom + 4 : f.top - p.height - 4;
    panel.style.left = `${Math.max(8, Math.min(f.left - 4, window.innerWidth - p.width - 8))}px`;
    panel.style.top = `${Math.max(8, top)}px`;
    panel.style.minWidth = `${Math.max(180, f.width + 8)}px`;
  };

  createEffect(() => {
    void shown();
    setActive((a) => Math.min(a, Math.max(0, shown().length - (more ? 0 : 1))));
    queueMicrotask(place);
  });
  createEffect(() => {
    const el = list?.querySelector<HTMLElement>(`#${CSS.escape(optionId(shown()[active()] ?? -1))}`);
    el?.scrollIntoView({ block: "nearest" });
  });
  // the region went away (undo, delete) or the page is printed: nothing to choose from
  createEffect(() => {
    if (!region() || state.printing || (props.id.includes(":") && view() && !view()!.choice)) closeChoice(false);
  });
  // a cell's field is drawn as markup: it says here that its list is open
  createEffect(() => {
    if (!props.id.includes(":")) return;
    void view();
    const mark = (open: boolean) => {
      const field = document.querySelector<HTMLElement>(FIELD);
      field?.classList.toggle("open", open);
      field?.setAttribute("aria-expanded", String(open));
    };
    queueMicrotask(() => openId() === props.id && mark(true));
    onCleanup(() => mark(false));
  });

  /** The choice itself can't list its options (told from the error of the line it was a moment ago). */
  const failed = () => !!view()?.error && !!view()?.choice;

  // a choice just made: its options come a moment later, and keys pressed meanwhile wait for them
  let waiting: string[] = [];
  createEffect(() => {
    if (!options().length || !waiting.length) return;
    const keys = waiting;
    waiting = [];
    queueMicrotask(() => {
      let at = active();
      for (const k of keys) {
        if (k === "Enter") return pick(shown()[at]);
        at = Math.max(0, Math.min(shown().length - 1, at + (k === "ArrowDown" ? 1 : -1)));
        setActive(at);
      }
    });
  });

  const onKey = (e: KeyboardEvent) => {
    // (until then the view is still the unfinished line's, with its error)
    if (fresh?.id === props.id && !options().length && !failed() && /^(Enter|ArrowDown|ArrowUp)$/.test(e.key)) {
      e.preventDefault();
      waiting.push(e.key);
      return;
    }
    const n = shown().length;
    if (e.key === "F2" && extras.length) {
      e.preventDefault();
      return nameChoice(props.id);
    }
    if (e.key === "ArrowDown" && !e.altKey && extras.length && active() >= n - 1) {
      e.preventDefault();
      return void setActive(Math.min(n + extras.length - 1, active() + 1));
    }
    if (e.key === "ArrowUp" && !e.altKey && active() > n) {
      e.preventDefault();
      return void setActive(active() - 1);
    }
    if (e.key === "Enter" && extra()) {
      e.preventDefault();
      return extra()!.run();
    }
    const move = (to: number) => {
      e.preventDefault();
      if (n) setActive(Math.max(0, Math.min(n - 1, to)));
    };
    switch (e.key) {
      case "ArrowDown":
        if (e.altKey) return move(active());
        return move(active() + 1);
      case "ArrowUp":
        // ⌥↑ picks the option and closes, as a select does
        if (e.altKey) {
          e.preventDefault();
          return pick(shown()[active()]);
        }
        return move(active() - 1);
      case "PageDown":
        return move(active() + 8);
      case "PageUp":
        return move(active() - 8);
      case "Home":
        if (query()) return;
        return move(0);
      case "End":
        if (query()) return;
        return move(n - 1);
      case "Enter":
        e.preventDefault();
        return pick(shown()[active()]);
      case "Escape":
        e.preventDefault();
        e.stopPropagation();
        if (fresh?.id === props.id) {
          const { back } = fresh;
          closeChoice(false);
          return back();
        }
        return close();
      case "Tab":
        e.preventDefault();
        return close();
    }
  };
  const onDown = (e: PointerEvent) => {
    if (panel.contains(e.target as Node)) return;
    // a click on its own field closes it there (ChoiceBody)
    if ((e.target as Element).closest?.(FIELD)) return;
    closeChoice(false);
  };
  onMount(() => {
    place();
    input.focus({ preventScroll: true });
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("resize", place);
  });
  onCleanup(() => {
    window.removeEventListener("pointerdown", onDown, true);
    window.removeEventListener("resize", place);
  });

  const name = () => (region() ? choiceName(props.id) : "");
  const units = () => view()?.units ?? [];
  const cellHtml = (o: ChoiceOptionView, c: number) => esc(cellText(o.cells[c] ?? ""));
  const keyHtml = (o: ChoiceOptionView) => {
    // a string's match is marked; math is drawn as it is
    const label: Expr | null = o.label;
    if (label && label.t !== "Str") return optionHtml(o, units());
    const text = o.key;
    const q = query().replace(/\s+/g, "").toLowerCase().replace(/×/g, "x");
    const at = q ? text.toLowerCase().replace(/×/g, "x").indexOf(q) : -1;
    if (at < 0) return esc(text);
    const end = at + q.length;
    return `${esc(text.slice(0, at))}<mark>${esc(text.slice(at, end))}</mark>${esc(text.slice(end))}`;
  };

  return (
    <Portal>
      <div
        ref={panel}
        class="choice-list"
        style={{ "--choice-key": keyWidth() }}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <div class="choice-search">
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <circle cx="7" cy="7" r="4.5" />
            <path d="M10.5 10.5L14 14" />
          </svg>
          <input
            ref={input}
            role="combobox"
            aria-label={t("choice.chooseName", { name: name() })}
            aria-expanded="true"
            aria-autocomplete="list"
            aria-controls={`choice-list-${props.id}`}
            aria-activedescendant={active() < shown().length ? optionId(shown()[active()]) : extra()?.id}
            placeholder={
              options().length > 8 ? t("choice.filterOptions", { count: options().length }) : t("choice.filter")
            }
            spellcheck={false}
            autocomplete="off"
            value={query()}
            onInput={(e) => {
              setQuery(e.currentTarget.value);
              setActive(0);
            }}
            onKeyDown={onKey}
          />
        </div>
        <Show when={columns().length && header().length}>
          <div class="choice-row choice-head" aria-hidden="true">
            <span class="choice-check" />
            <span class="choice-key">{header()[keyCol()] ?? ""}</span>
            <For each={columns()}>{(c) => <span class="choice-cell">{header()[c] ?? ""}</span>}</For>
          </div>
        </Show>
        <div
          ref={list}
          class="choice-options"
          id={`choice-list-${props.id}`}
          role="listbox"
          aria-label={name() || t("choice.choice")}
        >
          <For
            each={shown()}
            fallback={<div class="choice-none">{options().length ? t("choice.noMatch") : t("choice.noOptions")}</div>}
          >
            {(i, k) => {
              const o = () => options()[i];
              const selected = () => view()?.choice?.selected === i;
              return (
                <div
                  id={optionId(i)}
                  class="choice-row choice-option"
                  classList={{ on: active() === k(), picked: selected() }}
                  role="option"
                  aria-selected={selected()}
                  aria-label={spoken(o())}
                  onPointerMove={() => pointerMoved() && setActive(k())}
                  onPointerUp={(e) => {
                    // a finger picks as it lifts; the click the browser may send after it is
                    // dropped, so it can't land on the page under the closed list
                    if (e.pointerType !== "touch") return;
                    swallowClick(e.clientX, e.clientY);
                    pick(i);
                  }}
                  onClick={() => pick(i)}
                >
                  <span class="choice-check" aria-hidden="true">
                    {selected() ? "✓" : ""}
                  </span>
                  <span class="choice-key" innerHTML={keyHtml(o())} />
                  <For each={columns()}>{(c) => <span class="choice-cell" innerHTML={cellHtml(o(), c)} />}</For>
                </div>
              );
            }}
          </For>
        </div>
        <Show when={extras.length}>
          <div class="choice-extras">
            <For each={extras}>
              {(x, k) => (
                <button
                  type="button"
                  id={x.id}
                  class="choice-row choice-option choice-more"
                  classList={{ on: extra() === x }}
                  tabIndex={-1}
                  onPointerMove={() => pointerMoved() && setActive(shown().length + k())}
                  onClick={x.run}
                >
                  {x.label}
                  <Show when={x.key}>
                    <kbd>{x.key}</kbd>
                  </Show>
                </button>
              )}
            </For>
          </div>
        </Show>
      </div>
    </Portal>
  );
}

/**
 * Insert ▸ Choice: from the nearest named table above the insertion point (else any), or a short
 * written list to edit in the Inspector.
 */
export function insertChoice() {
  commitEditing();
  const at: [number, number] = state.caret ?? [36, snap(contentBottom() + LINE)];
  const tables = layout()
    .list.filter((p) => p.region.kind === "table" && Array.isArray(p.region.rows) && String(p.region.name ?? "").trim())
    .map((p) => ({ name: String(p.region.name).trim(), y: p.y }));
  const above = tables.filter((t) => t.y < at[1]);
  const table = above[above.length - 1] ?? tables[0];
  const id = insertRegion(
    table
      ? { kind: "choice", at, name: "sel", source: table.name }
      : { kind: "choice", at, name: "d", options: ["10 mm", "12 mm", "16 mm", "20 mm"] },
  );
  announce(table ? t("choice.insertedFromTable", { table: table.name }) : t("choice.inserted"));
  return id;
}
