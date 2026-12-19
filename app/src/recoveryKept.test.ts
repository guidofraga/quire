// A recovery copy that could not be looked at at launch is not deleted by the clean start that
// follows (recovery.ts); it stays until this session has work of its own to keep in its place.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { keepRecovery, RECOVERY_DELAY } from "./recovery";
import { loadDoc, markSaved, state, updateRegion } from "./store";

const { saveRecovery, clearRecovery } = vi.hoisted(() => ({
  saveRecovery: vi.fn((_doc: unknown, _path: string | null) => Promise.resolve(null)),
  clearRecovery: vi.fn(() => Promise.resolve(null)),
}));
vi.mock("./api", () => ({ api: { saveRecovery, clearRecovery } }));

describe("a recovery copy that could not be read at launch", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    loadDoc({ format: "quire/1", meta: {}, regions: [{ id: "a", kind: "math", at: [0, 0], expr: "x := 1" }] }, null);
  });
  afterEach(() => vi.useRealTimers());

  it("is not cleared by a clean document, only replaced once there is work to keep", async () => {
    keepRecovery({ keepExisting: true });
    await vi.advanceTimersByTimeAsync(RECOVERY_DELAY * 2);
    expect(clearRecovery).not.toHaveBeenCalled();
    updateRegion("a", { expr: "x := 2" });
    await vi.advanceTimersByTimeAsync(RECOVERY_DELAY);
    expect(saveRecovery).toHaveBeenCalledTimes(1);
    // from here on it is this session's own copy, dropped when the document is saved as usual
    markSaved(state.rev);
    await vi.advanceTimersByTimeAsync(0);
    expect(clearRecovery).toHaveBeenCalledTimes(1);
  });
});
