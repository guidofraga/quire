import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  absPath,
  baseOf,
  changesNothing,
  dropPlace,
  flushSave,
  moveItems,
  newSection,
  noteExt,
  nb,
  openNote,
  parentOf,
  rangeTo,
  rename,
  relOf,
  select,
  setNb,
  titleOf,
  topmost,
  trail,
  trashItem,
  walk,
} from "./notebook";
import { unwrap } from "solid-js/store";
import { conflict, setConflict } from "./disk";
import { loadDoc, state, updateRegion } from "./store";

const api = vi.hoisted(() => ({
  open: vi.fn((_path: string): Promise<unknown> => Promise.resolve(null)),
  save: vi.fn((_path: string, _doc: unknown, _from: string | null, _expect?: string | null) =>
    Promise.resolve({ stamp: null as string | null, warnings: [] as string[], conflict: false }),
  ),
  notebook: vi.fn((_op: string, _args: Record<string, unknown>): Promise<unknown> => Promise.resolve(null)),
}));
vi.mock("./api", () => ({ api, DOC_EXT: "quirez", isWeb: false }));

const book = (path: string) =>
  setNb("book", {
    name: "Physics",
    path,
    children: [
      {
        kind: "section",
        name: "Mechanics",
        rel: "Mechanics",
        children: [
          {
            kind: "section",
            name: "Forces",
            rel: "Mechanics/Forces",
            children: [{ kind: "note", name: "Friction", rel: "Mechanics/Forces/Friction.quire" }],
          },
          { kind: "note", name: "Kinematics", rel: "Mechanics/Kinematics.quirez" },
        ],
      },
      { kind: "note", name: "Syllabus", rel: "Syllabus.quire" },
    ],
  });

describe("notebook paths", () => {
  it("splits relative paths", () => {
    expect(parentOf("Mechanics/Forces/Friction.quire")).toBe("Mechanics/Forces");
    expect(parentOf("Syllabus.quire")).toBe("");
    expect(baseOf("Mechanics/Kinematics.quirez")).toBe("Kinematics.quirez");
    expect(titleOf("Mechanics/Kinematics.quirez")).toBe("Kinematics");
    expect(titleOf("Lab 1 — Pendulum.quire")).toBe("Lab 1 — Pendulum");
  });

  it("joins and recognises paths on macOS and Linux", () => {
    book("/Users/ana/Physics/");
    expect(absPath("Mechanics/Kinematics.quirez")).toBe("/Users/ana/Physics/Mechanics/Kinematics.quirez");
    expect(relOf("/Users/ana/Physics/Mechanics/Kinematics.quirez")).toBe("Mechanics/Kinematics.quirez");
    expect(relOf("/Users/ana/Physics2/Note.quire")).toBeNull();
    expect(relOf("/Users/ana/Physics/Mechanics")).toBeNull();
    expect(relOf(null)).toBeNull();
  });

  it("joins and recognises paths on Windows", () => {
    book("C:\\Users\\ana\\Physics");
    expect(absPath("Mechanics/Kinematics.quirez")).toBe("C:\\Users\\ana\\Physics\\Mechanics\\Kinematics.quirez");
    expect(relOf("C:\\Users\\ana\\Physics\\Mechanics\\Kinematics.quirez")).toBe("Mechanics/Kinematics.quirez");
  });

  it("walks the tree in sidebar order and finds the sections above a note", () => {
    book("/nb");
    expect(walk().map((n) => n.name)).toEqual(["Mechanics", "Forces", "Friction", "Kinematics", "Syllabus"]);
    expect(trail("Mechanics/Forces/Friction.quire").map((n) => n.name)).toEqual(["Mechanics", "Forces"]);
    expect(trail("Syllabus.quire")).toEqual([]);
  });
});

describe("organising", () => {
  const mech = "Mechanics";
  const forces = "Mechanics/Forces";
  const kin = "Mechanics/Kinematics.quirez";
  const syl = "Syllabus.quire";
  const fric = "Mechanics/Forces/Friction.quire";

  it("moves a section without what is inside it, in sidebar order", () => {
    book("/nb");
    expect(topmost([syl, fric, mech, "Gone.quire"])).toEqual([mech, syl]);
    expect(topmost([kin, fric])).toEqual([fric, kin]);
  });

  it("finds where a drop lands among the items that stay", () => {
    book("/nb");
    expect(dropPlace([syl], kin, "before")).toEqual({ to: mech, index: 1 });
    expect(dropPlace([syl], kin, "after")).toEqual({ to: mech, index: 2 });
    expect(dropPlace([syl], forces, "inside")).toEqual({ to: forces, index: 1 });
    expect(dropPlace([syl], null, "after")).toEqual({ to: "", index: 1 });
    // the dragged item doesn't count: below its own neighbour is one place on
    expect(dropPlace([forces], kin, "after")).toEqual({ to: mech, index: 1 });
    expect(dropPlace([mech], forces, "inside"), "into itself").toBeNull();
    expect(dropPlace([mech], fric, "before"), "inside itself").toBeNull();
    expect(dropPlace([kin], kin, "after"), "onto itself").toBeNull();
  });

  it("knows a drop that changes nothing", () => {
    book("/nb");
    expect(changesNothing([kin], mech, 1)).toBe(true);
    expect(changesNothing([kin], mech, 0)).toBe(false);
    expect(changesNothing([syl], mech, 2)).toBe(false);
  });

  it("picks a Shift range over the rows on screen", () => {
    book("/nb");
    setNb("expanded", { [mech]: true });
    select([forces]);
    expect(rangeTo(syl)).toEqual([forces, kin, syl]);
    expect(rangeTo(mech)).toEqual([mech, forces]);
    setNb("expanded", {});
  });
});

describe("trashing a note", () => {
  it("keeps unsaved edits marked, and saves them, when the Trash refuses", async () => {
    book("/nb");
    const listing = structuredClone(unwrap(nb.book));
    const rel = "Syllabus.quire";
    setNb("current", rel);
    loadDoc(
      { format: "quire/1", meta: {}, regions: [{ id: "a", kind: "math", at: [0, 0], expr: "x := 1" }] },
      absPath(rel),
    );
    updateRegion("a", { expr: "x := 2" });
    api.notebook.mockImplementation((op) =>
      op === "trash" ? Promise.reject(new Error("no Trash on this drive")) : Promise.resolve(listing),
    );
    // the write stays out until the test lets it land, so "still marked" is not a race
    const write = held<typeof saved>();
    api.save.mockImplementationOnce(write.ask);
    await trashItem(rel);
    expect(state.dirty).toBe(true);
    await vi.waitFor(() =>
      expect(api.save).toHaveBeenCalledWith("/nb/Syllabus.quire", expect.anything(), "/nb/Syllabus.quire", null, true),
    );
    expect(state.dirty).toBe(true);
    write.answer(0, saved);
    await vi.waitFor(() => expect(state.dirty).toBe(false));
  });
});

/** Answers that arrive when the test says so. */
function held<T>() {
  const waiting: ((v: T) => void)[] = [];
  const fails: ((e: Error) => void)[] = [];
  const ask = () =>
    new Promise<T>((resolve, reject) => {
      waiting.push(resolve);
      fails.push(reject);
    });
  return { ask, answer: (i: number, v: T) => waiting[i](v), fail: (i: number, e: Error) => fails[i](e) };
}

const saved = { stamp: null as string | null, warnings: [] as string[], conflict: false };
const opened = (doc: unknown) => ({ doc, stamp: null as string | null, warnings: [] as string[] });

const note = (expr: string) => ({
  format: "quire/1",
  meta: {},
  regions: [{ id: "a", kind: "math", at: [0, 0], expr }],
});

describe("opening notes", () => {
  // no page to fade in here
  beforeAll(() => vi.stubGlobal("matchMedia", () => ({ matches: true })));
  afterAll(() => vi.unstubAllGlobals());

  it("shows the note clicked last, whichever is read first", async () => {
    book("/nb");
    setNb("current", null);
    loadDoc(note("start") as never, null);
    const reads = held<unknown>();
    api.open.mockImplementation(reads.ask);
    const first = openNote("Syllabus.quire");
    const second = openNote("Mechanics/Kinematics.quirez");
    await vi.waitFor(() => expect(api.open).toHaveBeenCalledTimes(2));
    reads.answer(1, opened(note("kinematics")));
    await second;
    reads.answer(0, opened(note("syllabus")));
    await first;
    expect(nb.current).toBe("Mechanics/Kinematics.quirez");
    expect(state.path).toBe("/nb/Mechanics/Kinematics.quirez");
    expect(state.doc.regions[0].expr).toBe("kinematics");
    api.open.mockReset();
  });

  it("saves what was typed in the note while the next one was being read", async () => {
    book("/nb");
    setNb("current", null);
    api.open.mockResolvedValueOnce(opened(note("x := 1")));
    await openNote("Syllabus.quire");
    api.save.mockClear();
    const reads = held<unknown>();
    api.open.mockImplementation(reads.ask);
    const opening = openNote("Mechanics/Kinematics.quirez");
    await vi.waitFor(() => expect(api.open).toHaveBeenCalled());
    updateRegion("a", { expr: "x := 2" });
    reads.answer(0, opened(note("kinematics")));
    await opening;
    expect(state.doc.regions[0].expr).toBe("kinematics");
    const written = api.save.mock.calls.find(([path]) => path === "/nb/Syllabus.quire")?.[1] as {
      regions: { expr: string }[];
    };
    expect(written.regions[0].expr).toBe("x := 2");
    api.open.mockReset();
  });
});

describe("a note that could not be saved", () => {
  it("is saved again by itself, a few times", async () => {
    vi.useFakeTimers();
    try {
      book("/nb");
      setNb("current", "Syllabus.quire");
      loadDoc(note("x := 1") as never, "/nb/Syllabus.quire");
      updateRegion("a", { expr: "x := 2" });
      api.save.mockReset();
      api.save.mockRejectedValue(new Error("the drive is busy"));
      await flushSave();
      expect(api.save).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(2000);
      expect(api.save).toHaveBeenCalledTimes(2);
      api.save.mockResolvedValue(saved);
      await vi.advanceTimersByTimeAsync(4000);
      expect(api.save).toHaveBeenCalledTimes(3);
      expect(state.dirty).toBe(false);
      // bounded: a drive that stays away isn't asked forever
      updateRegion("a", { expr: "x := 3" });
      api.save.mockReset();
      api.save.mockRejectedValue(new Error("gone"));
      await flushSave();
      await vi.advanceTimersByTimeAsync(120_000);
      expect(api.save).toHaveBeenCalledTimes(5);
    } finally {
      vi.useRealTimers();
      api.save.mockReset();
      api.save.mockResolvedValue(saved);
      setNb("current", null);
    }
  });
});

describe("moves asked for one after another", () => {
  it("run one at a time", async () => {
    book("/nb");
    setNb("current", null);
    const moves = held<unknown>();
    const listing = structuredClone(unwrap(nb.book));
    api.notebook.mockImplementation((op) => (op === "move_many" ? moves.ask() : Promise.resolve(listing)));
    const first = moveItems(["Syllabus.quire"], "Mechanics");
    const second = moveItems(["Mechanics/Kinematics.quirez"], "");
    await vi.waitFor(() => expect(api.notebook.mock.calls.filter(([op]) => op === "move_many")).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 20));
    // the second waits for the first to be done
    expect(api.notebook.mock.calls.filter(([op]) => op === "move_many")).toHaveLength(1);
    moves.answer(0, ["Mechanics/Syllabus.quire"]);
    await first;
    await vi.waitFor(() => expect(api.notebook.mock.calls.filter(([op]) => op === "move_many")).toHaveLength(2));
    moves.answer(1, ["Kinematics.quirez"]);
    await second;
  });
});

describe("a name typed, then New section straight after", () => {
  it("renames first, and puts the section after the renamed note", async () => {
    const untitled = {
      name: "Physics",
      path: "/nb",
      children: [{ kind: "note", name: "Untitled", rel: "Untitled.quire" }],
    };
    const intro = { ...untitled, children: [{ kind: "note", name: "Intro", rel: "Intro.quire" }] };
    setNb("book", structuredClone(untitled) as never);
    setNb("current", "Untitled.quire");
    loadDoc({ format: "quire/1", meta: {}, regions: [] }, "/nb/Untitled.quire");
    const calls: string[] = [];
    let renamed = false;
    let finishRename: (rel: string) => void = () => {};
    api.notebook.mockImplementation((op, args) => {
      calls.push(op);
      if (op === "rename")
        return new Promise((done) => {
          finishRename = (rel) => {
            renamed = true;
            done(rel);
          };
        });
      if (op === "create_section") return Promise.resolve("New section");
      if (op === "list") return Promise.resolve(structuredClone(renamed ? intro : untitled));
      return Promise.resolve(args);
    });
    const naming = rename("Untitled.quire", "Intro");
    const making = newSection();
    // the section waits for the rename, which is still being written
    await vi.waitFor(() => expect(calls).toContain("rename"));
    expect(calls).not.toContain("create_section");
    finishRename("Intro.quire");
    await Promise.all([naming, making]);
    expect(calls.indexOf("create_section")).toBeGreaterThan(calls.indexOf("rename"));
    // beside the note as it is called now: right after it, not sorted before it
    expect(api.notebook).toHaveBeenCalledWith("create_section", expect.objectContaining({ dir: "", index: 1 }));
  });
});

describe("two renames of a note, the second asked for before the first is written", () => {
  it("both happen, the second under the name the first gave", async () => {
    const at = (name: string) => ({ name: "P", path: "/nb", children: [{ kind: "note", name, rel: `${name}.quire` }] });
    let name = "Untitled";
    setNb("book", null);
    setNb("book", at(name) as never);
    setNb("current", null);
    api.notebook.mockReset();
    api.notebook.mockImplementation(async (op, args) => {
      await new Promise((r) => setTimeout(r, 5));
      if (op !== "rename") return at(name);
      if (args.rel !== `${name}.quire`) throw new Error("not found");
      name = args.name as string;
      return `${name}.quire`;
    });
    await Promise.all([rename("Untitled.quire", "Draft"), rename("Untitled.quire", "Report")]);
    expect(name).toBe("Report");
    expect(nb.book!.children[0].rel).toBe("Report.quire");
    // and back to a name it had when that was asked for
    await Promise.all([rename("Report.quire", "Other"), rename("Report.quire", "Report")]);
    expect(name).toBe("Report");
  });
});

describe("the format of a new note", () => {
  const withNotes = (...rels: string[]) => {
    // replaced, not merged into the notebook before
    setNb("book", null);
    setNb("book", {
      name: "Physics",
      path: "/nb",
      children: rels.map((rel) => ({ kind: "note", name: rel.split(".")[0], rel })),
    } as never);
  };

  it("is a single file, unless the notebook only has folders (kept in Git)", () => {
    withNotes();
    expect(noteExt()).toBe("quirez");
    withNotes("Intro.quirez", "Forces.quire");
    expect(noteExt()).toBe("quirez");
    withNotes("Intro.quire", "Forces.quire");
    expect(noteExt()).toBe("quire");
  });
});

describe("edits made while the open note is being renamed", () => {
  /** The open note "Syllabus" with an edit not yet saved, and a rename the test lets finish. */
  async function renaming() {
    book("/nb");
    const listing = structuredClone(unwrap(nb.book)) as { children: { rel: string; name: string }[] };
    listing.children[1] = { ...listing.children[1], rel: "Renamed.quire", name: "Renamed" };
    const rename_ = held<string>();
    api.notebook.mockReset();
    api.notebook.mockImplementation((op) => (op === "rename" ? rename_.ask() : Promise.resolve(listing)));
    api.save.mockReset();
    api.save.mockResolvedValue(saved);
    setNb("current", "Syllabus.quire");
    loadDoc(note("x := 1") as never, "/nb/Syllabus.quire");
    const done = rename("Syllabus.quire", "Renamed");
    await vi.waitFor(() => expect(api.notebook.mock.calls.some(([op]) => op === "rename")).toBe(true));
    return { done, rename_ };
  }

  it("are not written to the old path, which would make a second copy, but to the new one", async () => {
    const { done, rename_ } = await renaming();
    updateRegion("a", { expr: "x := 2" });
    // autosave, a blur, a search: every way a save can be asked for while the disk is renaming
    await flushSave();
    await flushSave();
    expect(api.save).not.toHaveBeenCalled();
    rename_.answer(0, "Renamed.quire");
    await done;
    await flushSave();
    expect(api.save.mock.calls.map(([path]) => path)).toEqual(["/nb/Renamed.quire"]);
    expect((api.save.mock.calls[0][1] as { regions: { expr: string }[] }).regions[0].expr).toBe("x := 2");
    expect(state.dirty).toBe(false);
  });

  it("are saved to the new place before another note opens", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    const { done, rename_ } = await renaming();
    updateRegion("a", { expr: "x := 2" });
    api.open.mockReset();
    api.open.mockResolvedValue({ doc: note("other := 1"), stamp: "s", warnings: [] });
    const other = nb.book!.children[0].rel;
    const opening = openNote(other);
    await vi.waitFor(() => expect(api.open).toHaveBeenCalled());
    // the other note has been read, and the rename is still going: nothing takes the place of this one
    await new Promise((r) => setTimeout(r, 20));
    expect(nb.current).toBe("Syllabus.quire");
    rename_.answer(0, "Renamed.quire");
    await done;
    await opening;
    expect(nb.current).toBe(other);
    expect(api.save.mock.calls.map(([path]) => path)).toEqual(["/nb/Renamed.quire"]);
    expect((api.save.mock.calls[0][1] as { regions: { expr: string }[] }).regions[0].expr).toBe("x := 2");
    vi.unstubAllGlobals();
  });

  it("what was typed before the rename, behind a slow save, goes to the old file first, then nothing writes it again", async () => {
    book("/nb");
    const listing = structuredClone(unwrap(nb.book)) as { children: { rel: string; name: string }[] };
    listing.children[1] = { ...listing.children[1], rel: "Renamed.quire", name: "Renamed" };
    const rename_ = held<string>();
    const slow = held<typeof saved>();
    api.notebook.mockReset();
    api.notebook.mockImplementation((op) => (op === "rename" ? rename_.ask() : Promise.resolve(listing)));
    api.save.mockReset();
    api.save.mockImplementationOnce(slow.ask);
    api.save.mockResolvedValue(saved);
    setNb("current", "Syllabus.quire");
    loadDoc(note("x := 1") as never, "/nb/Syllabus.quire");
    updateRegion("a", { expr: "x := 2" });
    const first = flushSave();
    await vi.waitFor(() => expect(api.save).toHaveBeenCalledTimes(1));
    // typed while that save is slow; its own save waits behind it, and so does the rename
    updateRegion("a", { expr: "x := 3" });
    void flushSave();
    const done = rename("Syllabus.quire", "Renamed");
    slow.answer(0, saved);
    await first;
    await vi.waitFor(() => expect(api.notebook.mock.calls.some(([op]) => op === "rename")).toBe(true));
    // the rename is under way: the note's newest text is already in the old file
    const before = api.save.mock.calls.length;
    expect((api.save.mock.calls.at(-1)![1] as { regions: { expr: string }[] }).regions[0].expr).toBe("x := 3");
    updateRegion("a", { expr: "x := 4" });
    await flushSave();
    expect(api.save).toHaveBeenCalledTimes(before);
    rename_.answer(0, "Renamed.quire");
    await done;
    await flushSave();
    const paths = api.save.mock.calls.map(([path]) => path);
    expect(paths.slice(0, before).every((p) => p === "/nb/Syllabus.quire")).toBe(true);
    expect(paths.slice(before)).toEqual(["/nb/Renamed.quire"]);
    expect(state.dirty).toBe(false);
  });
});

describe("a note whose file changed on disk", () => {
  const changed = { stamp: "new", warnings: [] as string[], conflict: true };

  async function dirtyNote() {
    book("/nb");
    api.save.mockReset();
    api.save.mockResolvedValueOnce(changed);
    api.save.mockResolvedValue(saved);
    setNb("current", "Syllabus.quire");
    loadDoc(note("x := 1") as never, "/nb/Syllabus.quire");
    updateRegion("a", { expr: "x := 2" });
  }

  it("is not written over: the person is asked, and 'keep mine' writes it", async () => {
    await dirtyNote();
    const saving = flushSave();
    await vi.waitFor(() => expect(conflict()).not.toBeNull());
    expect(api.save).toHaveBeenCalledTimes(1);
    expect(state.dirty).toBe(true);
    conflict()!.answer("keep");
    await saving;
    expect(api.save).toHaveBeenCalledTimes(2);
    // the second asks for no check: the person chose
    expect(api.save.mock.calls[1][3]).toBeNull();
    expect(state.dirty).toBe(false);
  });

  it("stays unsaved and is left alone by autosave when the question is walked away from", async () => {
    await dirtyNote();
    const saving = flushSave();
    await vi.waitFor(() => expect(conflict()).not.toBeNull());
    conflict()!.answer("cancel");
    await saving;
    expect(state.dirty).toBe(true);
    await flushSave();
    expect(api.save).toHaveBeenCalledTimes(1);
    // Save asks again
    const again = flushSave(true);
    await vi.waitFor(() => expect(api.save).toHaveBeenCalledTimes(2));
    await again;
    expect(state.dirty).toBe(false);
    setConflict(null);
  });
});
