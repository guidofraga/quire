import { describe, expect, it } from "vitest";
import { parsePrefs, prefs, resetPrefs, setPref, withDefaults } from "./settings";
import type { Doc } from "./types";

describe("math editor preference", () => {
  it("is in place for a fresh install", () => {
    expect(parsePrefs(null).mathEditor).toBe("inPlace");
    expect(parsePrefs("{}").mathEditor).toBe("inPlace");
  });

  it("moves existing installs to in place, whatever the 0.7 preview setting was", () => {
    for (const mathInPlace of [false, true]) {
      const p = parsePrefs(JSON.stringify({ theme: "dark", mathInPlace }));
      expect(p.mathEditor).toBe("inPlace");
      expect(p.theme).toBe("dark");
      // and the old key is not carried forward when the preferences are saved back
      expect("mathInPlace" in p).toBe(false);
    }
  });

  it("keeps the classic editor once it is chosen, saved back with the rest", () => {
    const migrated = parsePrefs(JSON.stringify({ mathInPlace: false }));
    const chosen = { ...migrated, mathEditor: "linear" };
    expect(parsePrefs(JSON.stringify(chosen)).mathEditor).toBe("linear");
  });

  it("ignores a value it doesn't know and unreadable storage", () => {
    expect(parsePrefs(JSON.stringify({ mathEditor: "other" })).mathEditor).toBe("inPlace");
    expect(parsePrefs("{not json").mathEditor).toBe("inPlace");
  });
});

describe("new documents' font", () => {
  const blank: Doc = { format: "quire/1", styles: { typography: 2 }, regions: [] };

  it("reads the text font stored before the picker, as it was typed", () => {
    expect(parsePrefs(JSON.stringify({ font: "Arial" })).font).toBe("Arial");
    expect(parsePrefs("{}").font).toBe("");
  });

  it("writes the preset's font into new documents, and the default face as nothing", () => {
    setPref("font", "Quire Sans");
    expect(withDefaults(blank).styles).toEqual({ typography: 2, body: { font: "Quire Sans" } });
    setPref("font", "Calibri");
    setPref("size", 11);
    expect(withDefaults(blank).styles).toEqual({ typography: 2, body: { font: "Calibri", size: 11 } });
    // "Quire Text", typed in the old field, is the default
    setPref("font", "Quire Text");
    setPref("size", 0);
    expect(withDefaults(blank).styles).toEqual({ typography: 2 });
    resetPrefs();
    expect(withDefaults(blank).styles).toEqual({ typography: 2 });
  });
});

describe("shortcuts chosen in Settings ▸ Keyboard", () => {
  it("are kept, without what isn't a shortcut", () => {
    const keys = { insert_plot: ["⌘D", "F5", "F5", "D", 4], duplicate: [], save: ["S"], open: 3, help: ["⇧⌘/", "F4"] };
    // a default is kept with those added to it, even one that can't be chosen
    const kept = { insert_plot: ["⌘D", "F5"], duplicate: [], help: ["⇧⌘/", "F4"] };
    expect(parsePrefs(JSON.stringify({ keys })).keys).toEqual(kept);
    // when a command had one shortcut, it was stored alone
    const one = { insert_plot: "⌘D", duplicate: "", save: "S" };
    expect(parsePrefs(JSON.stringify({ keys: one })).keys).toEqual({ insert_plot: ["⌘D"], duplicate: [] });
    for (const bad of [null, "x", 4, ["⌘D", 2]]) expect(() => parsePrefs(JSON.stringify({ keys: bad }))).not.toThrow();
    expect(parsePrefs(JSON.stringify({ keys: null, theme: "dark" }))).toMatchObject({ keys: {}, theme: "dark" });
  });

  it("are replaced whole, one put back to the default included, and go with all defaults", () => {
    setPref("keys", { insert_plot: ["⌘D"], duplicate: [] });
    setPref("keys", { duplicate: [] });
    expect({ ...prefs.keys }).toEqual({ duplicate: [] });
    resetPrefs();
    expect({ ...prefs.keys }).toEqual({});
    // and the defaults were not changed by it
    setPref("keys", { open: ["F5"] });
    expect(parsePrefs(null).keys).toEqual({});
    resetPrefs();
  });
});
