// `k := \choice`: a line of math becomes a choice (Choice.tsx) without leaving the keyboard. A panel
// under the line asks where the options come from, a table above or a list written there, and the
// table's own list then opens to pick one. Esc at any point goes back to the line as it was typed.
import { createMemo, createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { announce, pointerMoved } from "./a11y";
import { openChoice, setFresh, setSourceChanger } from "./Choice";
import { evaluationOrder } from "./evalKey";
import { ownKeys } from "./fieldKeys";
import { fold } from "./fold";
import { t } from "./i18n";
import {
  commitEditing,
  definedNames,
  flash,
  insertRegion,
  lastUndoStep,
  layout,
  setState,
  startEditing,
  state,
  underRegion,
  updateRegion,
} from "./store";
import { isSheet } from "./TableEditor";
import type { Region } from "./types";

const NAME = /^[\p{L}_][\p{L}\p{N}_.′″‴]*$/u;

interface Making {
  /** The line, or null when nothing was on it: the choice is then a new region at `at`. */
  id: string | null;
  at: [number, number];
  /** Where the panel opens (window px). */
  rect: { left: number; top: number; bottom: number };
  name: string;
  /** What the line gave already: `16 mm` is the first option of a written list. */
  given: string;
  /** Another source for a choice that is there, not a new one. */
  change?: boolean;
  /** Its undo step is already taken (the end of the line's edit took it). */
  joined: boolean;
}

const regionById = (id: string): Region | undefined => layout().byId.get(id)?.region;

const [making, setMaking] = createSignal<Making | null>(null);

/** Whether the line a choice is being made on is in error meanwhile: it isn't wrong yet, only not finished. */
export const unfinishedChoice = () => {
  const id = making()?.id;
  return !!id && !!state.views[id]?.error;
};

const rectOf = (id: string) => {
  const r = document.querySelector(`[data-region="${CSS.escape(id)}"]`)?.getBoundingClientRect();
  return { left: r?.left ?? 80, top: r?.top ?? 80, bottom: r?.bottom ?? 110 };
};

/** `k := 16 mm` as its name and what it gives; null when the line can't become a choice. */
export function readLine(expr: string): { name: string; given: string } | null {
  const text = expr.trim();
  if (!text) return { name: "", given: "" };
  const m = /^([^:≔≡]*?)\s*(?::=|≔)\s*([^]*)$/u.exec(text);
  const name = (m ? m[1] : text).trim();
  if (!NAME.test(name)) return null;
  const given = (m?.[2] ?? "").trim();
  return { name, given: given === "?" ? "" : given };
}

/** The options as typed, `10 mm; 12 mm`: a decimal comma is a point, and a word is a text. */
export function readOptions(text: string, defined: Set<string> = new Set()): string[] {
  return text
    .split(/[;\n]/)
    .map((o) => o.trim())
    .filter(Boolean)
    .map((o) => {
      // `1,500` may be one and a half or fifteen hundred: left as typed, the engine asks for a point
      const thousands = /^[-+−]?[1-9]\d{0,2},\d{3}(?!\d)/.test(o);
      if (/^[-+−]?\d+,\d+(?![\d.,])/.test(o) && !thousands && !/[(\[]/.test(o)) return o.replace(",", ".");
      const names = o.match(/[\p{L}_][\p{L}\p{N}_.′″‴]*/gu) ?? [];
      const word = /^[\p{L}_]/u.test(o) && !/["([]/.test(o) && !names.some((n) => defined.has(n) || /^(pi|π)$/.test(n));
      return word ? JSON.stringify(o) : o;
    });
}

/** `\choice` on the line being typed. */
export function choiceHere() {
  const r = state.editing ? regionById(state.editing) : undefined;
  if (r?.kind !== "math") return;
  const line = readLine(r.expr ?? "");
  if (!line) return flash(t("choice.needsName"));
  const before = lastUndoStep();
  const rect = rectOf(r.id);
  const at: [number, number] = [r.at[0], r.at[1]];
  // an empty line goes when its edit ends
  const id = line.name ? r.id : null;
  commitEditing();
  setState({ selection: id ? [id] : [], caret: id ? null : at });
  setMaking({ id, at, rect, ...line, joined: before !== lastUndoStep() });
}

/** Another source for a choice on the page. */
export function changeSource(id: string) {
  const r = regionById(id);
  if (r?.kind !== "choice") return;
  const options = Array.isArray(r.options) ? (r.options as string[]).join("; ") : "";
  setState({ selection: [id], caret: null });
  setMaking({
    id,
    at: [r.at[0], r.at[1]],
    rect: rectOf(id),
    name: String(r.name ?? ""),
    given: options,
    change: true,
    joined: false,
  });
}

setSourceChanger(changeSource);

/** The tables worked out before the choice: those with a name first, the nearest of them on top. */
function tablesAbove(m: Making): Region[] {
  const named = (r: Region) => (String(r.name ?? "").trim() ? 0 : 1);
  return before(m).sort((a, b) => named(a) - named(b));
}

function before(m: Making): Region[] {
  const order = evaluationOrder(state.doc.regions);
  if (m.id)
    return order
      .slice(
        0,
        order.findIndex((r) => r.id === m.id),
      )
      .filter(isSheet)
      .reverse();
  return layout()
    .list.filter((p) => isSheet(p.region) && p.y < m.at[1])
    .map((p) => p.region)
    .reverse();
}

/** The panel, over the page under the line (mounted once, in App.tsx). */
export function ChoiceSource() {
  return (
    <Show when={making()} keyed>
      {(m) => <Panel m={m} />}
    </Show>
  );
}

type Step = "name" | "source" | "options" | "tableName";

function Panel(props: { m: Making }) {
  let panel!: HTMLDivElement;
  let input!: HTMLInputElement;
  const m = props.m;
  const tables = tablesAbove(m);
  const first = (): Step => (tables.length && !m.given ? "source" : "options");
  const [name, setName] = createSignal(m.name);
  const [step, setStep] = createSignal<Step>(m.name ? (m.change && tables.length ? "source" : first()) : "name");
  const [text, setText] = createSignal(step() === "options" ? m.given : "");
  const [active, setActive] = createSignal(0);
  const [wrong, setWrong] = createSignal("");
  let naming: Region | null = null;

  const titles = (r: Region) => {
    const rows = (r.rows as string[][]) ?? [];
    return (rows[0] ?? []).filter(Boolean).slice(0, 4).join(" · ");
  };
  const shown = createMemo(() => {
    const q = fold(text()).trim();
    return tables.filter((r) => !q || fold(`${r.name ?? ""} ${titles(r)}`).includes(q));
  });
  const written = createMemo(() => readOptions(text(), definedNames()));
  /** The last row writes the options: what is typed, once it is no table's name. */
  const rows = () => shown().length + 1;

  const go = (to: Step, value = "") => {
    setStep(to);
    setText(value);
    setActive(0);
    setWrong("");
    input.focus({ preventScroll: true });
    input.select();
    announce(label());
  };
  const label = () =>
    ({
      name: t("choice.nameIt"),
      source: t("choice.from"),
      options: t("choice.writeOptions"),
      tableName: t("choice.nameTable"),
    })[step()];
  const hint = () =>
    ({
      name: "k",
      source: t("choice.fromHint"),
      options: "10 mm; 12 mm; 16 mm",
      tableName: t("choice.nameTableHint"),
    })[step()];

  let taken = m.joined;
  /** All of it is one undo step: the first change takes it, unless the line's edit did. */
  const once = () => {
    const kind = taken ? null : undefined;
    taken = true;
    return kind;
  };

  const make = (from: { source: string } | { options: string[] }) => {
    const parts = "source" in from ? { source: from.source } : { options: from.options };
    let id = m.id;
    if (id)
      updateRegion(
        id,
        (r) => {
          const own = r as Record<string, unknown>;
          for (const k of ["expr", "show", "display", "control", "source", "options", "column", "value"]) delete own[k];
          Object.assign(own, { kind: "choice", name: name(), ...parts });
        },
        once(),
      );
    else {
      const region = { kind: "choice", at: m.at, name: name(), ...parts };
      id = insertRegion(region as Omit<Region, "id">);
    }
    setMaking(null);
    if ("source" in from) {
      if (!m.change) setFresh({ id, back: () => backToLine(id!) });
      openChoice(id);
    } else {
      announce(t("choice.made", { name: name(), count: from.options.length }));
      if (from.options.length < 2) return void underRegion(id);
      // Esc keeps the options just written, with the first of them chosen, and goes on below
      if (!m.change) setFresh({ id, back: () => underRegion(id!) });
      openChoice(id);
    }
  };

  /** Esc in the list of a choice just made: the line again, to go on typing. */
  const backToLine = (id: string) => {
    updateRegion(
      id,
      (r) => {
        const own = r as Record<string, unknown>;
        for (const k of ["name", "source", "options", "value"]) delete own[k];
        Object.assign(own, { kind: "math", expr: `${name()} := ` });
      },
      null,
    );
    startEditing(id);
  };

  const cancel = () => {
    setMaking(null);
    if (m.change && m.id) return openChoice(m.id);
    if (m.id) return startEditing(m.id);
    setState({ selection: [], caret: m.at });
    focusSink();
  };
  const focusSink = () => document.querySelector<HTMLElement>(".key-sink")?.focus({ preventScroll: true });

  const useTable = (r: Region) => {
    const source = String(r.name ?? "").trim();
    if (source) return make({ source });
    naming = r;
    go("tableName");
  };

  const enter = () => {
    const typed = text().trim();
    switch (step()) {
      case "name":
        if (!NAME.test(typed)) return setWrong(t("choice.badName"));
        setName(typed);
        return go(first());
      case "tableName":
        if (!NAME.test(typed)) return setWrong(t("choice.badName"));
        if (definedNames().has(typed) || typed === name()) return setWrong(t("choice.nameTaken", { name: typed }));
        // without a line of its own the choice is a step after this one
        updateRegion(naming!.id, { name: typed }, m.id ? once() : undefined);
        return make({ source: typed });
      case "source": {
        const table = shown()[active()];
        if (table) return useTable(table);
        if (!typed) return go("options", m.given);
      }
      // falls through: options typed where a table's name goes
      case "options":
        if (!written().length) return setWrong(t("choice.noneWritten"));
        return make({ options: written() });
    }
  };

  const onKey = (e: KeyboardEvent) => {
    ownKeys(e);
    if (e.isComposing) return;
    if (e.key === "Enter") {
      e.preventDefault();
      return enter();
    }
    if (e.key === "Escape") {
      e.preventDefault();
      return cancel();
    }
    if (e.key === "Tab") return e.preventDefault();
    if (step() === "source" && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      setActive((a) => Math.max(0, Math.min(rows() - 1, a + (e.key === "ArrowDown" ? 1 : -1))));
    }
  };
  const onDown = (e: PointerEvent) => {
    if (!panel.contains(e.target as Node)) setMaking(null);
  };
  onMount(() => {
    // the line is not finished: its error waits until it is left so
    document.body.classList.add("choosing-source");
    const p = panel.getBoundingClientRect();
    const below = window.innerHeight - m.rect.bottom - 12;
    const top = below >= 220 || m.rect.top < below ? m.rect.bottom + 4 : m.rect.top - p.height - 4;
    panel.style.left = `${Math.max(8, Math.min(m.rect.left, window.innerWidth - p.width - 8))}px`;
    panel.style.top = `${Math.max(8, top)}px`;
    input.focus({ preventScroll: true });
    input.select();
    window.addEventListener("pointerdown", onDown, true);
  });
  onCleanup(() => {
    document.body.classList.remove("choosing-source");
    window.removeEventListener("pointerdown", onDown, true);
  });

  const preview = () =>
    written()
      .map((o) => o.replace(/^"|"$/g, ""))
      .join(" · ");
  const row = (i: number, key: string, detail: string, run: () => void) => (
    <div
      id={`choice-source-${i}`}
      class="choice-row choice-option"
      classList={{ on: active() === i }}
      role="option"
      aria-selected={active() === i}
      onPointerMove={() => pointerMoved() && setActive(i)}
      onClick={run}
    >
      <span class="choice-source-name">{key}</span>
      <span class="choice-source-about">{detail}</span>
    </div>
  );

  return (
    <Portal>
      <div ref={panel} class="choice-list choice-source" onPointerDown={(e) => e.stopPropagation()}>
        <div class="choice-source-title" aria-hidden="true">
          {label()}
        </div>
        <div class="choice-search">
          <input
            ref={input}
            aria-label={label()}
            aria-invalid={!!wrong()}
            role={step() === "source" ? "combobox" : undefined}
            aria-expanded={step() === "source" ? "true" : undefined}
            aria-controls={step() === "source" ? "choice-source-list" : undefined}
            aria-activedescendant={step() === "source" ? `choice-source-${active()}` : undefined}
            placeholder={hint()}
            spellcheck={false}
            autocomplete="off"
            value={text()}
            onInput={(e) => {
              setText(e.currentTarget.value);
              setActive(0);
              setWrong("");
            }}
            onKeyDown={onKey}
          />
        </div>
        <Show when={wrong()}>
          <div class="choice-none choice-wrong" role="alert">
            {wrong()}
          </div>
        </Show>
        <Show when={step() === "source"}>
          <div class="choice-options" id="choice-source-list" role="listbox" aria-label={label()}>
            <For each={shown()}>
              {(r, i) =>
                row(i(), String(r.name ?? "").trim() || t("choice.unnamedTable"), titles(r), () => useTable(r))
              }
            </For>
            {row(shown().length, t("choice.writeThem"), text().trim() ? preview() : "", () => {
              setActive(shown().length);
              enter();
            })}
          </div>
        </Show>
        <Show when={step() === "options"}>
          <div class="choice-none">{written().length ? preview() : t("choice.optionsHint")}</div>
        </Show>
      </div>
    </Portal>
  );
}
