// Test support: "the app has nothing in flight". End-to-end tests that check something did NOT
// happen (no write, no error) wait on this instead of a fixed sleep: it resolves once the live
// evaluation has answered, the typing pause has ended, any autosave or change to the notebook has
// been written, and the first document is open. Only
// development builds expose it (`window.__quire.idle`).
import { notebookBusy } from "./notebook";
import { renamePending } from "./rename";
import { isTyping } from "./store";

const sources: (() => boolean)[] = [() => isTyping(), () => notebookBusy(), renamePending];

/** Register something that may be in flight; `busy` says whether it is. */
export function busyWhile(busy: () => boolean) {
  sources.push(busy);
}

const busy = () => sources.some((s) => s());

/** Resolves when nothing is in flight, and stays so for two animation frames (layout included). */
export function idle(): Promise<void> {
  return new Promise((resolve) => {
    let calm = 0;
    const check = () => {
      calm = busy() ? 0 : calm + 1;
      if (calm >= 2) resolve();
      else if (typeof requestAnimationFrame === "function") requestAnimationFrame(check);
      else setTimeout(check, 16);
    };
    check();
  });
}
