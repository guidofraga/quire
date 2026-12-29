import { afterEach, describe, expect, it } from "vitest";
import { KEYED_COMMANDS } from "./commandList";
import { isMac } from "./api";
import {
  addKeys,
  allKeys,
  alsoWith,
  isCustom,
  keysOf,
  menuKeys,
  pressedCommand,
  removeKeys,
  resetKeys,
  runs,
  withKeys,
} from "./hotkeys";
import { prefs, setPref } from "./settings";
import { defaultKeys, fixedUse } from "./shortcuts";

afterEach(() => void resetKeys());

describe("shortcuts in use", () => {
  it("are Quire's with those added, and Quire's again when put back", () => {
    const own = keysOf("insert_plot");
    addKeys("insert_plot", "⌘J");
    expect(allKeys("insert_plot")).toEqual([own, "⌘J"]);
    // the first is the one shown
    expect(keysOf("insert_plot")).toBe(own);
    expect(isCustom("insert_plot")).toBe(true);
    addKeys("insert_plot", "F5", own);
    expect(allKeys("insert_plot")).toEqual(["F5", "⌘J"]);
    resetKeys("insert_plot");
    expect(allKeys("insert_plot")).toEqual([own]);
    addKeys("insert_plot", "⌘J");
    removeKeys("insert_plot", "⌘J");
    expect(isCustom("insert_plot")).toBe(false);
  });

  it("leave alone those of a command this version hasn't, and keep them for one that has", () => {
    setPref("keys", { from_another_version: ["⌘S"] });
    expect(runs("⌘S")).toBe("save");
    const press = { key: "s", metaKey: isMac, ctrlKey: !isMac, altKey: false, shiftKey: false };
    expect(pressedCommand(press as KeyboardEvent)).toBe("save");
    addKeys("insert_plot", "⌘J");
    expect(prefs.keys.from_another_version).toEqual(["⌘S"]);
  });

  it("of two commands run and are shown on one, and are back when it lets them go", () => {
    addKeys("insert_plot", "⌘D");
    expect(alsoWith("⌘D", "insert_plot")).toEqual(["duplicate"]);
    expect(runs("⌘D")).toBe("insert_plot");
    expect(allKeys("duplicate")).toEqual(["⌘D"]);
    expect(withKeys("Duplicate", "duplicate")).toBe("Duplicate");
    // the menu's own keys for the plot stay; Duplicate must not answer to its own
    expect(menuKeys()).toEqual({ duplicate: "" });
    removeKeys("insert_plot", "⌘D");
    expect([runs("⌘D"), keysOf("duplicate")]).toEqual(["duplicate", "⌘D"]);
    expect(menuKeys()).toEqual({});
  });

  it("of two that chose them run the last, whichever was changed first", () => {
    addKeys("insert_solve", "⌘J");
    addKeys("insert_plot", "⌘J");
    expect(runs("⌘J")).toBe("insert_plot");
    addKeys("insert_solve", "⌘J");
    expect(runs("⌘J")).toBe("insert_solve");
  });

  it("a command with no keys of its own goes back to none", () => {
    addKeys("insert_solve", "⌥S");
    removeKeys("insert_solve", "⌥S");
    expect(isCustom("insert_solve")).toBe(false);
    removeKeys("duplicate", "⌘D");
    expect([isCustom("duplicate"), keysOf("duplicate")]).toEqual([true, ""]);
  });

  it("what is shown always runs its command, in the menu too, whatever is chosen, taken away and put back", () => {
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const pool = ["⌘J", "⌘D", "F5", "⌥S", "⇧⌘M", "⌥⌘T", "⌘S", "⌥⇧⌘T", "F3", "⌘="];
    const wrong: string[] = [];
    for (let i = 0; i < 1500; i++) {
      const { id } = KEYED_COMMANDS[rnd(KEYED_COMMANDS.length)];
      const [keys, own] = [pool[rnd(pool.length)], allKeys(id)];
      const what = rnd(6);
      if (what < 3) addKeys(id, keys, what === 2 ? own[0] : "");
      else if (what < 5 && own.length) removeKeys(id, own[rnd(own.length)]);
      else resetKeys(id);
      if (i % 20) continue;
      const menu = menuKeys();
      const shown = KEYED_COMMANDS.map((c) => [c.id, keysOf(c.id)]);
      const used = shown.map(([, k]) => k).filter(Boolean);
      if (new Set(used).size !== used.length) wrong.push(`${i}: two commands show the same keys`);
      for (const [c, k] of shown) {
        if (new Set(allKeys(c)).size !== allKeys(c).length) wrong.push(`${i}: ${c} has keys twice`);
        if (k && ![c, ""].includes(runs(k))) wrong.push(`${i}: ${c} shows ${k}, which run ${runs(k)}`);
        // an item the menu isn't told about keeps its own keys: they must be the ones shown
        if (!Object.hasOwn(menu, c) && k !== defaultKeys(c, isMac)) wrong.push(`${i}: the menu has ${c} wrong`);
      }
      if (!(i % 400)) resetKeys();
    }
    expect(wrong).toEqual([]);
  });

  it("the list has each command once, none with fixed keys", () => {
    const ids = KEYED_COMMANDS.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) for (const mac of [true, false]) expect(fixedUse(keysOf(id), mac, false), id).toBeNull();
  });
});
