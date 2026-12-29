// Edit ▸ Find (⌘F): search math, text, notes, captions and area titles, and the results shown on
// the page; replace in place, in what was typed only.
import { createMemo, createRoot, createSignal } from "solid-js";
import { pickedOption } from "./cells";
import { prettyValue } from "./math";
import { escapeText } from "./djotText";
import { findDraft, layout, localized, mutate, revealRegion, state } from "./store";
import type { Localized, Region } from "./types";

export const [findOpen, setFindOpen] = createSignal(false);
export const [replaceOpen, setReplaceOpen] = createSignal(false);
export const [query, setQuery] = createSignal("");
export const [replacement, setReplacement] = createSignal("");
/** Looking ignores capitals; replacing minds them, as `m` and `M` are two variables. Aa has the last word. */
const [caseChosen, setMatchCase] = createSignal<boolean | null>(null);
export const matchCase = () => caseChosen() ?? replaceOpen();
export { setMatchCase };
export const [wholeWord, setWholeWord] = createSignal(false);

const WORD = "[\\p{L}\\p{N}_′″‴]";

function pattern(): RegExp | null {
  const q = query();
  if (!q) return null;
  const esc = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(wholeWord() ? `(?<!${WORD})${esc}(?!${WORD})` : esc, matchCase() ? "gu" : "giu");
}

/** What a reader sees of a Djot paragraph: no attribute blocks, no escapes. */
const plain = (djot: string) => djot.replace(/\{[^}\n]*\}/g, "").replace(/\\(.)/g, "$1");

function searchable(r: Region, lang?: string): string[] {
  const out = [r.expr, r.note, r.find, localized(r.title, lang), localized(r.caption?.text, lang)];
  if (Array.isArray(r.guesses)) out.push(...r.guesses);
  if (Array.isArray(r.given)) out.push(...r.given);
  if (Array.isArray(r.rows)) for (const row of r.rows) out.push(...row);
  if (r.kind === "text") out.push(plain(localized(r.text, lang)));
  return out.filter((s): s is string => !!s);
}

/**
 * What the engine shows for a region: a result after `=`, the values a solve block finds, the
 * worked-out cells of a table, as the page writes them (`123.11 kN·m`). Find matches them, so a
 * number read on the page can be looked for (#155); Replace never touches them.
 */
function shown(r: Region): string[] {
  const out: string[] = [];
  const result = (text: string | null | undefined) => text && out.push(prettyValue(text));
  if (r.show) result(state.views[r.id]?.resultText);
  if (r.kind === "solve") result(state.views[`${r.id}:f`]?.resultText);
  // a choice: the option picked, as the page shows it
  const choice = r.kind === "choice" ? state.views[r.id]?.choice : undefined;
  if (choice && choice.selected !== null) result(choice.options[choice.selected]?.key);
  // math and choices in a table's cells
  if (r.kind === "table")
    for (let n = 0, v; (v = state.views[`${r.id}:m${n}`]); n++) result(pickedOption(v)?.key ?? v.resultText);
  for (const row of state.views[r.id]?.cells ?? []) for (const cell of row) if (cell.formula) result(cell.text);
  return out;
}

export interface Hit {
  id: string;
  count: number;
}

export const hits = createRoot(() =>
  createMemo<Hit[]>(() => {
    const re = pattern();
    if (!re || !findOpen()) return [];
    const lang = state.doc.meta?.lang;
    const out: Hit[] = [];
    for (const p of layout().list) {
      const count = [...searchable(p.region, lang), ...shown(p.region)].reduce(
        (n, s) => n + (s.match(re)?.length ?? 0),
        0,
      );
      if (count) out.push({ id: p.region.id, count });
    }
    return out;
  }),
);

export const hitIds = createRoot(() => createMemo(() => new Set(hits().map((h) => h.id))));
export const occurrences = () => hits().reduce((n, h) => n + h.count, 0);
/** Index of the selected region among the hits, or -1. */
export const currentHit = () => hits().findIndex((h) => h.id === state.selection[0]);

export function openFind(withReplace = false) {
  setFindOpen(true);
  if (withReplace) setReplaceOpen(true);
  queueMicrotask(() => {
    const input = document.querySelector<HTMLInputElement>(".findbar input");
    input?.focus();
    input?.select();
  });
}

export function findStep(dir: 1 | -1) {
  const list = hits();
  if (!list.length) return;
  const i = currentHit();
  const next = i < 0 ? (dir > 0 ? 0 : list.length - 1) : (i + dir + list.length) % list.length;
  revealRegion(list[next].id);
}

function replaceIn(r: Region, re: RegExp): number {
  let n = 0;
  const swap = (s: string) =>
    s.replace(re, () => {
      n++;
      return replacement();
    });
  // Djot source: leave attribute blocks alone and escape what is put in; a match split by
  // markup isn't replaced, which is also what a reader would expect
  const swapDjot = (s: string) =>
    s
      .split(/(\{[^}\n]*\})/)
      .map((part, i) => (i % 2 ? part : part.replace(re, () => (n++, escapeText(replacement())))))
      .join("");
  const each = (v: Localized, fn: (s: string) => string): Localized =>
    typeof v === "string" ? fn(v) : Object.fromEntries(Object.entries(v).map(([k, s]) => [k, fn(s)]));
  if (r.expr) r.expr = swap(r.expr);
  if (r.note) r.note = swap(r.note);
  if (r.find) r.find = swap(r.find);
  if (Array.isArray(r.guesses)) r.guesses = r.guesses.map(swap);
  if (Array.isArray(r.given)) r.given = r.given.map(swap);
  if (Array.isArray(r.rows)) r.rows = r.rows.map((row) => row.map(swap));
  if (r.title) r.title = each(r.title, swap);
  if (r.caption) r.caption.text = each(r.caption.text, swap);
  if (r.kind === "text" && r.text) r.text = each(r.text, swapDjot);
  return n;
}

/** Replace in the given regions (one undo step); returns how many were replaced. */
export function replaceHits(ids: string[]): number {
  const re = pattern();
  if (!re || !ids.length) return 0;
  let n = 0;
  mutate((d) => {
    for (const id of ids) {
      const r = findDraft(d, id);
      if (r) n += replaceIn(r, re);
    }
  });
  return n;
}
