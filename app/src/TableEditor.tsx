// Spreadsheet tables: cells hold text, values (12 kN) or formulas (=SUM(B2:B4)).
// The engine evaluates them (crates/quire-eval/src/sheet/); this is the grid you edit.
import type { MenuItems } from "./menu";
import { batch, createEffect, createMemo, createSignal, For, on, onCleanup, Show, untrack } from "solid-js";
import { esc, nameHtml, prettyValue } from "./math";
import { completions, hasUnknownSymbol, isTemplate, withSymbols } from "./symbols";
import { fillOnPage } from "./fields";
import {
  askingResult,
  type CellChoice,
  cellNumbers,
  cellParts,
  cellPartsHtml,
  cellPlain,
  fromTyped,
  mathBegun,
  meantAs,
  hasMark,
  isMarkedUp,
  type Mark,
  MARK_CHARS,
  onlyMath,
  readChoice,
  SHOWS,
  splitTypedUnit,
  toTyped,
  UNITS,
  withoutMark,
  withScript,
  withTypedUnit,
  writeChoice,
} from "./cells";
import { type CellDraft, cellEditor } from "./cellEditor";
import { asText, decimalComma, withDecimalComma } from "./csv";
import { completionKey, hideCompletions, type Item, openList, pickFirst, showCompletions } from "./Completion";
import { readDate, typedDate } from "./dates";
import { functionsFor, nameTyped, refGoesAt, withClosed, withOwnNames } from "./sheetFunctions";
import { isMac } from "./api";
import { defined, renamed } from "./rename";
import { shownUtilisation, utilisationLevel, utilisationText } from "./checks";
import { docWord } from "./labels";
import { closeChoice, openChoice } from "./Choice";
import { parseDisplay, type ResultDisplay } from "./resultDisplay";
import { bodySize, typeset } from "./typography";
import {
  type Borders,
  cellName,
  colIndex,
  colName,
  formatsOf,
  linesOf,
  lookOf,
  outline,
  pasteFormats,
  type Range,
  shiftFormats,
  SIDES,
  sortFormats,
  styleOf,
  tidy,
  withBorders,
  withStyle,
} from "./formats";
import { covered, expand, mergeAt, mergesOf, sameRange, shiftMerges, without, writeMerges } from "./merges";
import { HIGHLIGHTS, INKS } from "./colors";
import { dateFormat, formatLabel, givesDate, isDatePattern, numberFormats } from "./numberFormats";
import { languageTag } from "./pages";
import { prefs } from "./settings";
import { escapeHtml, tableFromHtml } from "./clipboard";
import { evaluationOrder } from "./evalKey";
import { knownPrimes, primesIn } from "./primes";
import {
  isDefined,
  commitEditing,
  contentBottom,
  cuts,
  flash,
  flashWarning,
  resultsPending,
  insertRegion,
  layout,
  type Placed,
  LINE,
  mutate,
  onCommitEditing,
  redo,
  setState,
  snap,
  startEditing,
  state,
  undo,
  updateRegion,
} from "./store";
import type { CellFormat, Region, UnitChoice } from "./types";
import { type Key, t as tr } from "./i18n";
import { engineText } from "./i18n/engine";

export interface Column {
  width?: number;
  align?: "left" | "center" | "right";
  unit?: string;
  decimals?: number;
}

/** The selection: (r, c) is the active cell, (r2, c2) the other corner of the range. */
interface Sel {
  r: number;
  c: number;
  r2: number;
  c2: number;
}

const [sel, setSel] = createSignal<Sel>({ r: 0, c: 0, r2: 0, c2: 0 });
/** Text of the cell being typed into, or null when only navigating. */
const [draft, setDraft] = createSignal<string | null>(null);
/** Typing over a cell (arrows commit and move) rather than editing it in place (F2, Enter). */
let typedOver = false;
/** The draft is a formula, written in the editor the page has, with the caret where it was opened. */
const [formula, setFormula] = createSignal<{ start: "end" | [number, number]; from?: string } | null>(null);
/** Taken back to text by an undo: it stays text. */
let keptText = false;
/** The formula being written as it was typed, while nothing else was done to it. */
let typedRaw: string | null = null;

// The cell being typed into has its own undo, as the math editor does: the browser keeps one
// history for the whole page, which a hidden field or another input can leave empty.
let draftSteps: string[] = [];
let draftAt = 0;

/** Remember what the cell holds now as a step (or start over when no cell is being typed in). */
function trackDraft(text: string | null) {
  if (text === null) {
    draftSteps = [];
    draftAt = 0;
  } else if (text !== draftSteps[draftAt]) {
    draftSteps = [...draftSteps.slice(0, draftAt + 1), text];
    draftAt = draftSteps.length - 1;
  }
}

/** Undo or redo one step in the cell input that has focus; false when none has. */
export function undoInCell(redo = false): boolean {
  const input = document.activeElement;
  if (!(input instanceof HTMLInputElement) || !input.classList.contains("cell-input") || draft() === null) return false;
  const to = draftAt + (redo ? 1 : -1);
  if (to < 0 || to >= draftSteps.length) return true;
  draftAt = to;
  setDraft(draftSteps[to]);
  input.value = draftSteps[to];
  input.setSelectionRange(input.value.length, input.value.length);
  return true;
}

export const activeCell = () => sel();

export const rowsOf = (r: Region): string[][] => (r.rows as string[][] | undefined) ?? [];
export const columnsOf = (r: Region): Column[] => (r.columns as Column[] | undefined) ?? [];
export const isSheet = (r: Region | undefined) => r?.kind === "table" && Array.isArray(r.rows);
const sizeOf = (r: Region): [number, number] => {
  const rows = rowsOf(r);
  return [rows.length, Math.max(0, ...rows.map((x) => x.length))];
};

// ---------------------------------------------------------------------------
// References
// ---------------------------------------------------------------------------

export { cellName, colName };

const CELL = String.raw`(\$?)([A-Z]{1,3})(\$?)([1-9]\d*)`;
// a reference (B2) or a range (B2:B4), not inside a name (M.B2) and not a function (LOG10();
// another table's (loads!B2:B4) is found whole, so that its last cell isn't taken for one of this table
const REF = new RegExp(
  String.raw`([\p{L}\p{N}_.]+\s*!\s*)?(?<![\p{L}\p{N}_.$])${CELL}(?:(\s*:\s*)${CELL})?(?![\p{L}\p{N}_(′″‴])`,
  "gu",
);

interface Ref {
  r: number;
  c: number;
  absR: boolean;
  absC: boolean;
}

const writeRef = (x: Ref, to: [number, number]) =>
  `${x.absC ? "$" : ""}${colName(to[1])}${x.absR ? "$" : ""}${to[0] + 1}`;

/** Go through the references of a formula, leaving quoted text alone; `fn` gives what to write. */
function mapRefs(formula: string, fn: (text: string, table: string, from: Ref, to?: Ref, sep?: string) => string) {
  return formula
    .split(/("(?:[^"]|"")*")/)
    .map((part, i) =>
      i % 2
        ? part
        : part.replace(REF, (text: string, table: string | undefined, ...g: (string | undefined)[]) => {
            const ref = (k: number): Ref | undefined =>
              g[k + 1]
                ? { r: Number(g[k + 3]) - 1, c: colIndex(g[k + 1]!), absR: g[k + 2] === "$", absC: g[k] === "$" }
                : undefined;
            return fn(text, table?.replace(/\s*!\s*$/, "") ?? "", ref(0)!, ref(5), g[4]);
          }),
    )
    .join("");
}

/** Whether a formula reads one of the cells: of its own table, or of the one named. */
export function readsCells(formula: string, cells: [number, number][], table = ""): boolean {
  let hit = false;
  mapRefs(formula, (text, of, a, b = a) => {
    hit ||=
      of === table &&
      cells.some(
        ([r, c]) =>
          r >= Math.min(a.r, b.r) && r <= Math.max(a.r, b.r) && c >= Math.min(a.c, b.c) && c <= Math.max(a.c, b.c),
      );
    return text;
  });
  return hit;
}

/**
 * Rows or columns inserted (delta > 0) or deleted (delta < 0) at `at`: references follow. A range
 * that loses an end closes on what is left of it; one deleted whole is an error. `table`: follow the
 * references to that one, in a formula of another table.
 */
export function shiftRefs(formula: string, axis: "row" | "col", at: number, delta: number, table = ""): string {
  const gone = (i: number) => delta < 0 && i >= at && i < at - delta;
  const move = (i: number) => (i < at ? i : i + delta);
  return mapRefs(formula, (text, read, a, b, sep) => {
    if (read !== table) return text;
    const prefix = table && `${table}!`;
    const of = (x: Ref) => (axis === "row" ? x.r : x.c);
    const put = (x: Ref, k: number) => writeRef(x, axis === "row" ? [k, x.c] : [x.r, k]);
    if (!b) return gone(of(a)) ? "#REF!" : prefix + put(a, move(of(a)));
    const [lo, hi] = of(a) <= of(b) ? [of(a), of(b)] : [of(b), of(a)];
    if (gone(lo) && gone(hi)) return "#REF!";
    const first = gone(lo) ? at : move(lo);
    const last = gone(hi) ? at - 1 : move(hi);
    return prefix + (of(a) <= of(b) ? put(a, first) + sep + put(b, last) : put(a, last) + sep + put(b, first));
  });
}

/**
 * Rows put in another order (`to`: where each one went, 0-based): a reference to a cell follows it.
 * A range keeps the rows it had when they are still together, in whatever order. When the sorting
 * parted them no range has them, so it stays as written, and `split` says so.
 */
export function sortRefs(formula: string, to: ReadonlyMap<number, number>, table = "") {
  let split = false;
  const at = (r: number) => to.get(r) ?? r;
  const last = Math.max(-1, ...to.keys(), ...to.values());
  const out = mapRefs(formula, (text, read, a, b, sep) => {
    if (read !== table) return text;
    const prefix = table && `${table}!`;
    if (!b) return prefix + writeRef(a, [at(a.r), a.c]);
    const [lo, hi] = [Math.min(a.r, b.r), Math.max(a.r, b.r)];
    let [first, end, count] = [Infinity, -1, 0];
    // rows past the last one sorted stay where they are
    for (let r = lo; r <= Math.min(hi, last); r++, count++) {
      first = Math.min(first, at(r));
      end = Math.max(end, at(r));
    }
    if (hi > last)
      [first, end, count] = [Math.min(first, Math.max(lo, last + 1)), hi, count + hi - Math.max(lo - 1, last)];
    if (first === lo && end === hi) return text;
    if (end - first + 1 !== count) {
      split = true;
      return text;
    }
    const [top, bottom] = a.r <= b.r ? [first, end] : [end, first];
    return `${prefix}${writeRef(a, [top, a.c])}${sep}${writeRef(b, [bottom, b.c])}`;
  });
  return { formula: out, split };
}

/** A formula copied dr rows down and dc columns right: relative references move with it. */
export function moveRefs(formula: string, dr: number, dc: number): string {
  const move = (x: Ref) => {
    const to: [number, number] = [x.absR ? x.r : x.r + dr, x.absC ? x.c : x.c + dc];
    return to[0] < 0 || to[1] < 0 ? "#REF!" : writeRef(x, to);
  };
  return mapRefs(formula, (text, table, a, b, sep) => (table ? text : move(a) + (b ? sep + move(b) : "")));
}

// ---------------------------------------------------------------------------
// Editing the cells
// ---------------------------------------------------------------------------

/** Rectangular rows, padded with blanks. */
function normalize(rows: string[][]) {
  const w = Math.max(1, ...rows.map((r) => r.length));
  for (const r of rows) while (r.length < w) r.push("");
  if (!rows.length) rows.push(Array(w).fill(""));
}

function editRows(id: string, fn: (rows: string[][], r: Region) => void) {
  updateRegion(id, (r) => {
    const rows = ((r.rows as string[][] | undefined) ?? []).map((x) => [...x]);
    fn(rows, r);
    normalize(rows);
    r.rows = rows;
    // a merge something was put under, or left outside the table, is one no more
    if (r.merged) r.merged = writeMerges(mergesOf(r));
  });
}

function setCells(id: string, at: [number, number], block: string[][], also?: (r: Region) => void) {
  editRows(id, (rows, reg) => {
    also?.(reg);
    block.forEach((line, i) =>
      line.forEach((v, j) => {
        const r = at[0] + i;
        const c = at[1] + j;
        while (rows.length <= r) rows.push([]);
        while (rows[r].length <= c) rows[r].push("");
        rows[r][c] = v;
      }),
    );
  });
}

const range = (s: Sel) => ({
  r0: Math.min(s.r, s.r2),
  r1: Math.max(s.r, s.r2),
  c0: Math.min(s.c, s.c2),
  c1: Math.max(s.c, s.c2),
});

const editingTable = (): Region | undefined => {
  const r = state.editing ? layout().byId.get(state.editing)?.region : undefined;
  return isSheet(r) ? r : undefined;
};

function focusGrid() {
  queueMicrotask(() =>
    document.querySelector<HTMLElement>(".region.editing .sheet-wrap")?.focus({ preventScroll: true }),
  );
}

/** The selected cells: whole merges, unless whole rows or columns are selected. */
function selected(t: Region): Range {
  const box = range(sel());
  const [h, w] = sizeOf(t);
  if (sel().r === sel().r2 && sel().c === sel().c2) return mergeAt(mergesOf(t), sel().r, sel().c) ?? box;
  if ((box.r0 === 0 && box.r1 === h - 1) || (box.c0 === 0 && box.c1 === w - 1)) return box;
  return expand(box, mergesOf(t));
}

/** The cell beside this one, past the merge it is in. */
function beside(t: Region, r: number, c: number, dr: number, dc: number): [number, number] {
  const m = mergeAt(mergesOf(t), r, c);
  if (!m) return [r + dr, c + dc];
  return [dr > 0 ? m.r1 + dr : dr < 0 ? m.r0 + dr : r, dc > 0 ? m.c1 + dc : dc < 0 ? m.c0 + dc : c];
}

export function select(r: number, c: number, extend = false) {
  const t = editingTable();
  if (!t) return;
  const [h, w] = sizeOf(t);
  r = Math.max(0, Math.min(h - 1, r));
  c = Math.max(0, Math.min(w - 1, c));
  const m = extend ? undefined : mergeAt(mergesOf(t), r, c);
  if (m) [r, c] = [m.r0, m.c0];
  setSel((s) => (extend ? { ...s, r2: r, c2: c } : { r, c, r2: r, c2: c }));
}

/** Ctrl+Arrow, as in a spreadsheet: to the end of the run of filled cells, else to the next filled one, else the edge. */
export function edgeJump(rows: string[][], r: number, c: number, dr: number, dc: number): [number, number] {
  const h = rows.length;
  const w = Math.max(1, ...rows.map((x) => x.length));
  const filled = (a: number, b: number) => (rows[a]?.[b] ?? "") !== "";
  const inside = (a: number, b: number) => a >= 0 && b >= 0 && a < h && b < w;
  let [a, b] = [r + dr, c + dc];
  if (!inside(a, b)) return [r, c];
  if (filled(r, c) && filled(a, b)) {
    while (inside(a + dr, b + dc) && filled(a + dr, b + dc)) [a, b] = [a + dr, b + dc];
    return [a, b];
  }
  while (inside(a, b) && !filled(a, b)) [a, b] = [a + dr, b + dc];
  return inside(a, b) ? [a, b] : [Math.max(0, Math.min(h - 1, a - dr)), Math.max(0, Math.min(w - 1, b - dc))];
}

/** How many rows fit the grid's view: Page Up and Down move by that. */
function pageRows(): number {
  const wrap = document.querySelector<HTMLElement>(".region.editing .sheet-wrap");
  const row = wrap?.querySelector<HTMLElement>("tbody tr, tr");
  const view = wrap ? Math.min(wrap.clientHeight, window.innerHeight) : 0;
  return row?.offsetHeight && view ? Math.max(1, Math.floor(view / row.offsetHeight) - 1) : 10;
}

/** A cell as it is typed, with the unit after its `=` as in a line of math. */
const typedText = (t: Region, r: number, c: number): string => {
  const raw = rowsOf(t)[r]?.[c] ?? "";
  const f = formatsOf(t)[cellName(r, c)];
  return typedDate(raw, f?.number) ?? withTypedUnit(toTyped(raw), raw, f?.unit);
};

/** The math of a cell that is a formula and nothing else, with its unit; a choice has its list. */
function formulaText(t: Region, r: number, c: number): string | null {
  const raw = rowsOf(t)[r]?.[c] ?? "";
  const math = onlyMath(raw);
  if (prefs.mathEditor !== "inPlace" || math === null || raw.trim() !== `$\`${math}\`` || readChoice(math)) return null;
  return withTypedUnit(math, raw, formatsOf(t)[cellName(r, c)]?.unit);
}

/** What is typed in the cell; once it is a formula, it goes on as one, drawn as it is typed. */
function typeDraft(text: string, atEnd: boolean) {
  // (taking characters off a text doesn't make it a formula)
  const longer = text.length > (draft() ?? "").length;
  const math = !keptText && atEnd && longer && prefs.mathEditor === "inPlace" && mathBegun(text, hasValue) !== null;
  if (!math) return setDraft(text);
  hideCompletions();
  batch(() => {
    // typed again in the formula, key by key: `x:L/` leaves the caret under the bar
    setFormula({ start: "end", from: text });
    setDraft("");
  });
}

function beginEdit(text: string | null, typed: boolean, at?: [number, number]) {
  const t = editingTable();
  if (!t) return;
  const { r, c } = sel();
  typedOver = typed;
  keptText = false;
  typedRaw = null;
  const math = text === null ? formulaText(t, r, c) : null;
  batch(() => {
    setFormula(math === null ? null : { start: at ?? "end" });
    setDraft(math ?? text ?? typedText(t, r, c));
    setSel((s) => ({ ...s, r2: s.r, c2: s.c }));
  });
  // a `\\` is math from the first key
  if (typed && text) {
    setDraft("");
    typeDraft(text, true);
  }
  queueMicrotask(focusInput);
}

/** The caret at the end of the cell being typed, wherever the table's parts draw it now. */
function focusInput() {
  const input = document.querySelector<HTMLInputElement>(".region.editing .cell-input");
  if (!input || document.activeElement === input) return;
  input.focus();
  const end = input.value.length;
  input.setSelectionRange(end, end);
}

/** A cell's field drawn anew (its part of a split table moved to another page) takes the focus back. */
function keepFocus() {
  queueMicrotask(() => {
    const at = document.activeElement;
    if (draft() !== null && (!at || at === document.body || at.matches(".region.editing .sheet-wrap"))) focusInput();
  });
}

/**
 * Text typed so fast it reached the page's hidden field before the new table took focus: it
 * goes into the active cell as if typed there. False while the table is not on the page yet.
 */
export function forwardTypingToTable(text: string): boolean {
  if (!editingTable() || !document.querySelector(".region.editing .sheet-wrap")) return false;
  if (draft() === null) {
    beginEdit(text, true);
    return true;
  }
  const input = document.querySelector<HTMLInputElement>(".region.editing .cell-input");
  if (!input) return false;
  input.focus();
  document.execCommand("insertText", false, text);
  return true;
}

/** Whether the document defines this very name, underscore and all (a table called `loads_2`). */
const namedWithUnderscore = (name: string) =>
  name.includes("_") && Object.values(state.views).some((v) => v.defines === name);

/** Whether the document gives this name a value somewhere. */
const hasValue = (name: string) => Object.values(state.views).some((v) => v.defines === name);

/** Whether all the selected cells are bold (italic, raised, lowered), the empty ones aside. */
export function cellsAre(mark: Mark): boolean {
  const t = editingTable();
  if (!t) return false;
  const { r0, r1, c0, c1 } = selected(t);
  let [any, filled] = [false, false];
  for (let r = r0; r <= r1; r++)
    for (let c = c0; c <= c1; c++) {
      const text = rowsOf(t)[r]?.[c] ?? "";
      const f = formatsOf(t)[cellName(r, c)];
      const has = (mark === "bold" || mark === "italic" ? !!f?.[mark] : false) || hasMark(text, mark);
      if (text.trim() && !has) return false;
      filled ||= !!text.trim();
      any ||= has;
    }
  return any || filled;
}

/**
 * Bold, italic, superscript or subscript on the selected cells, or off when all of them have it. In
 * a cell being typed in, on the text selected there.
 */
export function markCells(mark: Mark) {
  const t = editingTable();
  if (!t) return;
  const input = draft() === null ? null : document.querySelector<HTMLInputElement>(".region.editing .cell-input");
  const script = mark === "sub" || mark === "sup";
  if (input && (script || input.selectionStart !== input.selectionEnd)) return markDraft(input, mark);
  const box = selected(t);
  const on = !cellsAre(mark);
  if (script) {
    const rows = rowsOf(t);
    const next = rows.map((row, i) =>
      row.map((text, j) => {
        if (i < box.r0 || i > box.r1 || j < box.c0 || j > box.c1) return text;
        return on ? withScript(text, mark) : withoutMark(text, mark);
      }),
    );
    // numbers written by a formula, symbols and empty cells have no text to raise
    if (next.every((row, i) => row.every((text, j) => text === rows[i][j]))) return flash(tr("table.scriptText"));
    return updateRegion(t.id, (r) => void (r.rows = next));
  }
  editRows(t.id, (rows, r) => {
    r.formats = withStyle(formatsOf(r), box, mark, on || undefined);
    if (on) return;
    // off, for words made bold inside the cell too
    for (let i = box.r0; i <= box.r1; i++)
      for (let j = box.c0; j <= box.c1; j++) if (rows[i]?.[j]) rows[i][j] = withoutMark(rows[i][j], mark);
  });
}

/** Align the selected cells, over their column; the same again leaves it to the column. */
export function alignCells(to: "left" | "center" | "right") {
  const t = editingTable();
  if (!t) return;
  const now = formatsOf(t)[cellName(sel().r, sel().c)]?.align;
  updateRegion(
    t.id,
    (r) => void (r.formats = withStyle(formatsOf(r), selected(r), "align", now === to ? undefined : to)),
  );
}

/** A style on the selected cells; undefined takes it off. */
export function styleCells<K extends keyof ReturnType<typeof styleOf>>(style: K, value: CellFormat[K]) {
  const t = editingTable();
  if (!t) return;
  const box = selected(t);
  const asks =
    value !== undefined && (style === "unit" || style === "decimals" || (style === "display" && value !== "formula"));
  editRows(t.id, (rows, r) => {
    if (style === "number") rewriteDates(rows, formatsOf(r), box, value as string | undefined);
    r.formats = withStyle(formatsOf(r), box, style as "size", value as number | undefined);
    if (!asks) return;
    // a definition shows a result for them to act on: `N := 5 kN` becomes `N := 5 kN =`
    for (let i = box.r0; i <= box.r1; i++)
      for (let j = box.c0; j <= box.c1; j++) if (rows[i]?.[j]) rows[i][j] = askingResult(rows[i][j]);
  });
}

/** Cells given a date pattern hold the days their texts say; without one, those days are text again. */
function rewriteDates(rows: string[][], formats: ReturnType<typeof formatsOf>, box: Range, pattern?: string) {
  const dates = !!pattern && isDatePattern(pattern);
  for (let i = box.r0; i <= box.r1; i++)
    for (let j = box.c0; j <= box.c1; j++) {
      const raw = rows[i]?.[j];
      const was = formats[cellName(i, j)]?.number;
      if (raw) rows[i][j] = (dates ? readDate(raw, was, docLang())?.iso : typedDate(raw, was)) ?? raw;
    }
}

export const docLang = () => languageTag(state.doc.meta?.lang);

/** The ways to write a number that are offered, in the document's language. */
export const offeredFormats = () => numberFormats(docLang());

/** How a table shows its dates already, else as the document's language writes them. */
const dateHere = (t: Region) => Object.values(formatsOf(t)).find((f) => showsDays(f))?.number ?? dateFormat(docLang());

const showsDays = (f: CellFormat | undefined) => typeof f?.number === "string" && isDatePattern(f.number);

/** What the active cell's format says. */
export const activeFormat = (): CellFormat => {
  const t = editingTable();
  return (t && formatsOf(t)[cellName(sel().r, sel().c)]) || {};
};

/** The size of a table's text, in points (styles.css `.sheet`). */
export const tableTextSize = () => (typeset(state.doc) ? Math.round(bodySize(state.doc) * 0.9048 * 2) / 2 : 9);

/** The selected cells' text a point larger or smaller, each from its own size. */
export function resizeCells(by: 1 | -1) {
  const t = editingTable();
  if (!t) return;
  const { r0, r1, c0, c1 } = selected(t);
  updateRegion(t.id, (r) => {
    let next = formatsOf(r);
    for (let i = r0; i <= r1; i++)
      for (let j = c0; j <= c1; j++) {
        const size = Math.max(4, Math.min(72, (next[cellName(i, j)]?.size ?? tableTextSize()) + by));
        const own = size === tableTextSize() ? undefined : size;
        next = withStyle(next, { r0: i, r1: i, c0: j, c1: j }, "size", own) ?? {};
      }
    r.formats = tidy(next);
  });
}

/** The math the active cell holds, by its number in the table; null when it holds none, or several. */
function activeMath(): { id: string; src: string } | null {
  const t = editingTable();
  if (!t) return null;
  const { r, c } = sel();
  const src = onlyMath(rowsOf(t)[r]?.[c] ?? "");
  return src === null ? null : { id: `${t.id}:m${cellNumbers(rowsOf(t))[r][c].math}`, src };
}

/** The units the active cell's result can be shown in. */
export const activeUnits = (): UnitChoice[] => state.views[activeMath()?.id ?? ""]?.unitChoices ?? [];

/** Whether the selection has math, drawn as its cells' `display` says. */
export function mathSelected(): boolean {
  const t = editingTable();
  if (!t) return false;
  const { r0, r1, c0, c1 } = selected(t);
  return rowsOf(t)
    .slice(r0, r1 + 1)
    .some((row) => row.slice(c0, c1 + 1).some((text) => cellParts(text).some((p) => p.t === "math")));
}

/** The choice in the active cell, with its view's id. */
export function activeChoice(): { id: string; choice: CellChoice } | null {
  const m = activeMath();
  const choice = m && state.views[m.id]?.choice ? readChoice(m.src) : null;
  return m && choice ? { id: m.id, choice } : null;
}

/** Change the choice in the active cell. */
export function setActiveChoice(patch: Partial<CellChoice>) {
  const t = editingTable();
  const now = activeChoice();
  if (!t || !now) return;
  const next = { ...now.choice, ...patch };
  setCells(t.id, [sel().r, sel().c], [[`$\`${writeChoice(next)}\``]]);
}

/** Give the choice in the active cell another name, and offer it to what reads it by the old one. */
export function renameActiveChoice(name: string) {
  const t = editingTable();
  const now = activeChoice();
  if (!t || !now || name === now.choice.name) return;
  setActiveChoice({ name });
  offerCellName(t.id, sel().r, sel().c, now.choice.name);
}

/** A cell now gives a value to another name than `was`: offer it to what reads the old one. */
function offerCellName(id: string, r: number, c: number, was: string) {
  const name = () => {
    const table = layout().byId.get(id)?.region;
    return defined((table && onlyMath(rowsOf(table)[r]?.[c] ?? "")) ?? undefined)?.name;
  };
  void renamed(id, was, name(), { key: `${id}:${cellName(r, c)}`, name });
}

/** Insert ▸ Choice with a table being edited: a list in the active cell, from a table above or written out. */
export function insertCellChoice() {
  if (draft() !== null) commitDraft();
  const t = editingTable();
  if (!t) return;
  const { r, c } = sel();
  if ((rowsOf(t)[r]?.[c] ?? "").trim()) return flash(tr("table.choiceEmpty"));
  const order = evaluationOrder(state.doc.regions);
  const tables = order.slice(
    0,
    Math.max(
      0,
      order.findIndex((x) => x.id === t.id),
    ),
  );
  const source = tables
    .filter((x) => isSheet(x) && x.name?.trim())
    .at(-1)
    ?.name?.trim();
  const base = source ? "sel" : "d";
  const taken = new Set(Object.values(state.views).map((v) => v.defines));
  let name = base;
  for (let n = 2; taken.has(name); n++) name = `${base}.${n}`;
  const choice = source ? { name, source } : { name, options: ["10 mm", "12 mm", "16 mm", "20 mm"] };
  setCells(t.id, [r, c], [[`$\`${writeChoice(choice)}\``]]);
  flash(source ? tr("choice.insertedFromTable", { table: source }) : tr("choice.inserted"));
  focusGrid();
}

/** Where a field of the Inspector about the cells leaves the focus: back on the table. */
export const focusTable = focusGrid;

/** The alignment the active cell has of its own. */
export const cellAlign = () => {
  const t = editingTable();
  return t && formatsOf(t)[cellName(sel().r, sel().c)]?.align;
};

/** Whether the selection is one merged cell, to be separated. */
export function mergedNow(): boolean {
  const t = editingTable();
  if (!t) return false;
  const box = selected(t);
  return mergesOf(t).some((m) => sameRange(m, box));
}

/** The regions that read a table by its name: those after it, up to one that defines the name again. */
export function readersOf(regions: Region[], t: Region): Region[] {
  if (!t.name) return [];
  const order = evaluationOrder(regions);
  const after = order.slice(order.findIndex((r) => r.id === t.id) + 1);
  const defines = (r: Region) => {
    if (r.kind !== "math") return r.name === t.name;
    const expr = (r.expr ?? "").trimStart();
    return expr.startsWith(t.name!) && /^\s*:=/.test(expr.slice(t.name!.length));
  };
  const next = after.findIndex(defines);
  // a region that defines the name again may still read it
  return next < 0 ? after : after.slice(0, next + 1);
}

/** Whether something in a region has `loads[2, 3]`. */
function readsByPosition(r: Region, name: string): boolean {
  const { regions: _, ...own } = r;
  const text = JSON.stringify(own);
  for (let i = text.indexOf(`${name}[`); i >= 0; i = text.indexOf(`${name}[`, i + 1))
    if (i === 0 || !/[\p{L}\p{N}_.′″‴]/u.test(text[i - 1])) return true;
  return false;
}

/** The first cell whose formula reads one of these: `B4`, or `loads!B4` in another table. */
function readerOf(t: Region, cells: [number, number][]): string | undefined {
  for (const other of [t, ...readersOf(state.doc.regions, t)]) {
    if (!isSheet(other)) continue;
    for (const [i, row] of rowsOf(other).entries())
      for (const [j, text] of row.entries())
        if (text.startsWith("=") && readsCells(text, cells, other.id === t.id ? "" : t.name))
          return other.id !== t.id && other.name ? `${other.name}!${cellName(i, j)}` : cellName(i, j);
  }
  return undefined;
}

/** Merge the selected cells into one, or separate a merged one. */
export function mergeCells() {
  const t = editingTable();
  if (!t) return;
  const merges = mergesOf(t);
  if (mergedNow()) {
    const box = selected(t);
    updateRegion(t.id, (r) => void (r.merged = writeMerges(without(merges, box))));
    return;
  }
  const box = expand(range(sel()), merges);
  if (box.r0 === box.r1 && box.c0 === box.c1) return flash(tr("table.mergeOne"));
  const rows = rowsOf(t);
  const filled = [[box.r0, box.c0] as [number, number], ...covered(box)].filter(([i, j]) => rows[i]?.[j]?.trim());
  // texts are joined; a number or a formula stays in its cell, where other formulas read it
  const counts = ([i, j]: [number, number]) =>
    rows[i][j].trimStart().startsWith("=") ||
    isNumeric(state.views[t.id]?.cells?.[i]?.[j]?.result) ||
    // just typed, its result is still on its way: what may be a number is taken for one
    (resultsPending() && /[\d=]/.test(rows[i][j]));
  const first = filled.length > 0 && filled[0][0] === box.r0 && filled[0][1] === box.c0;
  if (filled.some(counts) && !(first && filled.length === 1)) return flashWarning(tr("table.mergeFilled"));
  // nor is a text joined or moved when a formula reads it: its result could change
  if (filled.length > 1 || (filled.length === 1 && !first)) {
    const reader = readerOf(t, filled);
    if (reader) return flashWarning(tr("table.mergeRead", { cell: reader }));
  }
  const text = filled.map(([i, j]) => rows[i][j]).join(" ");
  editRows(t.id, (all, r) => {
    for (const [i, j] of filled) all[i][j] = "";
    if (filled.length) all[box.r0][box.c0] = text;
    r.merged = writeMerges([...without(merges, box), box]);
  });
  select(box.r0, box.c0);
}

/** The weight of the lines the border commands draw. */
export const [lineWeight, setLineWeight] = createSignal<"thin" | "thick">("thin");

/** Lines on the selected cells. */
export function borderCells(what: Borders) {
  const t = editingTable();
  if (t) updateRegion(t.id, (r) => void (r.formats = withBorders(formatsOf(r), selected(r), what, lineWeight())));
}

/** The selected cells by name: `B2`, `B2:C4`. */
export function selectedName(): string {
  const t = editingTable();
  const { r0, r1, c0, c1 } = t && !mergedNow() ? selected(t) : { ...range(sel()) };
  return r0 === r1 && c0 === c1 ? cellName(r0, c0) : `${cellName(r0, c0)}:${cellName(r1, c1)}`;
}

/** ⌘B, ⌘I, ⌘. and ⌥⌘. while typing in a cell: round the selected text, or off it. */
function markDraft(input: HTMLInputElement, mark: Mark) {
  const [a, b] = [input.selectionStart ?? 0, input.selectionEnd ?? 0];
  const text = input.value;
  if (text.trimStart().startsWith("=")) return;
  const c = MARK_CHARS[mark];
  if (text.slice(a - 2, a) === `{${c}` && text.slice(b, b + 2) === `${c}}`) {
    setDraft(text.slice(0, a - 2) + text.slice(a, b) + text.slice(b + 2));
    queueMicrotask(() => input.setSelectionRange(a - 2, b - 2));
    return;
  }
  setDraft(`${text.slice(0, a)}{${c}${text.slice(a, b)}${c}}${text.slice(b)}`);
  queueMicrotask(() => input.setSelectionRange(a + 2, b + 2));
}

const SYMBOL_BEFORE = /\\([A-Za-z]*)$/;

/** `N :=`, with nothing given to it. */
const DEFINES_NOTHING = /:=\s*\??\s*$/;

/** Put the cell being typed into the table; false when nothing was being typed. */
export function writeDraft(): boolean {
  const t = editingTable();
  let text = draft();
  if (!t || text === null) return false;
  const { r, c } = sel();
  const written = formula();
  // `N:` and nothing after it is a label
  // `C:\Reports` was no math: what was typed is kept, not what math made of it
  const noMath = written && typedRaw && hasUnknownSymbol(typedRaw) ? typedRaw : null;
  // `x:\beta`, left with the name still open
  const open = written && noMath === null ? /\\[A-Za-z]+$/.exec(typedRaw ?? "") : null;
  if (open && text.split("?").length === 2) text = text.replace("?", () => withSymbols(open[0], true));
  const label = noMath ?? (written?.from?.endsWith(":") && DEFINES_NOTHING.test(text) ? written.from : null);
  const asText = keptText || label !== null;
  if (label !== null) text = label;
  setDraft(null);
  const was = rowsOf(t)[r]?.[c] ?? "";
  // `\\alpha:=1` left as it was typed; `C:\\beta` is no formula, and stays
  if (!asText && !written && text.includes("\\")) {
    const read = withSymbols(text, true);
    if (read.trimStart().startsWith("=") || onlyMath(fromTyped(read, namedWithUnderscore, hasValue)) !== null)
      text = read;
  }
  // `=V'*2`: V′, as in a formula on the page
  if (!asText && !written && /^\s*=|=\s*$/.test(text)) text = primesIn(knownPrimes(text, isDefined, was));
  // left as it was: a cell from before math in cells is not read as typed now
  if (text === was || text === (written ? formulaText(t, r, c) : typedText(t, r, c))) return true;
  // a unit after `=` (`N := q*L = kN`) is the one the result is shown in; without it, automatic again
  const { typed, unit } = asText
    ? { typed: text, unit: undefined }
    : splitTypedUnit(written && text.trim() ? `$${text.trim()}$` : text, hasValue);
  // a day is kept as one, and shown as the cell shows days, or as it was typed
  const shows = formatsOf(t)[cellName(r, c)]?.number;
  const day = asText || written || (shows && !isDatePattern(shows)) ? null : readDate(text, shows, docLang());
  const next =
    day?.iso ?? (asText ? text : withClosed(withOwnNames(fromTyped(typed, namedWithUnderscore, hasValue), hasValue)));
  const math = onlyMath(next);
  // one that shows no result (`N := 5 kN`) has no unit to type, and keeps the one it was given
  const shown = math !== null ? !!unit || SHOWS.test(math) : onlyMath(was) !== null;
  setCells(t.id, [r, c], [[next]], (reg) => {
    if (day && !shows) reg.formats = withStyle(formatsOf(reg), { r0: r, r1: r, c0: c, c1: c }, "number", day.pattern);
    // a day would read as 46381
    if (givesDate(next, (cell) => showsDays(formatsOf(reg)[cell])) && !formatsOf(reg)[cellName(r, c)]?.number)
      reg.formats = withStyle(formatsOf(reg), { r0: r, r1: r, c0: c, c1: c }, "number", dateHere(reg));
    if (shown) reg.formats = withStyle(formatsOf(reg), { r0: r, r1: r, c0: c, c1: c }, "unit", unit);
  });
  const [had, has] = [was, next].map((s) => defined(onlyMath(s) ?? undefined));
  if (had && has && had.params === has.params && had.name !== has.name) offerCellName(t.id, r, c, had.name);
  return true;
}

// the edit ending (a click on the page, Save, Export) keeps the cell being typed
onCommitEditing(writeDraft);

/** Write the cell being typed and move by (dr, dc); Enter past the last row adds one. */
function commitDraft(dr = 0, dc = 0) {
  const t = editingTable();
  if (!t || !writeDraft()) return;
  const [r, c] = beside(editingTable() ?? t, sel().r, sel().c, dr, dc);
  if (dr > 0 && r >= sizeOf(t)[0]) editRows(t.id, (rows) => rows.push([]));
  if (dr || dc) select(r, c);
  focusGrid();
}

function cancelDraft() {
  setDraft(null);
  focusGrid();
}

function cellDraft(table: string, view: string): CellDraft {
  const opened = untrack(formula)!;
  const asTyped = (text: string) => {
    batch(() => {
      setFormula(null);
      setDraft(text);
    });
    queueMicrotask(focusInput);
  };
  const units = createMemo(
    () => {
      const own = /^\s*(\p{L}[\p{L}\p{N}_.′″‴]*)/u.exec(draft() ?? "")?.[1];
      return [...UNITS].filter((u) => u !== own && !hasValue(u));
    },
    undefined,
    { equals: (a, b) => a.length === b.length && a.every((u, i) => u === b[i]) },
  );
  return {
    table,
    view,
    start: opened.start,
    typed: opened.from,
    text: () => draft() ?? "",
    // until the engine reads it: `m` is the metre unless the document, or this very cell, defines it
    units,
    write: (text) => setDraft(text),
    move: commitDraft,
    leave: (dr, dc) => typedOver && commitDraft(dr, dc),
    cancel: cancelDraft,
    empty: () => asTyped(""),
    // back to what was typed before it became a formula, which stays text
    toText: () => {
      if (opened.from === undefined) return;
      keptText = true;
      asTyped(opened.from);
    },
    enter: () => DEFINES_NOTHING.test(draft() ?? "") && !typedRaw?.includes("\\") && (commitDraft(1, 0), true),
    // `N: axial force` is a label, as `Phase: final` is
    raw: (text) => (typedRaw = text),
    prose: (rest) => {
      if (!opened.from?.endsWith(":") || !DEFINES_NOTHING.test(draft() ?? "")) return false;
      asTyped(`${opened.from} ${rest}`);
      return true;
    },
  };
}

function clearSelection() {
  const t = editingTable();
  if (!t) return;
  const { r0, r1, c0, c1 } = selected(t);
  setCells(
    t.id,
    [r0, c0],
    Array.from({ length: r1 - r0 + 1 }, () => Array(c1 - c0 + 1).fill("")),
  );
}

/** Fill the selection from its first row (down) or first column (right), formulas adjusted. */
function fill(dir: "down" | "right") {
  const t = editingTable();
  if (!t) return;
  let { r0, r1, c0, c1 } = selected(t);
  // a single cell fills from the one above (left of) it
  if (dir === "down" && r0 === r1) r0 = Math.max(0, r0 - 1);
  if (dir === "right" && c0 === c1) c0 = Math.max(0, c0 - 1);
  editRows(t.id, (rows, reg) => {
    const formats = { ...formatsOf(reg) };
    const under = mergesOf(reg).flatMap(covered);
    for (let r = r0; r <= r1; r++)
      for (let c = c0; c <= c1; c++) {
        const [sr, sc] = dir === "down" ? [r0, c] : [r, c0];
        if (r === sr && c === sc) continue;
        // nothing goes under a merge
        if (under.some(([i, j]) => i === r && j === c)) continue;
        const src = rows[sr]?.[sc] ?? "";
        rows[r][c] = src.startsWith("=") ? `=${moveRefs(src.slice(1), r - sr, c - sc)}` : src;
        // its style goes with it; the lines of each cell stay
        formats[cellName(r, c)] = { ...linesOf(formats[cellName(r, c)]), ...styleOf(formats[cellName(sr, sc)]) };
      }
    reg.formats = tidy(formats);
  });
}

/**
 * Sort the rows by the active cell's column, by value: numbers by size, text alphabetically,
 * empty cells last. A header row, and rows that add up a range (a Total row, =SUM(B2:B4)),
 * stay where they are; the other rows are reordered among themselves, and every reference
 * in the table follows the row it pointed at, so =B2*C2 and the totals stay right.
 */
export function sortRows(descending: boolean) {
  const t = editingTable();
  if (!t) return;
  const c = sel().c;
  const first = t.header?.row ? 1 : 0;
  const merges = mergesOf(t);
  if (merges.some((m) => m.r1 > m.r0 && m.r1 >= first)) return flash(tr("table.sortMerged"));
  const cells = state.views[t.id]?.cells ?? [];
  const shown = shownText(t);
  const key = (i: number): number | string | null =>
    cells[i]?.[c]?.si ?? (shown[i]?.[c]?.trim().toLocaleLowerCase() || null);
  /** Where each row ends up. */
  const to = new Map<number, number>();
  let split = false;
  const follow = (cell: string, table = "") => {
    if (!cell.startsWith("=")) return cell;
    const f = sortRefs(cell.slice(1), to, table);
    split ||= f.split;
    return `=${f.formula}`;
  };
  const readers = readersOf(state.doc.regions, t);
  editRows(t.id, (rows, reg) => {
    const sums = (i: number) =>
      rows[i].some((cell) => cell.startsWith("=") && /[A-Z]+\$?\d+:\$?[A-Z]+\$?\d+/i.test(cell));
    const movable = rows.map((_, i) => i).filter((i) => i >= first && !sums(i));
    const sorted = [...movable].sort((a, b) => {
      const ka = key(a);
      const kb = key(b);
      if (ka === null || kb === null) return ka === kb ? 0 : ka === null ? 1 : -1;
      // numbers come before text, as in a spreadsheet
      const text = [ka, kb].map((k) => typeof k === "string");
      const cmp =
        text[0] !== text[1]
          ? Number(text[0]) - Number(text[1])
          : typeof ka === "number" && typeof kb === "number"
            ? ka - kb
            : String(ka).localeCompare(String(kb), undefined, { numeric: true });
      return descending ? -cmp : cmp;
    });
    sorted.forEach((from, k) => to.set(from, movable[k]));
    const next = rows.map((row) => row.map((cell) => follow(cell)));
    const result = next.map((row) => [...row]);
    sorted.forEach((from, k) => (result[movable[k]] = next[from]));
    rows.splice(0, rows.length, ...result);
    reg.formats = sortFormats(formatsOf(reg), to);
    reg.merged = writeMerges(merges.map((m) => ({ ...m, r0: to.get(m.r0) ?? m.r0, r1: to.get(m.r1) ?? m.r1 })));
  });
  if (![...to].some(([from, k]) => from !== k)) return;
  followIn(readers, (cell) => follow(cell, t.name));
  if (split) flashWarning(tr("table.sortSplit"));
  else if (readers.some((r) => readsByPosition(r, t.name!))) flashWarning(tr("table.positions", { name: t.name! }));
}

/**
 * Sort once the results are those of the table as it is now: right after an edit, or another sort,
 * a row would be put in its place by what its formula gave before.
 */
async function sortWhenReady(descending: boolean) {
  const [id, c] = [editingTable()?.id, sel().c];
  while (evaluationPending()) {
    await new Promise((r) => setTimeout(r, 20));
    // gone on to something else meanwhile
    if (editingTable()?.id !== id || sel().c !== c) return;
  }
  sortRows(descending);
}

/** Write anew the cells of the other tables that read one that changed, in the same undo step. */
function followIn(readers: Region[], write: (cell: string) => string) {
  const ids = new Set(readers.filter(isSheet).map((r) => r.id));
  if (!ids.size) return;
  mutate((d) => {
    const visit = (list: Region[]) => {
      for (const r of list) {
        if (r.regions) visit(r.regions);
        if (!ids.has(r.id)) continue;
        const rows = rowsOf(r);
        const next = rows.map((row) => row.map(write));
        if (next.some((row, i) => row.some((c, j) => c !== rows[i][j]))) r.rows = next;
      }
    };
    visit(d.regions);
  }, false);
}

/** Insert or delete whole rows/columns at the selection; formulas follow. */
export function structure(op: "row_above" | "row_below" | "col_left" | "col_right" | "delete_rows" | "delete_cols") {
  const t = editingTable();
  if (!t) return;
  const { r0, r1, c0, c1 } = selected(t);
  const [h, w] = sizeOf(t);
  const axis = op.includes("row") ? "row" : "col";
  let at: number;
  let delta: number;
  switch (op) {
    case "row_above":
      [at, delta] = [r0, 1];
      break;
    case "row_below":
      [at, delta] = [r1 + 1, 1];
      break;
    case "col_left":
      [at, delta] = [c0, 1];
      break;
    case "col_right":
      [at, delta] = [c1 + 1, 1];
      break;
    case "delete_rows":
      if (r1 - r0 + 1 >= h) return flash(tr("table.keepRow"));
      [at, delta] = [r0, -(r1 - r0 + 1)];
      break;
    case "delete_cols":
      if (c1 - c0 + 1 >= w) return flash(tr("table.keepColumn"));
      [at, delta] = [c0, -(c1 - c0 + 1)];
      break;
  }
  const readers = readersOf(state.doc.regions, t);
  editRows(t.id, (rows, r) => {
    normalize(rows);
    for (const row of rows)
      for (let c = 0; c < row.length; c++)
        if (row[c].startsWith("=")) row[c] = `=${shiftRefs(row[c].slice(1), axis, at, delta)}`;
    const merges = mergesOf(r);
    const formats = { ...formatsOf(r) };
    if (delta < 0)
      for (const m of merges) {
        // the first cell of a merge goes, and not all of it: what it shows moves to the next one
        const [a, b] = axis === "row" ? [m.r0, m.r1] : [m.c0, m.c1];
        if (a < at || a >= at - delta || b < at - delta) continue;
        const [i, j] = axis === "row" ? [at - delta, m.c0] : [m.r0, at - delta];
        rows[i][j] = rows[m.r0][m.c0];
        formats[cellName(i, j)] = { ...formats[cellName(m.r0, m.c0)], ...formats[cellName(i, j)] };
      }
    r.formats = shiftFormats(formats, axis, at, delta, [h, w]);
    r.merged = writeMerges(shiftMerges(merges, axis, at, delta));
    if (axis === "row") {
      if (delta > 0) rows.splice(at, 0, ...Array.from({ length: delta }, () => Array(w).fill("")));
      else rows.splice(at, -delta);
    } else {
      for (const row of rows) {
        if (delta > 0) row.splice(at, 0, ...Array(delta).fill(""));
        else row.splice(at, -delta);
      }
      const cols = [...((r.columns as Column[] | undefined) ?? [])];
      if (cols.length > at) {
        if (delta > 0) cols.splice(at, 0, ...Array.from({ length: delta }, () => ({})));
        else cols.splice(at, -delta);
        r.columns = cols;
      }
    }
  });
  // the formulas of other tables that read this one follow, in the same undo step
  followIn(readers, (c) => (c.startsWith("=") ? `=${shiftRefs(c.slice(1), axis, at, delta, t.name)}` : c));
  // math reads a table by position, as any matrix: say so when the positions change
  if (at < (axis === "row" ? h : w) && readers.some((r) => readsByPosition(r, t.name!)))
    flashWarning(tr("table.positions", { name: t.name! }));
  if (delta < 0)
    select(axis === "row" ? Math.min(r0, h + delta - 1) : r0, axis === "col" ? Math.min(c0, w + delta - 1) : c0);
  else if (op === "row_below") select(r1 + 1, c0);
  else if (op === "col_right") select(r0, c1 + 1);
}

// ---------------------------------------------------------------------------
// Clipboard: tab-separated text, what spreadsheets exchange
// ---------------------------------------------------------------------------

/** A cell that starts with `"` is quoted and may hold tabs and line breaks (Excel's Alt+Enter). */
export function parseTsv(text: string): string[][] {
  const src = text.replace(/\r\n?/g, "\n").replace(/\n$/, "");
  const rows: string[][] = [[]];
  let i = 0;
  for (;;) {
    let cell = "";
    const quoted = src[i] === '"' ? /^"((?:[^"]|"")*)"(?=\t|\n|$)/.exec(src.slice(i)) : null;
    if (quoted) {
      cell = quoted[1].replace(/""/g, '"');
      i += quoted[0].length;
    } else {
      while (i < src.length && src[i] !== "\t" && src[i] !== "\n") cell += src[i++];
    }
    rows[rows.length - 1].push(cell);
    if (i >= src.length) return rows;
    if (src[i++] === "\n") rows.push([]);
  }
}

const tsvCell = (s: string) => (/[\t\n"]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

/** Cells copied in Quire: where the block came from, so formulas pasted elsewhere keep their meaning. */
export const CELLS_TYPE = "application/x-quire-cells";
interface CellsClip {
  r: number;
  c: number;
  text: string;
  /** What other programs get: the values, as the page shows them. */
  shown: string;
  /** A cut moves its cells: their references stay as they are. */
  cut: boolean;
  /** How the cells look, row by row. */
  formats?: (CellFormat | null)[][];
  /** Merges inside the block, from its first cell. */
  merged?: Range[];
}

/** A text Excel would run as a formula is marked as one, as Excel's own HTML does: Word shows it as it is. */
const htmlCell = (v: string) => `<td${asText(v) === v ? "" : ` style="mso-number-format:'\\@'"`}>${escapeHtml(v)}</td>`;
const htmlTable = (block: string[][]) =>
  `<table>${block.map((row) => `<tr>${row.map(htmlCell).join("")}</tr>`).join("")}</table>`;

function copyCells(e: ClipboardEvent, cut: boolean) {
  const t = editingTable();
  if (!t || draft() !== null) return;
  const { r0, r1, c0, c1 } = selected(t);
  const rows = rowsOf(t);
  const raw: string[][] = [];
  for (let r = r0; r <= r1; r++) raw.push(Array.from({ length: c1 - c0 + 1 }, (_, j) => rows[r]?.[c0 + j] ?? ""));
  const tsv = (block: string[][]) => block.map((line) => line.map(tsvCell).join("\t")).join("\n");
  const text = tsv(raw);
  // a formula names cells by their place, and in another program those are others
  const values = spreadsheetText(t)
    .slice(r0, r1 + 1)
    .map((line) => line.slice(c0, c1 + 1));
  const shown = tsv(values.map((line) => line.map(asText)));
  const merged = mergesOf(t)
    .filter((m) => m.r0 >= r0 && m.r1 <= r1 && m.c0 >= c0 && m.c1 <= c1)
    .map((m) => ({ r0: m.r0 - r0, r1: m.r1 - r0, c0: m.c0 - c0, c1: m.c1 - c0 }));
  const formats = raw.map((line, i) => line.map((_, j) => formatsOf(t)[cellName(r0 + i, c0 + j)] ?? null));
  e.clipboardData?.setData("text/plain", shown);
  // a table for Word and Excel, and the origin for pasting into Quire
  e.clipboardData?.setData("text/html", htmlTable(values));
  e.clipboardData?.setData(
    CELLS_TYPE,
    JSON.stringify({ r: r0, c: c0, text, shown, cut, formats, merged } satisfies CellsClip),
  );
  e.preventDefault();
  e.stopPropagation();
  if (!cut) return;
  editRows(t.id, (rows, reg) => {
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) if (rows[r]?.[c]) rows[r][c] = "";
    reg.formats = pasteFormats(formatsOf(reg), [r0, c0], [raw.length, raw[0].length], () => undefined);
    reg.merged = writeMerges(without(mergesOf(reg), { r0, r1, c0, c1 }));
  });
}

function pasteCells(e: ClipboardEvent) {
  const t = editingTable();
  if (!t || draft() !== null) return;
  const text = e.clipboardData?.getData("text/plain");
  // a table from Word or a web page may come without tabs in its text
  const html = text?.includes("\t") ? null : tableFromHtml(e.clipboardData?.getData("text/html"));
  e.preventDefault();
  e.stopPropagation();
  if (!text && !html) return;
  // copied in Quire: relative references move by the distance the block moved, as a fill does
  let clip: CellsClip | null = null;
  try {
    clip = JSON.parse(e.clipboardData?.getData(CELLS_TYPE) || "null");
  } catch {
    clip = null;
  }
  // `text` was all of it before the values went apart
  const own = clip && typeof clip.text === "string" && (clip.shown ?? clip.text) === text ? clip : undefined;
  const block = own ? parseTsv(own.text) : (html?.rows ?? parseTsv(text!)).map((row) => [...row]);
  // Excel says which cells are merged only in its HTML, of the same cells
  const beside = text && !html ? tableFromHtml(e.clipboardData?.getData("text/html")) : null;
  const same = beside?.rows.length === block.length && beside.rows[0].length === block[0].length;
  const { r, c } = sel();
  if (own && !own.cut) {
    const [dr, dc] = [r - own.r, c - own.c];
    if (dr || dc)
      for (const row of block)
        row.forEach((v, j) => {
          if (v.startsWith("=")) row[j] = `=${moveRefs(v.slice(1), dr, dc)}`;
        });
  }
  const looks = own?.formats;
  const merged = own ? (own.merged ?? []) : (html?.merged ?? (same ? beside!.merged : []));
  setCells(t.id, [r, c], block, (reg) => {
    const box = { r0: r, r1: r + block.length - 1, c0: c, c1: c + Math.max(...block.map((b) => b.length)) - 1 };
    // one cell goes into a merge; a block takes the place of those it touches
    if (block.length > 1 || block[0].length > 1)
      reg.merged = writeMerges([
        ...without(mergesOf(reg), box),
        ...merged.map((m) => ({ r0: m.r0 + r, r1: m.r1 + r, c0: m.c0 + c, c1: m.c1 + c })),
      ]);
    if (!Array.isArray(looks)) return;
    const size: [number, number] = [block.length, block[0].length];
    reg.formats = pasteFormats(formatsOf(reg), [r, c], size, (i, j) => looks[i]?.[j] ?? undefined);
  });
  setSel({ r, c, r2: r + block.length - 1, c2: c + Math.max(...block.map((b) => b.length)) - 1 });
}

/** Menu commands while a table is being edited; true when handled. */
export function tableCommand(id: string): boolean {
  if (id === "insert_choice" && editingTable()) {
    insertCellChoice();
    return true;
  }
  if (!editingTable() || draft() !== null) return false;
  switch (id) {
    case "duplicate":
      fill("down");
      return true;
    case "select_all": {
      const [h, w] = sizeOf(editingTable()!);
      setSel({ r: 0, c: 0, r2: h - 1, c2: w - 1 });
      return true;
    }
    case "delete":
      clearSelection();
      return true;
  }
  return false;
}

/** The border commands, in the order they are offered. */
export const BORDERS = [
  "all",
  "outside",
  "inside",
  "insideRows",
  "insideColumns",
  "none",
  "top",
  "bottom",
  "left",
  "right",
  "table",
] as const satisfies readonly Borders[];

export const VALIGNS = ["top", "middle", "bottom"] as const;

/** Colours by name, the one in use checked; an empty one takes it off. */
const colourItems = (colours: [string, Key][], now: string | undefined, pick: (c: string | undefined) => void) =>
  colours.map(([color, name]) => ({
    label: tr(name),
    checked: (now ?? "") === color,
    run: () => pick(color || undefined),
  }));

export function tableMenuItems(run: (fn: () => void) => () => void): MenuItems {
  const units = activeUnits();
  const unit = activeFormat().unit;
  const valign = activeFormat().valign ?? "middle";
  const number = activeFormat().number;
  return [
    ...(units.length
      ? [
          {
            label: tr("table.showIn"),
            submenu: [
              ...units.map((u) => ({
                label: prettyValue(u.text),
                checked: u.unit === unit,
                run: run(() => styleCells("unit", u.unit)),
              })),
              null,
              { label: tr("region.unitAutomatic"), checked: !unit, run: run(() => styleCells("unit", undefined)) },
            ],
          },
          null,
        ]
      : []),
    { label: tr("table.menu.rowAbove"), icon: "rowAbove", run: run(() => structure("row_above")) },
    { label: tr("table.menu.rowBelow"), icon: "rowBelow", run: run(() => structure("row_below")) },
    { label: tr("table.menu.colLeft"), icon: "colLeft", run: run(() => structure("col_left")) },
    { label: tr("table.menu.colRight"), icon: "colRight", run: run(() => structure("col_right")) },
    null,
    { label: tr("table.menu.deleteRows"), icon: "rowDelete", run: run(() => structure("delete_rows")) },
    { label: tr("table.menu.deleteCols"), icon: "colDelete", run: run(() => structure("delete_cols")) },
    null,
    { label: tr("table.menu.sortAsc"), icon: "sortAsc", run: run(() => void sortWhenReady(false)) },
    { label: tr("table.menu.sortDesc"), icon: "sortDesc", run: run(() => void sortWhenReady(true)) },
    null,
    {
      label: tr("table.format"),
      submenu: [
        { label: tr("format.bold"), shortcut: "⌘B", run: run(() => markCells("bold")) },
        { label: tr("format.italic"), shortcut: "⌘I", run: run(() => markCells("italic")) },
        { label: tr("format.superscript"), shortcut: "⌘.", run: run(() => markCells("sup")) },
        { label: tr("format.subscript"), shortcut: "⌥⌘.", run: run(() => markCells("sub")) },
        null,
        ...VALIGNS.map((to) => ({
          label: tr(`table.valign.${to}`),
          checked: valign === to,
          run: run(() => styleCells("valign", to === "middle" ? undefined : to)),
        })),
      ],
    },
    {
      label: tr("table.number"),
      submenu: [
        { label: tr("region.unitAutomatic"), checked: !number, run: run(() => styleCells("number", undefined)) },
        ...offeredFormats().flatMap((group) => [
          null,
          ...group.formats.map((f) => ({
            label: formatLabel(group, f),
            checked: f.pattern === number,
            run: run(() => styleCells("number", f.pattern)),
          })),
        ]),
      ],
    },
    {
      label: tr("table.fill"),
      submenu: colourItems([["", "menu.noHighlight"], ...HIGHLIGHTS], activeFormat().fill, (c) =>
        run(() => styleCells("fill", c))(),
      ),
    },
    {
      label: tr("table.textColour"),
      submenu: colourItems([["", INKS[0][1]], ...INKS.slice(1)], activeFormat().color, (c) =>
        run(() => styleCells("color", c))(),
      ),
    },
    { label: tr(mergedNow() ? "table.unmerge" : "table.merge"), run: run(mergeCells) },
    {
      label: tr("table.borders"),
      submenu: BORDERS.map((what) => ({ label: tr(`table.border.${what}`), run: run(() => borderCells(what)) })),
    },
    { label: tr("table.insertChoice"), run: run(insertCellChoice) },
    null,
    { label: tr("table.menu.fillDown"), shortcut: "⌘D", run: run(() => fill("down")) },
    { label: tr("table.menu.fillRight"), run: run(() => fill("right")) },
    { label: tr("table.menu.clearCells"), shortcut: "⌫", run: run(clearSelection) },
    null,
  ];
}

/** Insert ▸ Table: a small table with a header row, ready to type into. */
export function insertTable(
  rows?: string[][],
  name?: string,
  header = true,
  merged: Range[] = [],
  looks: Pick<Region, "formats" | "lines"> = {},
) {
  commitEditing();
  // without an insertion point, below everything
  const at = state.caret ?? [36, snap(contentBottom() + LINE)];
  const data = rows ?? [
    ["", "", ""],
    ["", "", ""],
    ["", "", ""],
    ["", "", ""],
  ];
  const id = insertRegion({
    kind: "table",
    at,
    rows: data,
    ...(header ? { header: { row: true } } : {}),
    ...(name ? { name } : {}),
    ...(merged.length ? { merged: writeMerges(merged) } : {}),
    ...looks,
  });
  setState({ caret: null });
  startEditing(id);
  setSel({ r: 0, c: 0, r2: 0, c2: 0 });
  focusGrid();
  return id;
}

// ---------------------------------------------------------------------------
// The cells as text (files of tables are in TableFiles.tsx)
// ---------------------------------------------------------------------------

/** A cell as it reads on the page: the value of a formula, `#ERROR`, or what was typed. */
export function cellText(
  raw: string,
  v: { result: { t: string; c?: unknown } | null; text: string | null; error: string | null } | undefined,
): string {
  // (cells with math, fields or marks are read by `shownText`)
  if (v?.error) return "#ERROR";
  if (v?.result?.t === "Str") return String(v.result.c);
  if (v?.text) return prettyValue(v.text);
  return raw.startsWith("=") ? "" : raw;
}

/** The cells of a table as they read on the page, as plain text. */
export function shownText(r: Region, views = state.views): string[][] {
  const cells = views[r.id]?.cells;
  const first = cellNumbers(rowsOf(r));
  return rowsOf(r).map((row, i) =>
    row.map((raw, j) => {
      const parts = cellParts(raw);
      return isMarkedUp(parts)
        ? cellPlain(parts, r.id, first[i][j], views, cells?.[i]?.[j]?.check ? cells[i][j].verdict : undefined)
        : cellText(raw, cells?.[i]?.[j]);
    }),
  );
}

/** [`shownText`] as a spreadsheet of the document's language reads it: 1,5 for one and a half in Portuguese. */
export function spreadsheetText(r: Region): string[][] {
  const comma = decimalComma(state.doc.meta?.lang);
  const cells = state.views[r.id]?.cells ?? [];
  return shownText(r).map((row, i) =>
    row.map((text, j) => {
      const result = cells[i]?.[j]?.result;
      return comma && result && result.t !== "Str" ? withDecimalComma(text) : text;
    }),
  );
}

/** Whether the results on screen are still to be replaced by those of the document as it is now. */
let evaluationPending: () => boolean = () => false;

export function trackEvaluation(pending: () => boolean) {
  evaluationPending = pending;
}

/** An export right after an edit would leave out the computed cells: wait for their results. */
export async function evaluated() {
  for (let i = 0; i < 100 && evaluationPending(); i++) await new Promise((r) => setTimeout(r, 50));
}

// ---------------------------------------------------------------------------
// The grid
// ---------------------------------------------------------------------------

/** The width of each column as drawn, at zoom 1: a merged cell says nothing of the columns in it. */
export function columnWidths(table: HTMLTableElement, zoom: number): number[] {
  const rows = [...(table.tBodies[0]?.rows ?? [])];
  const first = [...(rows[0]?.cells ?? [])];
  const width = (e: Element) => e.getBoundingClientRect().width / zoom;
  if (rows.every((tr) => [...tr.cells].every((td) => td.colSpan === 1 && td.rowSpan === 1))) return first.map(width);
  // the place of each column's right edge, where some row has a cell ending there
  const heads = first.filter((c) => c.tagName === "TH").length;
  const n = first.reduce((sum, c) => sum + c.colSpan, 0) - heads;
  const left = table.getBoundingClientRect().left;
  const right: (number | undefined)[] = Array(n);
  for (const tr of rows)
    for (const td of tr.cells)
      if (td.dataset.c !== undefined)
        right[Number(td.dataset.c) + td.colSpan - 1] ??= (td.getBoundingClientRect().right - left) / zoom;
  const out = first.slice(0, heads).map(width);
  let from = out.reduce((a, b) => a + b, 0);
  for (let j = 0; j < n;) {
    let k = j;
    while (k < n - 1 && right[k] === undefined) k++;
    // columns only ever merged with the next share the room
    const each = ((right[k] ?? from) - from) / (k - j + 1);
    for (; j <= k; j++) out.push(each);
    from = right[k] ?? from;
  }
  return out;
}

/** The class of a table's lines, `grid` when it says nothing (or something newer). */
export const lineClass = (r: Region) => ({ "lines-rows": r.lines === "rows", "lines-none": r.lines === "none" });

/** The classes of a cell's own look: `b`, `i`, and `top-thick` for each side given a line. */
function lookClasses(r: Region, i: number, j: number, m: Range = { r0: i, r1: i, c0: j, c1: j }): string {
  if (!r.formats) return "";
  const f = lookOf(r.formats, i, j);
  const lines = outline(r.formats, m);
  return [
    f.bold && "b",
    f.italic && "i",
    f.color && "inked",
    f.fill && "filled",
    ...SIDES.map((s) => lines[s] && `${s}-${lines[s]}`),
  ]
    .filter(Boolean)
    .join(" ");
}

const ARROWS: Record<string, [number, number]> = {
  ArrowUp: [-1, 0],
  ArrowDown: [1, 0],
  ArrowLeft: [0, -1],
  ArrowRight: [0, 1],
};

/** Whether a key writes a character: with Option on a Mac or AltGr too, where keyboards have `/`, `[` or `@`. */
const writes = (e: KeyboardEvent) =>
  e.key.length === 1 &&
  !e.metaKey &&
  ((!e.ctrlKey && !e.altKey) || (isMac && e.altKey && !e.ctrlKey) || e.getModifierState("AltGraph"));

const isNumeric = (e: { t: string } | null | undefined) => !!e && e.t !== "Str";

/** `4.5 'kN/'m` → 4.5 <unit>kN/m</unit>, with superscript powers and ·10ⁿ. */
function cellValueHtml(linear: string): string {
  const pretty = prettyValue(linear);
  const m = /^(-?[\d.]+(?:·10[⁻⁰¹²³⁴⁵⁶⁷⁸⁹]+)?)\s*(.*)$/.exec(pretty);
  if (!m) return esc(pretty);
  return `<span class="cell-num">${esc(m[1])}</span>${m[2] ? ` <span class="cell-unit">${esc(m[2])}</span>` : ""}`;
}

/**
 * A spreadsheet table. Split across pages (page view), the first part is the whole table with
 * the rows the later parts show drawn hidden from `ghostFrom` on (so it keeps its size and
 * column widths), and each later part draws `rows` (first, past last) under a copy of the
 * header row, at the first part's column widths.
 */
export function SheetGrid(props: { p: Placed; ghostFrom?: number; rows?: [number, number] }) {
  const r = () => props.p.region;
  // a part after the first: the editing state, the draft and focus belong to the first part
  const later = props.rows !== undefined;
  // a memo: the effect below must run when editing starts or ends, not whenever the table is
  // placed again (a new height measured, say) while it is being edited
  const editing = createMemo(() => state.editing === r().id);
  const size = createMemo(() => sizeOf(r()));
  const rowIdx = createMemo(() => Array.from({ length: size()[0] }, (_, i) => i));
  const merges = createMemo(() => mergesOf(r()));
  const colIdx = createMemo(() => Array.from({ length: size()[1] }, (_, i) => i));
  const cols = () => columnsOf(r());
  const view = (i: number, j: number) => state.views[r().id]?.cells?.[i]?.[j];
  const raw = (i: number, j: number) => rowsOf(r())[i]?.[j] ?? "";
  const box = createMemo(() => selected(r()));
  const inSel = (i: number, j: number) => {
    if (!editing()) return false;
    const { r0, r1, c0, c1 } = box();
    return i >= r0 && i <= r1 && j >= c0 && j <= c1;
  };
  const active = (i: number, j: number) => editing() && sel().r === i && sel().c === j;

  // a new edit starts on the cell that was double-clicked
  if (!later)
    createEffect(
      on(editing, (on) => {
        if (on) {
          setDraft(null);
          const hit = untrack(() => pendingCell);
          pendingCell = null;
          if (hit) setSel({ r: hit[0], c: hit[1], r2: hit[0], c2: hit[1] });
          else if (untrack(sel).r >= size()[0] || untrack(sel).c >= size()[1]) setSel({ r: 0, c: 0, r2: 0, c2: 0 });
          focusGrid();
        } else if (untrack(draft) !== null) {
          // only another document opening in its place gets here; commitEditing has already
          // written the cell otherwise
          setDraft(null);
        }
      }),
    );

  // cells clicked, dragged over or reached with the arrows while a formula is typed go into it; until
  // something else is typed, the next one takes the place of the last
  let pointing: { start: number; end: number; from: [number, number]; to: [number, number] } | null = null;
  const formulaInput = () => document.querySelector<HTMLInputElement>(".region.editing .cell-input");
  /** Whether a cell can go into the formula where the caret is. */
  const canPoint = () => {
    const input = formulaInput();
    const d = draft();
    if (!input || formula() || d === null || !d.trimStart().startsWith("=")) return false;
    return !!pointing || refGoesAt(d.slice(0, input.selectionStart ?? d.length));
  };
  const pointAt = (from: [number, number], to: [number, number]) => {
    const input = formulaInput();
    const d = draft();
    if (!input || d === null) return;
    const start = pointing?.start ?? input.selectionStart ?? d.length;
    const end = pointing?.end ?? input.selectionEnd ?? d.length;
    const [a, b] = [
      cellName(Math.min(from[0], to[0]), Math.min(from[1], to[1])),
      cellName(Math.max(from[0], to[0]), Math.max(from[1], to[1])),
    ];
    const text = a === b ? a : `${a}:${b}`;
    hideCompletions();
    setDraft(d.slice(0, start) + text + d.slice(end));
    pointing = { start, end: start + text.length, from, to };
    // at once: the next key may already be on its way
    input.value = draft()!;
    input.setSelectionRange(pointing.end, pointing.end);
  };
  /** The cells the formula being typed reads, outlined in the table. */
  const reads = createMemo<Range[]>(() => {
    const d = editing() && !later ? draft() : null;
    if (d === null || formula() || !d.trimStart().startsWith("=")) return [];
    const out: Range[] = [];
    mapRefs(d.toUpperCase(), (text, of, a, b = a) => {
      if (!of)
        out.push({
          r0: Math.min(a.r, b.r),
          r1: Math.max(a.r, b.r),
          c0: Math.min(a.c, b.c),
          c1: Math.max(a.c, b.c),
        });
      return text;
    });
    return out;
  });
  const isRead = (i: number, j: number) => reads().some((b) => i >= b.r0 && i <= b.r1 && j >= b.c0 && j <= b.c1);

  /** The symbols `\\name` may be, in a formula with `=`. */
  const offerSymbols = (input: HTMLInputElement, prefix: string) => {
    const items = completions(prefix, 12).filter((x) => !isTemplate(x) && !x.textOnly);
    if (!items.length) return hideCompletions();
    const box = input.getBoundingClientRect();
    const pick = (item: Item) => {
      const now = formulaInput();
      const d = draft();
      if (!now || d === null) return;
      const end = now.selectionStart ?? d.length;
      const before = d.slice(0, end).replace(SYMBOL_BEFORE, "") + item.insert;
      setDraft(before + d.slice(end));
      now.value = draft()!;
      now.focus();
      now.setSelectionRange(before.length, before.length);
    };
    showCompletions(box.left, box.bottom + 6, items, pick, false, "symbols", box.top - 6);
  };

  /** The functions and variables the name at the caret may be. */
  const offerNames = (input: HTMLInputElement) => {
    const at = input.selectionStart ?? 0;
    const symbol = input.selectionEnd === at ? SYMBOL_BEFORE.exec(input.value.slice(0, at)) : null;
    if (symbol && input.value.trimStart().startsWith("=")) return offerSymbols(input, symbol[1]);
    const prefix = input.selectionEnd === at ? nameTyped(input.value.slice(0, at)) : null;
    if (!prefix) return hideCompletions();
    const functions: Item[] = functionsFor(prefix).map((x) => ({
      name: x.name,
      insert: `${x.name}(`,
      note: tr(x.about),
      kind: "function",
      html: `<span class="fn-name">${x.name}</span>`,
      speak: `${x.name}, ${tr(x.about)}`,
    }));
    const names = [...new Set(Object.values(state.views).map((v) => v.defines))]
      .filter((n): n is string => !!n && n.startsWith(prefix) && n !== prefix)
      .map((n): Item => ({ name: n, insert: n, note: "", kind: "variable", html: nameHtml(n, "variable"), speak: n }));
    const items = [...names, ...functions].slice(0, 30);
    if (!items.length) return hideCompletions();
    const box = input.getBoundingClientRect();
    const pick = (item: Item) => {
      const now = formulaInput();
      const d = draft();
      if (!now || d === null) return;
      const end = now.selectionStart ?? d.length;
      const start = end - (nameTyped(d.slice(0, end))?.length ?? 0);
      // `SU(` already has its bracket
      const insert = d[end] === "(" ? item.insert.replace(/\($/, "") : item.insert;
      setDraft(d.slice(0, start) + insert + d.slice(end));
      now.value = draft()!;
      now.focus();
      now.setSelectionRange(start + insert.length, start + insert.length);
    };
    showCompletions(box.left, box.bottom + 6, items, pick, true, "names", box.top - 6);
  };

  // what is wrong in a cell, whole: of the one under the pointer, else of the one selected
  const [hovered, setHovered] = createSignal<[number, number] | null>(null);

  /** The field of a choice in a cell opens its list, whether or not the table is being edited. */
  const onChoiceDown = (e: PointerEvent, i: number, j: number): boolean => {
    const field = (e.target as Element).closest<HTMLElement>("[data-choice]");
    if (!field || e.button !== 0 || e.shiftKey || (draft() ?? "").startsWith("=")) return false;
    e.stopPropagation();
    e.preventDefault();
    if (field.classList.contains("open")) {
      closeChoice();
      return true;
    }
    if (editing()) {
      if (draft() !== null) commitDraft();
      select(i, j);
    }
    openChoice(field.dataset.choice!);
    return true;
  };

  const onCellDown = (e: PointerEvent, i: number, j: number) => {
    if (onChoiceDown(e, i, j)) return;
    if (!editing() || e.button !== 0) return;
    const d = draft();
    if (d !== null && !active(i, j) && canPoint()) {
      e.preventDefault();
      const from: [number, number] = e.shiftKey && pointing ? pointing.from : [i, j];
      pointAt(from, [i, j]);
      trackDrag((ci, cj) => pointAt(from, [ci, cj]));
      return;
    }
    // beside the formula being written, in its cell: the caret goes to the nearest place
    if (d !== null && formula() && active(i, j)) {
      e.preventDefault();
      e.stopPropagation();
      return cellEditor?.caretTo(e.clientX, e.clientY);
    }
    if (d !== null) commitDraft();
    e.preventDefault();
    select(i, j, e.shiftKey);
    focusGrid();
    trackDrag((ci, cj) => select(ci, cj, true));
  };

  // pointer gestures (selecting by dragging, resizing a column): each ends in one place, whether
  // it is released, cancelled by the system, or the table goes away mid-drag
  const gestures = new Set<() => void>();
  onCleanup(() => [...gestures].forEach((g) => g()));
  const trackPointer = (move: (ev: PointerEvent) => void, finish: (released: boolean) => void) => {
    const end = (released: boolean) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      gestures.delete(cancel);
      finish(released);
    };
    const up = () => end(true);
    const cancel = () => end(false);
    gestures.add(cancel);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
  };

  const trackDrag = (onCell: (i: number, j: number) => void) => {
    let last = "";
    const move = (ev: PointerEvent) => {
      const td = document
        .elementFromPoint(ev.clientX, ev.clientY)
        ?.closest<HTMLElement>(`[data-sheet="${r().id}"] td[data-r]`);
      if (!td) return;
      const key = `${td.dataset.r},${td.dataset.c}`;
      if (key === last) return;
      last = key;
      onCell(Number(td.dataset.r), Number(td.dataset.c));
    };
    trackPointer(move, () => {});
  };

  const onGridKey = (e: KeyboardEvent) => {
    if (!editing()) return;
    if (draft() !== null) {
      // a cell is open and the focus is still on the table: the key is the cell's
      if (e.target !== e.currentTarget) return;
      focusInput();
      if (writes(e)) {
        e.preventDefault();
        document.execCommand("insertText", false, e.key);
        e.stopPropagation();
      } else onInputKey(e);
      return;
    }
    const { r: i, c: j, r2, c2 } = sel();
    const mod = (e.metaKey || e.ctrlKey) && !writes(e);
    const [h, w] = sizeOf(editingTable()!);
    // where the key goes from (Shift moves the far corner of the selection) and where it lands
    const [fr, fc] = e.shiftKey ? [r2, c2] : [i, j];
    const nav = (r: number, c: number) => {
      e.preventDefault();
      if (e.shiftKey) select(r, c, true);
      else select(r, c);
    };
    const choice = e.altKey && e.key === "ArrowDown" ? activeChoice() : null;
    if (choice) {
      // as in a spreadsheet's list
      e.preventDefault();
      openChoice(choice.id);
    } else if (ARROWS[e.key] && mod && !e.altKey) {
      const [dr, dc] = ARROWS[e.key];
      const [r, c] = edgeJump(rowsOf(editingTable()!), fr, fc, dr, dc);
      nav(r, c);
    } else if (ARROWS[e.key] && !mod) {
      const [dr, dc] = ARROWS[e.key];
      nav(...beside(editingTable()!, fr, fc, dr, dc));
    } else if (e.key === "Home") {
      nav(mod ? 0 : fr, 0);
    } else if (e.key === "End") {
      nav(mod ? h - 1 : fr, w - 1);
    } else if (e.key === "PageUp" || e.key === "PageDown") {
      nav(fr + (e.key === "PageUp" ? -1 : 1) * pageRows(), fc);
    } else if (e.key === "Tab") {
      e.preventDefault();
      select(...beside(editingTable()!, i, j, 0, e.shiftKey ? -1 : 1));
    } else if (e.key === "Enter" || e.key === "F2") {
      e.preventDefault();
      beginEdit(null, false);
    } else if (e.key === "Backspace" || e.key === "Delete") {
      e.preventDefault();
      clearSelection();
    } else if (e.key === "Escape") {
      e.preventDefault();
      commitEditing();
    } else if (mod && e.key.toLowerCase() === "z") {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
    } else if (mod && e.key.toLowerCase() === "d") {
      e.preventDefault();
      fill("down");
    } else if (mod && e.key.toLowerCase() === "r" && e.shiftKey) {
      e.preventDefault();
      fill("right");
    } else if (mod && !e.altKey && !e.shiftKey && /^[bi]$/i.test(e.key)) {
      e.preventDefault();
      markCells(e.key.toLowerCase() === "b" ? "bold" : "italic");
    } else if (mod && !e.shiftKey && e.code === "Period") {
      e.preventDefault();
      markCells(e.altKey ? "sub" : "sup");
    } else if (mod && e.key.toLowerCase() === "a") {
      e.preventDefault();
      tableCommand("select_all");
    } else if (writes(e)) {
      e.preventDefault();
      beginEdit(e.key, true);
    } else if (e.key === "Dead" && !mod) {
      // an accent waits for its letter in the cell's own field
      beginEdit("", true);
      focusInput();
    } else return;
    e.stopPropagation();
  };

  const onInputKey = (e: KeyboardEvent) => {
    e.stopPropagation();
    if (e.isComposing || e.keyCode === 229) return;
    // a list that opened by itself: Tab takes its first, as in a spreadsheet
    if (e.key === "Tab" && !e.shiftKey && openList() && pickFirst()) return e.preventDefault();
    if (completionKey(e)) return e.preventDefault();
    const step = ARROWS[e.key];
    if (step && typedOver && !e.altKey && canPoint()) {
      e.preventDefault();
      const t = editingTable()!;
      const at = pointing?.to ?? [sel().r, sel().c];
      const [r, c] =
        e.metaKey || e.ctrlKey ? edgeJump(rowsOf(t), at[0], at[1], ...step) : beside(t, at[0], at[1], ...step);
      const [h, w] = sizeOf(t);
      const to: [number, number] = [Math.max(0, Math.min(h - 1, r)), Math.max(0, Math.min(w - 1, c))];
      // at the table's edge there is no cell that way: not the formula's own, which can't read itself
      if (!pointing && to[0] === sel().r && to[1] === sel().c) return;
      return pointAt(e.shiftKey && pointing ? pointing.from : to, to);
    }
    const k = e.key.toLowerCase();
    if ((e.metaKey || e.ctrlKey) && !e.altKey && (k === "z" || (k === "y" && !e.metaKey))) {
      e.preventDefault();
      undoInCell(k === "y" || e.shiftKey);
    } else if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && (k === "b" || k === "i")) {
      e.preventDefault();
      markDraft(formulaInput()!, k === "b" ? "bold" : "italic");
    } else if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.code === "Period") {
      e.preventDefault();
      markDraft(formulaInput()!, e.altKey ? "sub" : "sup");
    } else if (e.key === "Enter") {
      e.preventDefault();
      commitDraft(e.shiftKey ? -1 : 1, 0);
    } else if (e.key === "Tab") {
      e.preventDefault();
      commitDraft(0, e.shiftKey ? -1 : 1);
    } else if (e.key === "Escape") {
      e.preventDefault();
      cancelDraft();
    } else if (typedOver && !(draft() ?? "").startsWith("=") && step) {
      e.preventDefault();
      commitDraft(...step);
    }
  };

  // column edges on the page (not editing): measured when the pointer comes over the table
  let tableEl!: HTMLTableElement;
  const [edges, setEdges] = createSignal<{ j: number; x: number; h: number }[]>([]);
  const measureEdges = () => {
    if (editing() || !tableEl.rows[0]) return;
    const box = tableEl.getBoundingClientRect();
    const z = state.view.zoom;
    let x = 0;
    setEdges(columnWidths(tableEl, z).map((w, j) => ({ j, x: (x += w), h: box.height / z })));
  };
  const setColumnWidth = (j: number, w: number | undefined) =>
    updateRegion(r().id, (reg) => {
      const list = [...((reg.columns as Column[] | undefined) ?? [])];
      while (list.length <= j) list.push({});
      list[j] = { ...list[j], width: w };
      if (w === undefined) delete list[j].width;
      reg.columns = list;
    });
  /** Drag to a column's width: it shows as you drag, is kept on release, and a cancelled drag restores it. */
  const dragWidth = (e: PointerEvent, j: number, startW: number, show: (w: number) => void) => {
    e.preventDefault();
    e.stopPropagation();
    const x0 = e.clientX;
    let w = startW;
    const move = (ev: PointerEvent) => {
      w = Math.max(28, Math.round(startW + (ev.clientX - x0) / state.view.zoom));
      show(w);
    };
    trackPointer(move, (released) => {
      if (released) setColumnWidth(j, w);
      else show(startW);
    });
  };
  const dragEdge = (e: PointerEvent, j: number) => {
    const col = tableEl.querySelectorAll("col")[j] as HTMLTableColElement | undefined;
    const now = columnWidths(tableEl, state.view.zoom)[j];
    if (!col || !now) return;
    dragWidth(e, j, now, (w) => {
      col.style.width = `${w}px`;
      measureEdges();
    });
  };

  // column widths: drag the edge of a column letter
  const startResize = (e: PointerEvent, j: number) => {
    const th = (e.currentTarget as HTMLElement).parentElement!;
    dragWidth(e, j, th.getBoundingClientRect().width / state.view.zoom, (w) => (th.style.width = `${w}px`));
  };

  // math reads from the left, as text does; numbers line up on the right
  const align = (i: number, j: number) =>
    lookOf(r().formats, i, j).align ??
    cols()[j]?.align ??
    // a number written by a pattern (`R$ 1.234,50`) comes as text, with its value in `si`
    ((isNumeric(view(i, j)?.result) || view(i, j)?.si !== undefined) && !markup(i, j)?.some((p) => p.t === "math")
      ? "right"
      : "left");

  /** How a cell's content is set: its alignment both ways, and its size. */
  const cellStyle = (i: number, j: number) => {
    const f = lookOf(r().formats, i, j);
    return {
      "text-align": align(i, j),
      "vertical-align": f.valign,
      "font-size": f.size ? `${f.size}pt` : undefined,
      // a pass or a fail keeps the colour that says so
      color: typeof view(i, j)?.verdict === "boolean" && !view(i, j)?.check ? undefined : f.color,
      "--fill": f.fill,
    };
  };
  const display = (i: number, j: number): ResultDisplay =>
    parseDisplay(formatsOf(r())[cellName(i, j)]?.display) ?? "formula-result";

  const page = () => layout().byId.get(r().id)?.page ?? 0;
  const numbered = createMemo(() => cellNumbers(rowsOf(r())));
  /** The engine's view of a cell that is a formula; a new one has none yet. */
  const mathView = (i: number, j: number) =>
    `${r().id}:m${onlyMath(String(raw(i, j))) === null ? "new" : (numbered()[i]?.[j]?.math ?? "new")}`;
  /** What is wrong in a cell, in its formula too. */
  const errorAt = (i: number, j: number) => view(i, j)?.error ?? state.views[mathView(i, j)]?.error;
  /** Under the table: how math is written in one still empty, or in the cell being typed. */
  const tip = () => {
    if (!editing() || later || state.printing) return null;
    const text = draft();
    if (text !== null) {
      if (!formula() && text.trimStart().startsWith("=")) return tr("table.tip.formula");
      const as = formula() || keptText ? null : meantAs(text);
      return as && fromTyped(text, namedWithUnderscore, hasValue) === text ? tr("table.tip.text", { math: as }) : null;
    }
    return rowsOf(r()).every((row) => row.every((c) => !String(c).trim())) ? tr("table.tip.empty") : null;
  };
  /** The error to show, and under which cell: its place in the table's own pixels. */
  const errorHere = createMemo(() => {
    if (later || state.printing || draft() !== null) return null;
    const at = hovered() ?? (editing() ? [sel().r, sel().c] : null);
    if (!at) return null;
    const said = engineText(errorAt(at[0], at[1]));
    const td = said && tableEl?.querySelector<HTMLElement>(`td[data-r="${at[0]}"][data-c="${at[1]}"]`);
    if (!td) return null;
    const [box, frame] = [td, tableEl.parentElement!].map((e) => e.getBoundingClientRect());
    const z = state.view.zoom;
    return { said, left: (box.left - frame.left) / z, top: (box.bottom - frame.top) / z + 5 };
  });
  /** The parts of a cell that holds more than plain text. */
  const markup = (i: number, j: number) => {
    const parts = cellParts(String(raw(i, j)));
    return isMarkedUp(parts) ? parts : null;
  };
  /** ✓ or ✗ after a cell that is a comparison, as after one on the page. */
  const badge = (v: ReturnType<typeof view>) => {
    if (!v?.check || v.verdict === undefined) return undefined;
    const used = shownUtilisation(v.check);
    const level =
      used === undefined ? "" : `<span class="utilisation ${utilisationLevel(used)}">${utilisationText(used)}</span>`;
    // printed: the document's words, not the interface's
    return `<span class="check-badge ${v.verdict ? "pass" : "fail"}" title="${esc(tr(v.verdict ? "region.checkPasses" : "region.checkFails"))}">${v.verdict ? "✓" : `✗ ${esc(docWord("fails"))}`}${level}</span>`;
  };
  const cellContent = (i: number, j: number) => {
    const v = view(i, j);
    // math, result fields (`{= M}`: the variable's last value), bold and italic
    const parts = markup(i, j);
    if (parts) {
      // a value in bold reads as any other value
      const only = parts.length === 1 && v?.text && v.result?.t !== "Str";
      const text = (s: string) => (only ? cellValueHtml(v.text!) : esc(fillOnPage(s, page())));
      return cellPartsHtml(parts, r().id, numbered()[i]?.[j] ?? { math: 0, field: 0 }, text, display(i, j), badge(v));
    }
    if (v?.error) return `<span class="cell-err">#ERROR</span>`;
    // compact like a spreadsheet: 4.5 kN/m on one line, units in their colour
    // text can hold the fields of a header, `{page}` or `{date}`, filled in as on its page
    if (v?.result?.t === "Str") return esc(fillOnPage(v.result.c, page()));
    if (v?.text) return cellValueHtml(v.text);
    const text = raw(i, j);
    return text.startsWith("=") ? "" : esc(fillOnPage(text, page()));
  };

  const onCopy = (e: ClipboardEvent) => copyCells(e, false);
  const onCut = (e: ClipboardEvent) => copyCells(e, true);
  if (!later) {
    onCleanup(() => setDraft(null));
    createEffect(() => trackDraft(draft()));
    // a finished draft takes its way of typing with it
    createEffect(() => {
      if (draft() !== null) return;
      pointing = null;
      typedOver = keptText = false;
      setFormula(null);
    });
  }
  const ghost = (i: number) => props.ghostFrom !== undefined && i >= props.ghostFrom;
  const shownRows = createMemo(() => {
    const span = props.rows;
    return span ? rowIdx().slice(span[0], span[1]) : rowIdx();
  });
  const widthsOf = () => cuts[r().id]?.cols ?? [];
  /**
   * A cell under a merge, drawn by its first cell. A merge that a page break cuts is drawn on each
   * page by its first row there, closed at the foot, so that its text shows whole on the first.
   */
  const hidden = (i: number, j: number) => {
    const m = mergeAt(merges(), i, j);
    return !!m && !(j === m.c0 && (i === m.r0 || i === props.rows?.[0] || i === props.ghostFrom));
  };
  const spans = (i: number, j: number) => {
    const m = mergeAt(merges(), i, j);
    if (!m) return { rows: 1, cols: 1 };
    const end = ghost(i) ? m.r1 : Math.min(m.r1, (props.ghostFrom ?? Infinity) - 1);
    return { rows: end - i + 1, cols: m.c1 - m.c0 + 1 };
  };
  /** A row drawn only to be seen (a repeated header) or to keep the table's size (hidden). */
  const StaticRow = (p: { i: number; class: string }) => (
    <tr class={p.class} aria-hidden="true">
      <Show when={editing()}>
        <th class="row-head">{p.i + 1}</th>
      </Show>
      <For each={colIdx()}>
        {(j) => (
          <Show when={!hidden(p.i, j)}>
            <td
              data-c={j}
              // a header row repeated stands alone
              rowSpan={p.class === "repeat" ? 1 : spans(p.i, j).rows}
              colSpan={spans(p.i, j).cols}
              // all in one: a class that changes would drop those of classList
              classList={{
                [lookClasses(r(), p.i, j, mergeAt(merges(), p.i, j))]: true,
                err: !!view(p.i, j)?.error,
                formula: !!view(p.i, j)?.formula,
              }}
              style={cellStyle(p.i, j)}
            >
              <span class="cell" innerHTML={cellContent(p.i, j)} />
            </td>
          </Show>
        )}
      </For>
    </tr>
  );

  return (
    <div
      class="sheet-wrap"
      tabIndex={editing() && !later ? 0 : -1}
      // while editing, a spreadsheet grid whose active cell (B2) a screen reader follows
      role={editing() ? "group" : undefined}
      aria-label={
        editing() ? (r().name ? tr("table.named", { name: r().name as string }) : tr("table.table")) : undefined
      }
      aria-activedescendant={editing() && draft() === null ? `${r().id}-cell-${sel().r}-${sel().c}` : undefined}
      data-sheet={r().id}
      onKeyDown={onGridKey}
      onCopy={onCopy}
      onCut={onCut}
      onPaste={pasteCells}
    >
      <Show when={editing() && !later}>
        <div class="sheet-bar" aria-hidden="true" onPointerDown={(e) => e.stopPropagation()}>
          <span class="sheet-ref">{selectedName()}</span>
          {/* what the cell holds; what is wrong in it is said beside it, whole */}
          <span class="sheet-raw" classList={{ error: !!errorAt(sel().r, sel().c) }}>
            {(formulaText(r(), sel().r, sel().c) ?? typedText(r(), sel().r, sel().c)) || " "}
          </span>
        </div>
      </Show>
      <table
        ref={tableEl}
        class="sheet"
        classList={{
          "head-row": !!r().header?.row,
          "head-col": !!r().header?.column,
          editing: editing(),
          formatted: !!r().formats,
          ...lineClass(r()),
        }}
        role={editing() ? "grid" : undefined}
        aria-label={(r().name as string | undefined) ?? tr("table.table")}
        aria-multiselectable={editing() || undefined}
        onPointerEnter={measureEdges}
        style={
          later && widthsOf().length
            ? { "table-layout": "fixed", width: `${widthsOf().reduce((a, b) => a + b, 0)}px` }
            : undefined
        }
      >
        <Show
          when={later && widthsOf().length}
          fallback={
            <colgroup>
              <Show when={editing()}>
                <col class="row-head-col" />
              </Show>
              <For each={colIdx()}>
                {(j) => <col style={{ width: cols()[j]?.width ? `${cols()[j]!.width}px` : undefined }} />}
              </For>
            </colgroup>
          }
        >
          <colgroup>
            <For each={widthsOf()}>{(w) => <col style={{ width: `${w}px` }} />}</For>
          </colgroup>
        </Show>
        <Show when={editing()}>
          <thead>
            <tr>
              <th
                class="corner"
                aria-label={tr("table.selectAll")}
                onPointerDown={(e) => (e.preventDefault(), tableCommand("select_all"))}
              />
              <For each={colIdx()}>
                {(j) => (
                  <th
                    class="col-head"
                    classList={{ on: j >= box().c0 && j <= box().c1 }}
                    style={{ width: cols()[j]?.width ? `${cols()[j]!.width}px` : undefined }}
                    onPointerDown={(e) => {
                      e.preventDefault();
                      if (draft() !== null) commitDraft();
                      const h = size()[0] - 1;
                      if (e.shiftKey) setSel((s) => ({ ...s, r: 0, r2: h, c2: j }));
                      else setSel({ r: 0, c: j, r2: h, c2: j });
                      focusGrid();
                    }}
                  >
                    {colName(j)}
                    <span class="col-resize" onPointerDown={(e) => startResize(e, j)} />
                  </th>
                )}
              </For>
            </tr>
          </thead>
        </Show>
        <tbody>
          <Show when={later && r().header?.row && props.rows![0] > 0}>
            <StaticRow i={0} class="repeat" />
          </Show>
          <For each={shownRows()}>
            {(i) => (
              <Show
                when={!ghost(i)}
                // printed, the first part draws only its own rows: nothing runs on past its page
                fallback={state.printing ? undefined : <StaticRow i={i} class="ghost" />}
              >
                <tr>
                  <Show when={editing()}>
                    <th
                      class="row-head"
                      classList={{ on: i >= box().r0 && i <= box().r1 }}
                      onPointerDown={(e) => {
                        e.preventDefault();
                        if (draft() !== null) commitDraft();
                        const w = size()[1] - 1;
                        if (e.shiftKey) setSel((s) => ({ ...s, c: 0, c2: w, r2: i }));
                        else setSel({ r: i, c: 0, r2: i, c2: w });
                        focusGrid();
                      }}
                    >
                      {i + 1}
                    </th>
                  </Show>
                  <For each={colIdx()}>
                    {(j) => (
                      <Show when={!hidden(i, j)}>
                        <td
                          id={`${r().id}-cell-${i}-${j}`}
                          role={editing() ? "gridcell" : undefined}
                          aria-selected={editing() ? inSel(i, j) : undefined}
                          data-r={i}
                          data-c={j}
                          rowSpan={spans(i, j).rows}
                          colSpan={spans(i, j).cols}
                          // all in one: a class that changes would drop those of classList
                          classList={{
                            [lookClasses(r(), i, j, mergeAt(merges(), i, j))]: true,
                            sel: inSel(i, j),
                            active: active(i, j),
                            "has-error": !!view(i, j)?.error,
                            read: isRead(i, j),
                            formula: !!view(i, j)?.formula,
                            compares: !!view(i, j)?.check,
                            "check-pass": !view(i, j)?.error && view(i, j)?.verdict === true,
                            "check-fail": !view(i, j)?.error && view(i, j)?.verdict === false,
                          }}
                          style={cellStyle(i, j)}
                          onPointerEnter={() => errorAt(i, j) && setHovered([i, j])}
                          onPointerLeave={() => setHovered(null)}
                          onPointerDown={(e) => onCellDown(e, i, j)}
                          onDblClick={(e) => {
                            // its first click opened the list
                            if ((e.target as Element).closest("[data-choice]")) return e.stopPropagation();
                            if (!editing()) return;
                            e.stopPropagation();
                            if (formula() && active(i, j)) return;
                            select(i, j);
                            beginEdit(null, false, [e.clientX, e.clientY]);
                          }}
                          onContextMenu={() => {
                            if (!editing() || inSel(i, j)) return;
                            // the cell being typed goes into its own cell before the selection moves
                            if (draft() !== null) commitDraft();
                            select(i, j);
                          }}
                        >
                          <Show when={editing()}>
                            <span class="sr-only">{cellName(i, j)} </span>
                          </Show>
                          <Show
                            when={active(i, j) && draft() !== null}
                            fallback={<span class="cell" innerHTML={cellContent(i, j)} />}
                          >
                            <Show when={!formula()} fallback={<FormulaCell table={r().id} view={mathView(i, j)} />}>
                              <input
                                ref={keepFocus}
                                class="cell-input"
                                style={{ "min-width": `max(80px, ${(draft() ?? "").length + 1}ch)` }}
                                aria-label={tr("table.cell", { cell: cellName(i, j) })}
                                value={draft() ?? ""}
                                spellcheck={false}
                                autocomplete="off"
                                onInput={(e) => {
                                  const at = e.currentTarget;
                                  pointing = null;
                                  // a composed character counts once it is whole
                                  if (e.isComposing) return setDraft(at.value);
                                  // `=\\alpha*`: the name ended, it is the symbol
                                  if (at.value.trimStart().startsWith("=") && at.value.includes("\\")) {
                                    const end = at.selectionStart ?? at.value.length;
                                    const before = withSymbols(at.value.slice(0, end), false);
                                    at.value = before + at.value.slice(end);
                                    at.setSelectionRange(before.length, before.length);
                                  }
                                  typeDraft(at.value, at.selectionStart === at.value.length);
                                  if (draft() !== null && !formula()) offerNames(at);
                                }}
                                onCompositionEnd={(e) => {
                                  const at = e.currentTarget;
                                  setDraft(at.value.slice(0, -1));
                                  typeDraft(at.value, at.selectionStart === at.value.length);
                                  if (draft() !== null && !formula()) offerNames(at);
                                }}
                                // another window in front leaves the field, and its list, as they are
                                onBlur={(e) => document.activeElement !== e.currentTarget && hideCompletions()}
                                onBeforeInput={(e) => {
                                  // the edit menu and the context menu undo through here
                                  if (e.inputType !== "historyUndo" && e.inputType !== "historyRedo") return;
                                  e.preventDefault();
                                  undoInCell(e.inputType === "historyRedo");
                                }}
                                onKeyDown={onInputKey}
                                onPointerDown={(e) => ((pointing = null), e.stopPropagation())}
                              />
                            </Show>
                          </Show>
                        </td>
                      </Show>
                    )}
                  </For>
                </tr>
              </Show>
            )}
          </For>
        </tbody>
      </table>
      <Show when={errorHere()}>
        {(e) => (
          <div class="sheet-tip sheet-error" role="status" style={{ left: `${e().left}px`, top: `${e().top}px` }}>
            {e().said}
          </div>
        )}
      </Show>
      <Show when={tip()}>
        <div class="sheet-tip" role="status">
          {tip()}
        </div>
      </Show>
      {/* outside editing: drag a column's edge to resize it, double-click to fit its contents */}
      <Show when={!editing() && !state.printing && !later}>
        <For each={edges()}>
          {(e) => (
            <div
              class="col-grip"
              style={{ left: `${e.x - 3}px`, height: `${e.h}px` }}
              title={tr("table.resize")}
              onPointerDown={(ev) => dragEdge(ev, e.j)}
              onDblClick={(ev) => {
                ev.stopPropagation();
                setColumnWidth(e.j, undefined);
              }}
            />
          )}
        </For>
      </Show>
    </div>
  );
}

/** The formula of the cell being written: made once, when it is opened. */
const FormulaCell = (props: { table: string; view: string }) =>
  untrack(() => cellEditor?.draw(cellDraft(props.table, props.view)));

/** The cell a double-click on a table landed on, for the edit it starts. */
let pendingCell: [number, number] | null = null;

export function cellAtPoint(x: number, y: number): [number, number] | null {
  const td = document.elementFromPoint(x, y)?.closest<HTMLElement>("td[data-r]");
  return td ? [Number(td.dataset.r), Number(td.dataset.c)] : null;
}

/** Start editing a table at the double-clicked cell. */
export function editTableAt(id: string, at?: [number, number]) {
  pendingCell = at ? cellAtPoint(at[0], at[1]) : null;
  startEditing(id, at);
  // an edit already under way takes no new cell: nothing is left waiting for the next one
  pendingCell = null;
}
