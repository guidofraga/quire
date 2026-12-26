// What the engine's answers depend on, as text: the document without how it is laid out and
// drawn. Two documents with the same key have the same report, so a move, a resize, a font or
// a page setting needs no new one. The twin of `evaluation_key` in crates/quire-service/src/memo.rs:
// keep the two lists of layout keys the same.
import type { Doc, Region } from "./types";

type Json = unknown;
type Obj = Record<string, Json>;

/** Region keys that only say where it is drawn or how it looks; the position counts through the order. */
const LAYOUT = new Set([
  "at",
  "size",
  "style",
  "keep",
  "color",
  "background",
  "border",
  "lines",
  "formats",
  "merged",
  "control",
]);
/** What a cell's format says about its result; the rest of `formats` is its looks. */
const CELL_RESULT = ["unit", "decimals", "display", "number"] as const;
/** Keys of the document that only say how it is laid out and typeset. */
const LAYOUT_ROOT = new Set(["styles", "page"]);

function position(r: Obj): [number, number] | null {
  const at = r.at;
  if (Array.isArray(at) && at.length === 2 && typeof at[0] === "number" && typeof at[1] === "number")
    return [at[0], at[1]];
  return null;
}

/** The unit, decimals and display the cells of a table give their results. */
const resultFormats = (formats: Json): Json[] =>
  Object.entries((formats ?? {}) as Record<string, Obj>).flatMap(([cell, f]) =>
    CELL_RESULT.filter((k) => f?.[k] !== undefined).map((k) => [cell, k, f[k]]),
  );

/** The regions with areas expanded, in the order they are evaluated: `(y, x)` on the page. */
function inReadingOrder(regions: Obj[], ox: number, oy: number, out: [number, number, Obj][]) {
  for (const r of regions) {
    const p = position(r);
    const [x, y] = p ? [ox + p[0], oy + p[1]] : [ox, oy];
    out.push([x, y, r]);
    if (Array.isArray(r.regions)) inReadingOrder(r.regions as Obj[], x, y, out);
  }
}

function evaluated(regions: Obj[]): [number, number, Obj][] {
  const placed: [number, number, Obj][] = [];
  inReadingOrder(regions, 0, 0, placed);
  // a stable sort, as the engine's
  return placed.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
}

/** The regions, those in areas included, in the order the engine reads them. */
export const evaluationOrder = (regions: Region[]): Region[] =>
  evaluated(regions as unknown as Obj[]).map(([, , r]) => r as unknown as Region);

export function evaluationKey(doc: Doc): string {
  const root = doc as unknown as Obj;
  const placed = Array.isArray(root.regions) ? evaluated(root.regions as Obj[]) : [];
  const rest: Obj = {};
  for (const k of Object.keys(root)) if (k !== "regions" && !LAYOUT_ROOT.has(k)) rest[k] = root[k];
  const regions = placed.map(([, , r]) => {
    const o: Obj = {};
    for (const k of Object.keys(r)) {
      if (k === "regions") continue;
      if (LAYOUT.has(k)) {
        // a position that is not a plain pair is read some other way: keep it
        if (k === "at" && !position(r)) o[k] = r[k];
        if (k === "formats") {
          const own = resultFormats(r[k]);
          if (own.length) o[k] = own;
        }
        continue;
      }
      o[k] = r[k];
    }
    return o;
  });
  return JSON.stringify([rest, regions]);
}
