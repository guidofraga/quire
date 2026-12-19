// Crash recovery: while a document has unsaved changes, a copy of it is kept by the backend,
// and offered back the next time Quire starts.
import { createEffect, createRoot, on } from "solid-js";
import { unwrap } from "solid-js/store";
import { api } from "./api";
import { state } from "./store";

/** How long after the last edit the copy is written. */
export const RECOVERY_DELAY = 3000;

/**
 * While there are unsaved changes, keep a copy for crash recovery (a few seconds after
 * the last edit); once the document is saved or replaced, drop it.
 */
export function keepRecovery(opts: { keepExisting?: boolean } = {}) {
  // a copy the last session left that could not be looked at is not "no unsaved changes": it
  // stays until this session has work of its own to keep in its place
  let hold = !!opts.keepExisting;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // one at a time, in order: a copy still being written when the document is saved must not
  // land after the copy is dropped, and so outlive the save
  let last: Promise<unknown> = Promise.resolve();
  let queued = 0;
  const inTurn = (write: () => Promise<unknown>) => {
    const go = () =>
      write()
        .catch(() => {})
        .finally(() => queued--);
    last = queued++ ? last.then(go) : go();
  };
  // started after the awaits in onMount, so it needs its own reactive root
  createRoot(() =>
    createEffect(
      // edits change the document in place, so `rev` is what says it changed
      on([() => state.rev, () => state.dirty], ([, dirty]) => {
        clearTimeout(timer);
        if (!dirty) return hold ? undefined : void inTurn(() => api.clearRecovery());
        hold = false;
        timer = setTimeout(() => inTurn(() => api.saveRecovery(unwrap(state.doc), state.path)), RECOVERY_DELAY);
      }),
    ),
  );
}
