// Merged cells of a spreadsheet table (`merged: ["A1:C1"]`). The first cell of a merge holds what
// it shows; the others are empty. A merge over a cell with something in it isn't drawn: a number
// a formula reads is never hidden. Word reads them alike (crates/quire-service/src/cells.rs).
import { cellName, colIndex, type Range } from "./formats";
import type { Region } from "./types";

type Rows = readonly (readonly string[])[];

const parse = (name: unknown): Range | null => {
  const m = typeof name === "string" && /^([A-Z]{1,3})([1-9]\d*):([A-Z]{1,3})([1-9]\d*)$/.exec(name);
  if (!m) return null;
  const [c0, r0, c1, r1] = [colIndex(m[1]), Number(m[2]) - 1, colIndex(m[3]), Number(m[4]) - 1];
  return r0 <= r1 && c0 <= c1 ? { r0, r1, c0, c1 } : null;
};

const meet = (a: Range, b: Range) => a.r0 <= b.r1 && b.r0 <= a.r1 && a.c0 <= b.c1 && b.c0 <= a.c1;
const within = (a: Range, b: Range) => a.r0 >= b.r0 && a.r1 <= b.r1 && a.c0 >= b.c0 && a.c1 <= b.c1;
const single = (a: Range) => a.r0 === a.r1 && a.c0 === a.c1;
export const sameRange = (a: Range, b: Range) => within(a, b) && within(b, a);

/** Cells looked at for the merges of a table, all together: only a file made to take forever has more. */
const MAX_MERGED = 1_000_000;

/** The merges a table draws: inside it, apart from one another, their other cells empty. */
export function mergesOf(r: Pick<Region, "rows" | "merged">): Range[] {
  if (!Array.isArray(r.merged) || !r.merged.length) return [];
  const rows: Rows = r.rows ?? [];
  const width = Math.max(0, ...rows.map((x) => x.length));
  const out: Range[] = [];
  const taken = new Set<number>();
  let left = MAX_MERGED;
  for (const name of r.merged) {
    const m = parse(name);
    if (!m) continue;
    m.r1 = Math.min(m.r1, rows.length - 1);
    m.c1 = Math.min(m.c1, width - 1);
    if (m.r1 < m.r0 || m.c1 < m.c0 || single(m)) continue;
    const size = (m.r1 - m.r0 + 1) * (m.c1 - m.c0 + 1);
    if (size > left) continue;
    left -= size;
    const under = covered(m);
    const at = [m.r0 * width + m.c0, ...under.map(([i, j]) => i * width + j)];
    if (under.some(([i, j]) => String(rows[i]?.[j] ?? "").trim()) || at.some((k) => taken.has(k))) continue;
    for (const k of at) taken.add(k);
    out.push(m);
  }
  return out;
}

/** The cells of a merge but its first. */
export function covered(m: Range): [number, number][] {
  const out: [number, number][] = [];
  for (let i = m.r0; i <= m.r1; i++) for (let j = m.c0; j <= m.c1; j++) if (i > m.r0 || j > m.c0) out.push([i, j]);
  return out;
}

/** Merges as the document holds them, in reading order. */
export function writeMerges(merges: Range[]): string[] | undefined {
  const kept = merges.filter((m) => !single(m)).sort((a, b) => a.r0 - b.r0 || a.c0 - b.c0);
  return kept.length ? kept.map((m) => `${cellName(m.r0, m.c0)}:${cellName(m.r1, m.c1)}`) : undefined;
}

/** The merge a cell is in. */
export const mergeAt = (merges: Range[], r: number, c: number) =>
  merges.find((m) => r >= m.r0 && r <= m.r1 && c >= m.c0 && c <= m.c1);

/** A range grown to hold whole every merge it touches. */
export function expand(box: Range, merges: Range[]): Range {
  let out = box;
  for (let again = true; again;) {
    again = false;
    for (const m of merges)
      if (meet(out, m) && !within(m, out)) {
        out = {
          r0: Math.min(out.r0, m.r0),
          r1: Math.max(out.r1, m.r1),
          c0: Math.min(out.c0, m.c0),
          c1: Math.max(out.c1, m.c1),
        };
        again = true;
      }
  }
  return out;
}

export const without = (merges: Range[], box: Range) => merges.filter((m) => !meet(m, box));

/** Rows or columns inserted (delta > 0) or deleted (delta < 0) at `at`: merges grow, shrink or move. */
export function shiftMerges(merges: Range[], axis: "row" | "col", at: number, delta: number): Range[] {
  const out: Range[] = [];
  for (const m of merges) {
    let [a, b] = axis === "row" ? [m.r0, m.r1] : [m.c0, m.c1];
    if (delta > 0) {
      if (at <= a) a += delta;
      if (at <= b) b += delta;
    } else {
      const end = at - delta;
      // what is left of it: the part before the deleted rows, and the part after
      const left = Math.max(0, Math.min(b + 1, at) - a) + Math.max(0, b + 1 - Math.max(a, end));
      if (!left) continue;
      a = a < at ? a : Math.max(a, end) + delta;
      b = a + left - 1;
    }
    out.push(axis === "row" ? { ...m, r0: a, r1: b } : { ...m, c0: a, c1: b });
  }
  return out;
}
