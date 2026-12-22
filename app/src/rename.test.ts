import { beforeEach, describe, expect, it, vi } from "vitest";
import { acceptRename, askRename, defined, offer, renamable, renamePending, typeName, wentOn } from "./rename";
import { api } from "./api";
import { commitEditing, layout, loadDoc, setLive, startEditing, state, undo } from "./store";
import type { Region, Rename } from "./types";

const doc = (regions: Region[]) => loadDoc({ format: "quire/1", regions }, null);
const settle = () => vi.waitFor(() => expect(renamePending()).toBe(false));
const region = (id: string) => layout().byId.get(id)!.region;

const found = (edits: Rename["edits"], more: Partial<Rename> = {}): Rename => ({ uses: edits.length, edits, ...more });
const edit = (regionId: string, pointer: string, was: string, text: string) => ({ regionId, pointer, was, text });

describe("renaming a variable", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    wentOn();
    doc([
      { id: "a", kind: "math", at: [0, 0], expr: "L := 2 m" },
      { id: "b", kind: "math", at: [0, 40], expr: "L*3" },
      { id: "t", kind: "table", at: [0, 80], rows: [["=L"]], name: "T" },
    ]);
  });

  it("reads what a line defines", () => {
    expect(defined("L.total := 2 m")).toEqual({ name: "L.total", params: null });
    expect(defined("  σ_1 ≡ 3")).toEqual({ name: "σ_1", params: null });
    expect(defined("f(x, y) := x*y")).toEqual({ name: "f", params: 2 });
    for (const none of ["L*3", "v[1] := 2", "[x; y] := z", "a == b", "", undefined]) expect(defined(none)).toBeNull();
    expect(renamable(region("t"))).toBe("T");
    expect(renamable(region("b"))).toBeNull();
  });

  const change = (to: string) => {
    startEditing("a");
    setLive("a", to);
    commitEditing();
  };

  it("offers the new name to the uses, and the whole change is one undo step", async () => {
    const edits = [edit("b", "/expr", "L*3", "W*3"), edit("t", "/rows/0/0", "=L", "=W")];
    const rename = vi.spyOn(api, "rename").mockResolvedValue(found(edits));
    change("W := 2 m");
    await settle();
    expect(rename.mock.calls[0].slice(1)).toEqual(["a", "L", "W"]);
    expect(offer()).toMatchObject({ id: "a", from: "L", to: "W", uses: 2, asking: false });
    await acceptRename();
    expect(offer()).toBeNull();
    expect([region("b").expr, region("t").rows]).toEqual(["W*3", [["=W"]]]);
    undo();
    expect(state.doc.regions.map((r) => r.expr ?? r.rows)).toEqual(["L := 2 m", "L*3", [["=L"]]]);
  });

  it("asks nothing when the name stays, or it is another kind of definition", async () => {
    const rename = vi.spyOn(api, "rename").mockResolvedValue(found([]));
    change("L := 3 m");
    change("L(x) := 3 m");
    change("2 m");
    await settle();
    expect(rename).not.toHaveBeenCalled();
  });

  it("drops an answer that comes after more typing", async () => {
    vi.spyOn(api, "rename").mockResolvedValue(found([edit("b", "/expr", "L*3", "W*3")]));
    change("W := 2 m");
    wentOn();
    await settle();
    expect(offer()).toBeNull();
  });

  it("writes only over what the engine read", async () => {
    vi.spyOn(api, "rename").mockResolvedValue(found([edit("b", "/expr", "L*4", "W*4")]));
    change("W := 2 m");
    await settle();
    await acceptRename();
    expect(region("b").expr).toBe("L*3");
  });

  it("does nothing with a name that is taken", async () => {
    const taken = { kind: "defined", regionId: "t" } as const;
    vi.spyOn(api, "rename").mockResolvedValue(found([edit("b", "/expr", "L*3", "W*3")], { taken }));
    askRename("a");
    await typeName("W");
    await acceptRename();
    expect(region("b").expr).toBe("L*3");
    expect(offer()?.found?.taken).toEqual(taken);
  });
});
