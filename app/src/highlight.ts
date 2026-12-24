// A region set apart from the rest: a highlight behind it (`background`) and a box round it
// (`border`). Both are only drawn: they take no room, so what is around a region never moves.
import { findDraft, flash, layout, mutate, state } from "./store";
import { type Key, t } from "./i18n";
import type { Region } from "./types";

/** The highlights offered: light enough for every ink the page writes with. */
export const HIGHLIGHTS: [color: string, name: Key][] = [
  ["#fff3bf", "format.colour.yellow"],
  ["#d8f5dc", "format.colour.green"],
  ["#dbeafe", "format.colour.blue"],
  ["#fde2ec", "format.colour.pink"],
  ["#eceef2", "format.colour.grey"],
];

/** How light a highlight must be (relative luminance): the blue of a unit still reads on it, at 4.5:1. */
const LIGHT = 0.7;

const linear = (v: number) => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

/**
 * The colour drawn for a region's `background`: on white paper, and light enough to read on, since
 * a document may bring any colour. Anything that isn't a colour draws nothing.
 * The Word export does the same (`highlight` in crates/quire-service/src/docx/mod.rs).
 */
export function highlightColor(background: unknown): string | undefined {
  if (typeof background !== "string") return undefined;
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(background);
  if (!m) return undefined;
  const hex = m[1].length === 3 ? [...m[1]].map((c) => c + c).join("") : m[1];
  const at = (i: number) => parseInt(hex.slice(i, i + 2), 16);
  const alpha = hex.length === 8 ? at(6) / 255 : 1;
  const rgb = [at(0), at(2), at(4)].map((c) => 255 + (c - 255) * alpha);
  for (let step = 0; step <= 10; step++) {
    const [r, g, b] = rgb.map((c) => Math.round(c + ((255 - c) * step) / 10));
    if (0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b) >= LIGHT)
      return `#${[r, g, b].map((c) => c.toString(16).padStart(2, "0")).join("")}`;
  }
  return undefined;
}

/** Whether a kind of region can be set apart: all but a page break, which is only a mark on screen. */
const markable = (r: Region | undefined): r is Region => !!r && r.kind !== "pagebreak";

/** The regions a highlight or border command applies to: those selected, else the one being edited. */
export function markTargets(): string[] {
  const ids = state.selection.length ? state.selection : state.editing ? [state.editing] : [];
  return ids.filter((id) => markable(layout().byId.get(id)?.region));
}

const regions = (ids: string[]) => ids.flatMap((id) => layout().byId.get(id)?.region ?? []);

/** The highlight these regions share: a colour, `null` for none, `undefined` when they differ. */
export function sharedHighlight(ids: string[]): string | null | undefined {
  const all = new Set(regions(ids).map((r) => (typeof r.background === "string" ? r.background.toLowerCase() : null)));
  return all.size === 1 ? [...all][0] : undefined;
}

export const allBordered = (ids: string[]) => ids.length > 0 && regions(ids).every((r) => !!r.border);

/** Highlight regions, as one undo step; `null` takes the highlight off. */
export function setHighlight(ids: string[], color: string | null) {
  if (!ids.length) return;
  mutate((d) => {
    for (const id of ids) {
      const r = findDraft(d, id);
      if (!r) continue;
      if (color) r.background = color;
      else delete r.background;
    }
  });
}

/** Draw or remove the box round regions, as one undo step. */
export function setBorder(ids: string[], on: boolean) {
  if (!ids.length) return;
  mutate((d) => {
    for (const id of ids) {
      const r = findDraft(d, id);
      if (!r) continue;
      if (on) r.border = true;
      else delete r.border;
    }
  });
}

/** Format ▸ Highlight and Format ▸ Border: each puts its mark on the selection, or takes it off. */
export function runMarkCommand(command: string): boolean {
  if (command !== "region_highlight" && command !== "region_border") return false;
  const ids = markTargets();
  if (!ids.length) flash(t("actions.selectRegions"));
  else if (command === "region_border") setBorder(ids, !allBordered(ids));
  else setHighlight(ids, sharedHighlight(ids) === null ? HIGHLIGHTS[0][0] : null);
  return true;
}
