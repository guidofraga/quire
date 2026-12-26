// What a table may hold that isn't a table's: a document edited by hand, or written by another
// program. The engine reads a number in a cell as its text, and leaves out what isn't of the kind it
// expects; a document is made the same as it opens, so nothing here has to ask again.
import type { Region } from "./types";

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

const cellText = (v: unknown): string =>
  typeof v === "string" ? v : v === null || v === undefined ? "" : JSON.stringify(v);

/** Gives the tables of a document cells of text, and formats, columns and names of the right kind. */
export function mendTables(regions: unknown) {
  if (!Array.isArray(regions)) return;
  for (const r of regions as Region[]) {
    if (!isObject(r)) continue;
    mendTables(r.regions);
    if (r.kind !== "table" || !Array.isArray(r.rows)) continue;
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
}
