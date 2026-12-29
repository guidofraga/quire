// Design checks: a comparison (`σ ≤ f.y`, with or without `=`), or a result that reads as
// pass or fail (`if(…, "OK", "FAIL")`), in math or in a table cell. They are marked ✓ / ✗,
// counted in the status bar and listed by Insert ▸ Summary of Checks.
import { cellLabel } from "./cells";
import { createMemo, createRoot } from "solid-js";
import { t } from "./i18n";
import { layout, localized, pageOf, state } from "./store";
import type { Expr, Region, RegionView } from "./types";

const PASS = /^(ok|pass(es|ed)?|yes|safe|satisfied|sim|atende|ok!|conforme|cumple|si|sí|erfüllt|ja)$/i;
const FAIL = /^(fail(s|ed)?|no|not ok|unsafe|ng|falha|não|nao|não atende|nao atende|no cumple|nicht erfüllt|nein)$/i;

/** "OK" → true, "FAIL" → false, anything else → null. */
export function verdictOf(text: string | null | undefined): boolean | null {
  const t = (text ?? "").trim().replace(/^"|"$/g, "").trim();
  if (PASS.test(t)) return true;
  if (FAIL.test(t)) return false;
  return null;
}

/** A comparison, possibly defined: `σ ≤ f.y`, `ok := σ ≤ f.y`. */
export const isComparison = (e: Expr | null | undefined): boolean =>
  !!e && (e.t === "Compare" || (e.t === "Define" && e.c.rhs.t === "Compare"));

/** Whether a math region is a check, and whether it passes. */
export function mathCheck(r: Region, v: RegionView | undefined): boolean | null {
  if (r.kind !== "math" || v?.error) return null;
  // a line that is only a comparison is a check by itself; the engine says whether it holds
  if (v?.check !== undefined && isComparison(v.input)) return v.check;
  if (!r.show || !v?.resultText) return null;
  if (isComparison(v.input)) return v.resultText.trim() !== "0";
  return v.result?.t === "Str" ? verdictOf(v.result.c) : null;
}

/** Whether the document shows how much of its limit each check uses (Inspector ▸ Document, #243). */
export const showsUtilisation = () =>
  !!(state.doc.settings as { checks?: { utilisation?: boolean } } | undefined)?.checks?.utilisation;

/**
 * A utilisation as a whole percentage: `0.87` → `87%`. A check that passes never reads 100%, and
 * one over its limit never reads 100% or less, so the number agrees with the ✓ or ✗ beside it.
 */
export function utilisationText(u: number): string {
  const p = Math.round(u * 100);
  return `${u < 1 ? Math.min(p, 99) : u > 1 ? Math.max(p, 101) : 100}%`;
}

/** How close to its limit: under 90% ok, then near, then over. */
export const utilisationLevel = (u: number) => (u > 1 ? "over" : u >= 0.9 ? "near" : "ok");

/** Whether checks show ✓ or ✗ beside them: always, unless the document says not to. */
export const checkMarks = () =>
  (state.doc.settings as { checks?: { marks?: boolean } } | undefined)?.checks?.marks !== false;

/** A check's utilisation, when the document shows it. */
export function shownUtilisation(id: string): number | undefined {
  return showsUtilisation() ? state.views[id]?.utilisation : undefined;
}

export interface Check {
  id: string;
  /** The view that compares: the region's own, or the math of the cell that is a comparison. */
  math?: string;
  pass: boolean;
  /** For tables: the cell, and the row's first cell as its name. */
  cell?: [number, number];
  row?: string;
  page: number;
}

const sameCheck = (a: Check, b: Check) =>
  a.id === b.id &&
  a.math === b.math &&
  a.pass === b.pass &&
  a.page === b.page &&
  a.row === b.row &&
  a.cell?.join() === b.cell?.join();

/** Every check in reading order, those in a collapsed area too: one that fails there still fails; unchanged by a layout change that moves no check. */
export const checks = createRoot(() =>
  createMemo(
    (): Check[] => {
      const out: Check[] = [];
      for (const p of layout().list) {
        const page = pageOf(p);
        const r = p.region;
        const v = state.views[r.id];
        const m = mathCheck(r, v);
        if (m !== null) out.push({ id: r.id, math: r.id, pass: m, page });
        v?.cells?.forEach((row, i) =>
          row.forEach((cell, j) => {
            const c = cell.verdict ?? null;
            const rows = Array.isArray(r.rows) ? (r.rows as string[][]) : [];
            if (c !== null)
              out.push({ id: r.id, math: cell.check, pass: c, cell: [i, j], row: cellLabel(rows[i]?.[0] ?? ""), page });
          }),
        );
      }
      return out;
    },
    [],
    { equals: (a, b) => a.length === b.length && a.every((c, i) => sameCheck(c, b[i])) },
  ),
);

export const failing = () => checks().filter((c) => !c.pass);

/** A table's name for a check in it: its caption, else its name. */
export const tableName = (r: Region) =>
  (r.caption ? localized(r.caption.text, state.doc.meta?.lang) : "") ||
  (r.name as string | undefined) ||
  t("checks.table");

/** The region checks are found in, for labels. */
export const regionOf = (id: string) => layout().byId.get(id)?.region;
