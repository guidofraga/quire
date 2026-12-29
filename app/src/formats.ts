// How single cells of a spreadsheet table look (`formats`, by the cell's name: `"B2": { "bold":
// true, "top": "thick" }`): bold, italic, alignment, size, colours, how its result is shown, and
// the lines on each side. Word reads them alike
// (crates/quire-service/src/cells.rs).
//
// Two cells share the line between them. What either says of it counts, the heavier first;
// setting a line here clears what the other cell said, so the last choice always wins.
import { highlightColor, inkColor } from "./colors";
import type { CellFormat, Line, Region } from "./types";

export const colName = (c: number): string =>
  (c < 26 ? "" : colName(Math.floor(c / 26) - 1)) + String.fromCharCode(65 + (c % 26));
export const cellName = (r: number, c: number) => `${colName(c)}${r + 1}`;
export const colIndex = (letters: string) => [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;

export type Formats = Record<string, CellFormat>;
export const SIDES = ["top", "right", "bottom", "left"] as const;
export type Side = (typeof SIDES)[number];

const OPPOSITE: Record<Side, Side> = { top: "bottom", right: "left", bottom: "top", left: "right" };
const STEP: Record<Side, [number, number]> = { top: [-1, 0], right: [0, 1], bottom: [1, 0], left: [0, -1] };
const LINES: readonly unknown[] = ["none", "thin", "thick"];

const at = (name: string): [number, number] | null => {
  const m = /^([A-Z]{1,3})([1-9]\d*)$/.exec(name);
  return m && [Number(m[2]) - 1, colIndex(m[1])];
};

export const formatsOf = (r: Region): Formats => r.formats ?? {};

/** The look a cell says it has, without what this version can't read: a file may hold anything. */
export function lookOf(formats: Formats | undefined, r: number, c: number): CellFormat {
  const f = formats?.[cellName(r, c)];
  if (!f) return {};
  const one = <T>(v: unknown, of: readonly T[]) => (of.includes(v as T) ? (v as T) : undefined);
  const size = typeof f.size === "number" && f.size >= 1 && f.size <= 200 ? f.size : undefined;
  return {
    bold: f.bold === true,
    italic: f.italic === true,
    align: one(f.align, ["left", "center", "right"] as const),
    valign: one(f.valign, ["top", "middle", "bottom"] as const),
    size,
    color: inkColor(f.color),
    fill: highlightColor(f.fill),
  };
}

/** The formats in reading order, without the empty ones; undefined when none is left. */
export function tidy(formats: Formats): Formats | undefined {
  const kept = Object.entries(formats).filter(([, f]) =>
    Object.values(f ?? {}).some((v) => v !== undefined && v !== false),
  );
  // a name this version can't read goes last, as it came
  const order = ([name]: [string, CellFormat]) => at(name) ?? [Infinity, Infinity];
  kept.sort((a, b) => {
    const [[r, c], [s, d]] = [order(a), order(b)];
    return r === s ? (c === d ? 0 : c - d) : r - s;
  });
  return kept.length ? Object.fromEntries(kept) : undefined;
}

/** The lines a cell's sides are given, by it or by the cell beside it; a side left out is the table's. */
export function edges(formats: Formats, r: number, c: number): Partial<Record<Side, Line>> {
  const out: Partial<Record<Side, Line>> = {};
  for (const side of SIDES) {
    const [dr, dc] = STEP[side];
    const beside = r + dr < 0 || c + dc < 0 ? undefined : formats[cellName(r + dr, c + dc)]?.[OPPOSITE[side]];
    const said = Math.max(LINES.indexOf(formats[cellName(r, c)]?.[side]), LINES.indexOf(beside));
    if (said >= 0) out[side] = LINES[said] as Line;
  }
  return out;
}

/** The lines round a block of cells drawn as one. */
export function outline(formats: Formats, m: Range): Partial<Record<Side, Line>> {
  const { top, left } = edges(formats, m.r0, m.c0);
  const { right } = edges(formats, m.r0, m.c1);
  const { bottom } = edges(formats, m.r1, m.c0);
  return { ...(top && { top }), ...(right && { right }), ...(bottom && { bottom }), ...(left && { left }) };
}

export interface Range {
  r0: number;
  r1: number;
  c0: number;
  c1: number;
}

/** What to draw on a selection: `table` goes back to the table's own lines. */
export type Borders = "all" | "outside" | "inside" | "insideRows" | "insideColumns" | Side | "none" | "table";

export function withBorders(formats: Formats, sel: Range, what: Borders, line: Line): Formats | undefined {
  const next: Formats = { ...formats };
  const set = (r: number, c: number, side: Side, v: Line | undefined) => {
    if (r < 0 || c < 0) return;
    const { [side]: _, ...rest } = next[cellName(r, c)] ?? {};
    next[cellName(r, c)] = v ? { ...rest, [side]: v } : rest;
  };
  for (let r = sel.r0; r <= sel.r1; r++)
    for (let c = sel.c0; c <= sel.c1; c++)
      for (const side of SIDES) {
        const [dr, dc] = STEP[side];
        const [nr, nc] = [r + dr, c + dc];
        const outer = nr < sel.r0 || nr > sel.r1 || nc < sel.c0 || nc > sel.c1;
        const every = what === "all" || what === "none" || what === "table";
        const inner = what === "inside" || what === (dr ? "insideRows" : "insideColumns");
        if (!(every || (what === "outside" && outer) || (inner && !outer) || (what === side && outer))) continue;
        set(r, c, side, what === "table" ? undefined : what === "none" ? "none" : line);
        if (outer) set(nr, nc, OPPOSITE[side], undefined);
      }
  return tidy(next);
}

/** What a cell's format says apart from its lines: it goes with the cell's content. */
export function styleOf(f: CellFormat | undefined): CellFormat {
  const { top: _t, right: _r, bottom: _b, left: _l, ...style } = f ?? {};
  return style;
}

/** A cell's own lines, which stay where they are when its content moves. */
export const linesOf = (f: CellFormat | undefined): CellFormat =>
  Object.fromEntries(SIDES.flatMap((s) => (f?.[s] ? [[s, f[s]]] : [])));

/** A style on the cells of a selection; undefined takes it off. */
export function withStyle<K extends Exclude<keyof CellFormat, Side>>(
  formats: Formats,
  sel: Range,
  style: K,
  value: CellFormat[K],
): Formats | undefined {
  const next: Formats = { ...formats };
  for (let r = sel.r0; r <= sel.r1; r++)
    for (let c = sel.c0; c <= sel.c1; c++) {
      const { [style]: _, ...rest } = next[cellName(r, c)] ?? {};
      next[cellName(r, c)] = value === undefined || value === false ? rest : { ...rest, [style]: value };
    }
  return tidy(next);
}

/** What two cells have alike. */
const common = (a: CellFormat = {}, b: CellFormat = {}): CellFormat =>
  Object.fromEntries(Object.entries(a).filter(([k, v]) => b[k as keyof CellFormat] === v));

/**
 * Rows or columns inserted (delta > 0) or deleted (delta < 0) at `where`: the formats stay with
 * their cells, and a new one looks as the cells on both sides of it do.
 */
export function shiftFormats(
  formats: Formats,
  axis: "row" | "col",
  where: number,
  delta: number,
  size: [number, number],
): Formats | undefined {
  const next: Formats = {};
  for (const [name, f] of Object.entries(formats)) {
    const cell = at(name);
    if (!cell) {
      next[name] = f;
      continue;
    }
    const k = axis === "row" ? cell[0] : cell[1];
    if (delta < 0 && k >= where && k < where - delta) continue;
    const to = k < where ? k : k + delta;
    next[axis === "row" ? cellName(to, cell[1]) : cellName(cell[0], to)] = f;
  }
  const name = (k: number, other: number) => (axis === "row" ? cellName(k, other) : cellName(other, k));
  if (delta > 0 && where > 0)
    for (let other = 0; other < size[axis === "row" ? 1 : 0]; other++) {
      const alike = common(formats[name(where - 1, other)], formats[name(where, other)]);
      for (let k = where; k < where + delta; k++) next[name(k, other)] = { ...alike };
    }
  return tidy(next);
}

/** Rows put in another order (`to[from]`): each cell's style goes with it, the lines stay where they are. */
export function sortFormats(formats: Formats, to: ReadonlyMap<number, number>): Formats | undefined {
  const next: Formats = {};
  const add = (name: string, f: CellFormat) => (next[name] = { ...next[name], ...f });
  for (const [name, f] of Object.entries(formats)) {
    const cell = at(name);
    add(name, linesOf(f));
    const moved = cell ? cellName(to.get(cell[0]) ?? cell[0], cell[1]) : name;
    add(moved, styleOf(f));
  }
  return tidy(next);
}

/** The formats of a block of cells, as they were at `from`, put at `to`; what was there goes. */
export function pasteFormats(
  formats: Formats,
  to: [number, number],
  size: [number, number],
  block: (i: number, j: number) => CellFormat | undefined,
): Formats | undefined {
  const next: Formats = { ...formats };
  for (let i = 0; i < size[0]; i++)
    for (let j = 0; j < size[1]; j++) next[cellName(to[0] + i, to[1] + j)] = block(i, j) ?? {};
  return tidy(next);
}
