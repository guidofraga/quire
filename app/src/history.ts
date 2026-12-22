// Version history (#240): the backend keeps the document at each save, outside it
// (crates/quire-service/src/history.rs). The web version has no files, so no history.
import { createSignal } from "solid-js";
import { unwrap } from "solid-js/store";
import { api, isWeb } from "./api";
import { onBeforeDelete, setState, state } from "./store";

/** Whether the dialog is open; the key of a version opens it on that one. */
export const [historyOpen, setHistoryOpen] = createSignal<boolean | string>(false);

/**
 * The document's id (`meta.id`), which its versions are kept by: given at its first save, and
 * not an edit. Undo leaves it as it is (`restore` in store.ts).
 */
export function ensureDocId() {
  if (isWeb || state.doc.meta?.id) return;
  setState("doc", "meta", (m) => ({ ...(m ?? {}), id: crypto.randomUUID() }));
}

/** Deleting this many regions at once is worth a version of what was there. */
const MANY = 10;

onBeforeDelete((count) => {
  if (isWeb || count < MANY || !state.path || !state.doc.meta?.id) return;
  // taken now: the regions are gone by the time the backend is asked
  const doc = structuredClone(unwrap(state.doc));
  void api.keepVersion(state.path, doc, "delete").catch(() => {});
});
