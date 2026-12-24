// Which results an edit changed (#238): after an edit settles, the results whose value moved
// flash once, with the definition that moved them, and a short message says how many.
//
// A change is measured from the last settled report: while a line is being typed nothing is
// compared, so `75` doesn't flash for `7` on the way. The first report of a document only sets
// where to measure from, so opening one, or switching notebooks, flashes nothing.
import { createSignal } from "solid-js";
import { t } from "./i18n";
import { prefs } from "./settings";
import type { Region, RegionView } from "./types";

export interface Changed {
  /** Regions whose result changed. */
  results: ReadonlySet<string>;
  /** The definitions whose edit caused it. */
  causes: ReadonlySet<string>;
  /** Checks that now fail, or now pass, having done the opposite. */
  nowFail: ReadonlySet<string>;
  nowPass: ReadonlySet<string>;
}

const none: Changed = { results: new Set(), causes: new Set(), nowFail: new Set(), nowPass: new Set() };

/** What flashes now; empty between flashes. */
const [changed, setChanged] = createSignal<Changed>(none);
export { changed };

/** How long a flash lasts (`.changed` in styles.css). */
export const FLASH_MS = 1600;

let results: Map<string, string> | null = null;
let verdicts = new Map<string, boolean>();
let inputs = new Map<string, string>();
let clear: ReturnType<typeof setTimeout> | undefined;
let said: { text: string; at: number } | null = null;

/**
 * The message of the change just made, once: what a screen reader hears after the line just
 * edited, which would otherwise replace it in the live region.
 */
export function takeChangeMessage(): string | null {
  const s = said;
  said = null;
  return s && performance.now() - s.at < FLASH_MS ? s.text : null;
}

/** A new document: measure from its first report. */
export function forgetChanges() {
  results = null;
  said = null;
  clearTimeout(clear);
  setChanged(none);
}

/** What a region's result is, to tell whether it changed; null for one with nothing to compare. */
function resultOf(v: RegionView): string | null {
  if (v.error) return null;
  if (v.cells) return JSON.stringify(v.cells.map((row) => row.map((c) => (c.error ? null : c.text))));
  if (v.resultText == null && v.check === undefined) return null;
  return `${v.resultText ?? ""}|${v.check ?? ""}|${v.utilisation ?? ""}`;
}

/** What a region says, to tell which ones were edited. */
function inputOf(r: Region): string | null {
  if (r.kind === "math") return `${r.expr ?? ""}|${r.show ?? ""}|${JSON.stringify(r.display ?? null)}`;
  if (r.kind === "table") return JSON.stringify(r.rows ?? null);
  return null;
}

/** The region a result is in: `t` for `t:m0`, the math in a text or a table's cell. */
const regionOf = (id: string) => id.split(":")[0];

/** The name a definition defines: `L` in `L := 6 m`. */
export const definedName = (expr: string | undefined) => /^\s*(.+?)\s*(?::=|≔|≡)/.exec(expr ?? "")?.[1] ?? null;

/**
 * A settled report has arrived: compare it with the last one and flash what changed. `regions`
 * are the document's regions (areas expanded); `where` says whether a region is in view.
 * Returns the message to show, if any.
 */
export function noteReport(
  views: RegionView[],
  regions: Region[],
  where: (id: string) => boolean = () => true,
): string | null {
  const now = new Map<string, string>();
  const nowVerdicts = new Map<string, boolean>();
  for (const v of views) {
    const r = resultOf(v);
    if (r !== null) now.set(v.id, r);
    if (!v.error && v.check !== undefined) nowVerdicts.set(v.id, v.check);
  }
  const nowInputs = new Map<string, string>();
  for (const r of regions) {
    const i = inputOf(r);
    if (i !== null) nowInputs.set(r.id, i);
  }
  const before = results;
  const beforeVerdicts = verdicts;
  const beforeInputs = inputs;
  results = now;
  verdicts = nowVerdicts;
  inputs = nowInputs;
  if (!before || !prefs.showChanges) return null;

  const causes = new Set(
    [...nowInputs].filter(([id, i]) => beforeInputs.has(id) && beforeInputs.get(id) !== i).map(([id]) => id),
  );
  const moved = new Set(
    [...now].filter(([id, r]) => before.has(id) && before.get(id) !== r && !causes.has(regionOf(id))).map(([id]) => id),
  );
  const nowFail = new Set<string>();
  const nowPass = new Set<string>();
  for (const [id, ok] of nowVerdicts) {
    const was = beforeVerdicts.get(id);
    if (was === undefined || was === ok || causes.has(regionOf(id))) continue;
    (ok ? nowPass : nowFail).add(id);
  }
  if (!moved.size) return null;

  clearTimeout(clear);
  // a region flashing already starts again
  setChanged(none);
  queueMicrotask(() => setChanged({ results: moved, causes, nowFail, nowPass }));
  clear = setTimeout(() => setChanged(none), FLASH_MS);

  const count = moved.size;
  const names = [...causes].map((id) => definedName(regions.find((r) => r.id === id)?.expr));
  const parts = [
    causes.size === 1 && names[0] ? t("changes.named", { name: names[0], count }) : t("changes.count", { count }),
  ];
  const hidden = [...moved].filter((id) => !where(regionOf(id))).length;
  if (hidden) parts.push(t("changes.offScreen", { count: hidden }));
  if (nowFail.size) parts.push(t("changes.nowFail", { count: nowFail.size }));
  if (nowPass.size) parts.push(t("changes.nowPass", { count: nowPass.size }));
  const text = parts.join(", ");
  said = { text, at: performance.now() };
  return text;
}
