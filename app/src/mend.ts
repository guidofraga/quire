// What a region may hold that isn't its own: a document edited by hand, or written by another
// program. The engine reads a number in a cell as its text, and leaves out what isn't of the kind it
// expects; a document is made the same as it opens, so nothing here has to ask again.
import type { Doc, Region } from "./types";

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

const cellText = (v: unknown): string =>
  typeof v === "string" ? v : v === null || v === undefined ? "" : JSON.stringify(v);

/** The farthest a region stands or reaches, in px: a thousand pages. One number past it would ask for a million. */
const FAR = 1_000_000;
/** The widest or tallest a picture or a plot is. */
const LARGE = 20_000;

const within = (v: unknown, lo: number, hi: number, otherwise?: number): number | undefined =>
  typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : otherwise;

/** Writes `next` where it isn't what is there; nothing takes the field out. */
function set<K extends keyof Region>(r: Region, key: K, next: Region[K] | undefined) {
  if (next === undefined) delete r[key];
  else if (r[key] !== next) r[key] = next;
}

/** Gives the regions of a document places, sizes, cells and series of the right kind. */
export function mend(regions: unknown) {
  if (!Array.isArray(regions)) return;
  for (const r of regions as Region[]) {
    if (!isObject(r)) continue;
    if (Array.isArray(r.at)) {
      const at = r.at.map((v) => within(v, -FAR, FAR, 0)!) as [number, number];
      if (at.some((v, i) => v !== r.at[i])) r.at = at;
    }
    for (const key of ["width", "height"] as const) if (r[key] !== undefined) set(r, key, within(r[key], 0, FAR));
    if (r.size !== undefined) {
      const size: unknown[] = Array.isArray(r.size) ? r.size : [];
      const [w, h] = [within(size[0], 1, LARGE), within(size[1], 1, LARGE)];
      if (w === undefined || h === undefined) delete r.size;
      else if (w !== size[0] || h !== size[1]) r.size = [w, h];
    }
    if (r.series !== undefined && !(Array.isArray(r.series) && r.series.every(isObject)))
      set(r, "series", Array.isArray(r.series) ? r.series.filter(isObject) : undefined);
    for (const s of [r, ...(r.series ?? [])])
      if (
        s.parametric !== undefined &&
        !(Array.isArray(s.parametric) && s.parametric.every((x) => typeof x === "string"))
      )
        delete s.parametric;
    mendTable(r);
    if (r.regions !== undefined && !Array.isArray(r.regions)) delete r.regions;
    mend(r.regions);
  }
}

function mendTable(r: Region) {
  if (r.kind !== "table" || !Array.isArray(r.rows)) return;
  const rows = r.rows as unknown[];
  if (!rows.every((row) => Array.isArray(row) && row.every((c) => typeof c === "string")))
    r.rows = rows.map((row) => (Array.isArray(row) ? row.map(cellText) : []));
  if (r.formats !== undefined) {
    if (!isObject(r.formats)) delete r.formats;
    else for (const [name, f] of Object.entries(r.formats)) if (!isObject(f)) delete r.formats[name];
  }
  if (r.columns !== undefined) {
    if (!Array.isArray(r.columns)) delete r.columns;
    else r.columns = r.columns.map((c: unknown) => (isObject(c) ? c : {}));
  }
  if (r.name !== undefined && typeof r.name !== "string") delete r.name;
}

/** A document as it opens: its regions, its styles and its page. */
export function mendDoc(doc: Doc) {
  mend(doc.regions);
  for (const style of [doc.styles?.body, doc.styles?.math])
    if (isObject(style) && style.font !== undefined && typeof style.font !== "string") delete style.font;
  mendPage(doc.page);
}

/** Leaves the page the backgrounds that are pictures: the rest can't be drawn. */
function mendPage(page: unknown) {
  if (!isObject(page) || page.backgrounds === undefined) return;
  const all: unknown[] = Array.isArray(page.backgrounds) ? page.backgrounds : [];
  const good = (b: unknown) =>
    isObject(b) && typeof b.src === "string" && (b.pages === undefined || typeof b.pages === "string");
  if (!Array.isArray(page.backgrounds) || !all.every(good)) page.backgrounds = all.filter(good);
}
