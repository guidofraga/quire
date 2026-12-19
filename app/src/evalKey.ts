// What the engine's answers depend on, as text: the document without how it is laid out and
// drawn. Two documents with the same key have the same report, so a move, a resize, a font or
// a page setting needs no new one. The twin of `evaluation_key` in crates/quire-service/src/memo.rs:
// keep the two lists of layout keys the same.
import type { Doc } from "./types";

type Json = unknown;
type Obj = Record<string, Json>;

/** Region keys that only say where it is drawn or how it looks; the position counts through the order. */
const LAYOUT = new Set(["at", "size", "style", "keep", "color", "background", "border"]);
/** Keys of the document that only say how it is laid out and typeset. */
const LAYOUT_ROOT = new Set(["styles", "page"]);

function position(r: Obj): [number, number] | null {
  const at = r.at;
  if (Array.isArray(at) && at.length === 2 && typeof at[0] === "number" && typeof at[1] === "number")
    return [at[0], at[1]];
  return null;
}

/** The regions with areas expanded, in the order they are evaluated: `(y, x)` on the page. */
function inReadingOrder(regions: Obj[], ox: number, oy: number, out: [number, number, Obj][]) {
  for (const r of regions) {
    const p = position(r);
    const [x, y] = p ? [ox + p[0], oy + p[1]] : [ox, oy];
    out.push([x, y, r]);
    if (Array.isArray(r.regions)) inReadingOrder(r.regions as Obj[], x, y, out);
  }
}

export function evaluationKey(doc: Doc): string {
  const root = doc as unknown as Obj;
  const placed: [number, number, Obj][] = [];
  if (Array.isArray(root.regions)) inReadingOrder(root.regions as Obj[], 0, 0, placed);
  // a stable sort, as the engine's
  placed.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  const rest: Obj = {};
  for (const k of Object.keys(root)) if (k !== "regions" && !LAYOUT_ROOT.has(k)) rest[k] = root[k];
  const regions = placed.map(([, , r]) => {
    const o: Obj = {};
    for (const k of Object.keys(r)) {
      if (k === "regions") continue;
      if (LAYOUT.has(k)) {
        // a position that is not a plain pair is read some other way: keep it
        if (k === "at" && !position(r)) o[k] = r[k];
        continue;
      }
      o[k] = r[k];
    }
    return o;
  });
  return JSON.stringify([rest, regions]);
}
