// Errors about another line (#239): the engine names the other regions an error is about (the
// definition further down, the function called, the rest of a loop). The error note links to
// them, ⌥↩ goes to the first, and they are marked faintly while the line with the error is
// selected.
import { createMemo, createRoot } from "solid-js";
import { isMac } from "./api";
import { t } from "./i18n";
import { layout, revealRegion, state } from "./store";

/** The regions an error in region `id` is about, that are still in the document. */
export function relatedTo(id: string): string[] {
  const v = state.views[id];
  if (!v?.error) return [];
  return (v.related ?? []).filter((r) => r !== id && layout().byId.has(r));
}

/** The regions the selected errors are about: marked faintly. */
export const relatedMarked = createRoot(() =>
  createMemo(() => new Set(state.selection.flatMap((id) => relatedTo(id)))),
);

/** How a related region is named in a link: the name it defines (`b`), else "the other line". */
export function relatedName(id: string): string {
  const r = layout().byId.get(id)?.region;
  const name = /^\s*(.+?)\s*(?::=|≔|≡)/.exec(r?.kind === "math" ? (r.expr ?? "") : "")?.[1];
  return name ?? t("region.otherLine");
}

/** The key that goes to it, as the platform writes it. */
export const relatedKey = () => (isMac ? "⌥↩" : "Alt+Enter");

/** ⌥↩ on a line with such an error: go to the first region it is about. */
export function goToRelated(id: string): boolean {
  const [first] = relatedTo(id);
  if (!first) return false;
  revealRegion(first);
  return true;
}
