import { afterEach, describe, expect, it } from "vitest";
import { KEYED_COMMANDS } from "./commandList";
import { isCustom, keysOf, menuKeys, ownerOf, resetKeys, setKeys, withKeys } from "./hotkeys";
import { fixedUse } from "./shortcuts";

afterEach(() => void resetKeys());

describe("shortcuts in use", () => {
  it("are Quire's until one is chosen, and Quire's again when put back", () => {
    const own = keysOf("insert_plot");
    setKeys("insert_plot", "⌘J");
    expect(keysOf("insert_plot")).toBe("⌘J");
    expect(isCustom("insert_plot")).toBe(true);
    setKeys("insert_plot", own);
    expect(isCustom("insert_plot")).toBe(false);
  });

  it("are taken from the command that had them, both ways", () => {
    expect(ownerOf("⌘D", "insert_plot")).toBe("duplicate");
    setKeys("insert_plot", "⌘D");
    expect(keysOf("duplicate")).toBe("");
    expect(withKeys("Duplicate", "duplicate")).toBe("Duplicate");
    expect(menuKeys()).toEqual({ insert_plot: "CmdOrCtrl+D", duplicate: "" });
    // back to its default: the plot is left with none, not both with the same
    expect(ownerOf("⌘D", "duplicate")).toBe("insert_plot");
    setKeys("duplicate", "⌘D");
    expect([keysOf("duplicate"), keysOf("insert_plot")]).toEqual(["⌘D", ""]);
  });

  it("a command with no keys of its own goes back to none, whoever else has none", () => {
    setKeys("duplicate", "");
    expect(ownerOf("", "insert_solve")).toBe("");
    setKeys("insert_solve", "⌥S");
    setKeys("insert_solve", "");
    expect(isCustom("insert_solve")).toBe(false);
    expect(isCustom("duplicate")).toBe(true);
  });

  it("no two commands ever share keys, whatever is chosen and put back", () => {
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const pool = ["", "⌘J", "⌘D", "F5", "⌥S", "⇧⌘M", "⌥⌘T", "⌘S", "⌥⇧⌘T", "F3", "⌘="];
    for (let i = 0; i < 4000; i++) {
      const id = KEYED_COMMANDS[rnd(KEYED_COMMANDS.length)].id;
      setKeys(id, pool[rnd(pool.length)]);
      if (i % 20) continue;
      const used = KEYED_COMMANDS.map((c) => keysOf(c.id)).filter(Boolean);
      expect(new Set(used).size).toBe(used.length);
      if (!(i % 400)) resetKeys();
    }
  });

  it("the list has each command once, none with fixed keys", () => {
    const ids = KEYED_COMMANDS.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) for (const mac of [true, false]) expect(fixedUse(keysOf(id), mac, false), id).toBeNull();
  });
});
