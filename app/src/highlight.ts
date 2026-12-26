// A region set apart from the rest: a highlight behind it (`background`) and a box round it
// (`border`). Both are only drawn: they take no room, so what is around a region never moves.
import { findDraft, flash, layout, mutate, state } from "./store";
import { HIGHLIGHTS } from "./colors";
import { t } from "./i18n";
import type { Region } from "./types";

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
