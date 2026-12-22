import { afterEach, describe, expect, it, vi } from "vitest";
import { conflict, moveStamp, notes, reportNotes, saveChecked, seenStamp, rememberStamp } from "./disk";

const api = vi.hoisted(() => ({
  save: vi.fn((_path: string, _doc: unknown, _from: string | null, _expect: string | null): Promise<unknown> =>
    Promise.resolve(null),
  ),
  fileStamp: vi.fn((_path: string) => Promise.resolve(null as string | null)),
}));
vi.mock("./api", () => ({ api, confirmDiscard: () => Promise.resolve(true) }));

const doc = { format: "quire/1", meta: {}, regions: [] } as never;
const ok = (stamp: string, warnings: string[] = []) => ({ stamp, warnings, conflict: false });

afterEach(() => api.save.mockReset());

describe("saving a file that may have changed on disk", () => {
  it("expects the stamp it last saw, and remembers the one a save returns", async () => {
    rememberStamp("/a.quirez", "s1");
    api.save.mockResolvedValueOnce(ok("s2"));
    expect(await saveChecked("/a.quirez", doc, "/a.quirez")).toBe("saved");
    expect(api.save).toHaveBeenCalledWith("/a.quirez", doc, "/a.quirez", "s1", false);
    expect(seenStamp("/a.quirez")).toBe("s2");
  });

  it("expects nothing of a place nothing was seen of (Save As, a new file)", async () => {
    api.save.mockResolvedValueOnce(ok("n1"));
    await saveChecked("/b.quirez", doc, null, false);
    expect(api.save.mock.calls[0][3]).toBeNull();
    expect(seenStamp("/b.quirez")).toBe("n1");
  });

  it("writes nothing more when the file changed and the person walks away", async () => {
    rememberStamp("/c.quirez", "s1");
    api.save.mockResolvedValueOnce({ stamp: "other", warnings: [], conflict: true });
    const saving = saveChecked("/c.quirez", doc, null);
    await vi.waitFor(() => expect(conflict()).not.toBeNull());
    expect(conflict()!.name).toBe("c");
    conflict()!.answer("cancel");
    expect(await saving).toBe("cancelled");
    expect(api.save).toHaveBeenCalledTimes(1);
    expect(seenStamp("/c.quirez")).toBe("s1");
  });

  it.each([
    ["keep", "saved", 2],
    ["theirs", "theirs", 1],
    ["copy", "copy", 1],
  ] as const)("does what '%s' says", async (choice, outcome, writes) => {
    rememberStamp("/d.quirez", "s1");
    api.save.mockResolvedValueOnce({ stamp: "other", warnings: [], conflict: true });
    api.save.mockResolvedValueOnce(ok("s3"));
    const saving = saveChecked("/d.quirez", doc, null);
    await vi.waitFor(() => expect(conflict()).not.toBeNull());
    conflict()!.answer(choice);
    expect(await saving).toBe(outcome);
    expect(api.save).toHaveBeenCalledTimes(writes);
    // overwriting is the person's choice, so it is not checked again
    if (choice === "keep") expect(api.save.mock.calls[1][3]).toBeNull();
  });

  it("follows a file that was renamed", () => {
    rememberStamp("/old.quirez", "s9");
    moveStamp("/old.quirez", "/new.quirez");
    expect(seenStamp("/new.quirez")).toBe("s9");
    expect(seenStamp("/old.quirez")).toBeNull();
  });
});

describe("warnings", () => {
  it("are kept for the banner after an open, and cleared by the next clean open", () => {
    reportNotes("opened", "Beam", ["a is a link and was not copied"]);
    expect(notes()?.items).toHaveLength(1);
    reportNotes("saved", "Beam", []);
    expect(notes()?.kind).toBe("opened");
    reportNotes("opened", "Other", []);
    expect(notes()).toBeNull();
  });
});
