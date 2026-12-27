import { describe, expect, it } from "vitest";
import { type Keys, shortcutCommand, shortcutLabel, textShortcut } from "./shortcuts";
import menu from "../src-tauri/src/main.rs?raw";

// The native menu's shortcuts, read from the desktop app's source so the two can't drift. An item
// either has one (`Some("CmdOrCtrl+D")`) or one for the Mac and one elsewhere
// (`Some(if mac { "Cmd+G" } else { "F3" })`): both are read.
const accelerators = [
  ...menu.matchAll(/item\(app, &l, "([a-z_]+)", Some\((?:"([^"]+)"|if mac \{ "([^"]+)" \} else \{ "([^"]+)" \})\)\)/g),
].map(([, id, both, mac, other]) => ({ id, mac: both ?? mac, other: both ?? other }));

// The editors have these; the page doesn't run them (shortcuts.ts), nor the palette's own key
const LEFT_TO_OTHERS = new Set(["fmt_bold", "fmt_italic", "fmt_underline", "command_palette"]);

/** The key press an accelerator like "CmdOrCtrl+Shift+M" makes on a Mac or elsewhere. */
function press(accel: string, mac: boolean): Keys {
  const parts = accel.split("+").map((p) => (p === "Cmd" ? "CmdOrCtrl" : p));
  const last = parts[parts.length - 1];
  const shift = parts.includes("Shift");
  const punctuation: Record<string, [string, string]> = {
    Backslash: ["Backslash", "\\"],
    "=": ["Equal", "="],
    "-": ["Minus", "-"],
    "'": ["Quote", "'"],
    ",": ["Comma", ","],
    "/": ["Slash", "/"],
  };
  const [code, key] = /^F\d+$/.test(last)
    ? [last, last]
    : /^[A-Z]$/.test(last)
      ? [`Key${last}`, shift ? last : last.toLowerCase()]
      : /^\d$/.test(last)
        ? [`Digit${last}`, last]
        : punctuation[last];
  return {
    key,
    code,
    ctrlKey: !mac,
    metaKey: mac,
    shiftKey: shift,
    altKey: parts.includes("Alt"),
  };
}

describe("shortcutCommand", () => {
  it("finds the menu's shortcuts in main.rs", () => {
    expect(accelerators.length).toBeGreaterThan(30);
  });

  it("reads the items that differ by platform: Find Next and Help", () => {
    const find = accelerators.find((a) => a.id === "find_next");
    expect(find).toEqual({ id: "find_next", mac: "Cmd+G", other: "F3" });
    expect(accelerators.find((a) => a.id === "help")).toEqual({ id: "help", mac: "Cmd+Shift+/", other: "F1" });
  });

  for (const mac of [false, true]) {
    it(`runs every menu shortcut from the page (${mac ? "Mac" : "Windows and Linux"})`, () => {
      const wrong = accelerators
        .filter(({ id }) => !LEFT_TO_OTHERS.has(id))
        .map(({ id, mac: m, other }) => {
          const accel = mac ? m : other;
          return { id, accel, got: shortcutCommand(press(accel, mac), mac) };
        })
        .filter(({ id, got }) => id !== got);
      expect(wrong).toEqual([]);
    });
  }

  it("has the four Windows reported missing (#168)", () => {
    const win = (code: string): Keys => ({
      key: code.slice(3),
      code,
      ctrlKey: true,
      metaKey: false,
      shiftKey: true,
      altKey: false,
    });
    expect(shortcutCommand(win("KeyM"), false)).toBe("insert_math");
    expect(shortcutCommand(win("KeyT"), false)).toBe("insert_text");
    expect(shortcutCommand(win("KeyI"), false)).toBe("insert_image");
    expect(shortcutCommand(win("KeyP"), false)).toBe("page_view");
  });

  it("leaves Ctrl+G to math on Windows, and Ctrl+Y isn't Redo on a Mac", () => {
    const g: Keys = { key: "g", code: "KeyG", ctrlKey: true, metaKey: false, shiftKey: false, altKey: false };
    expect(shortcutCommand(g, false)).toBe("");
    const y: Keys = { key: "y", code: "KeyY", ctrlKey: false, metaKey: true, shiftKey: false, altKey: false };
    expect(shortcutCommand(y, true)).toBe("");
  });

  it("makes Ctrl+Y Redo only off a Mac, and not with Shift or Alt", () => {
    const y: Keys = { key: "y", code: "KeyY", ctrlKey: true, metaKey: false, shiftKey: false, altKey: false };
    expect(shortcutCommand(y, false)).toBe("redo");
    expect(shortcutCommand({ ...y, shiftKey: true }, false)).toBe("");
    expect(shortcutCommand({ ...y, ctrlKey: false, metaKey: true }, true)).toBe("");
  });

  it("ignores plain typing and the other modifier", () => {
    const m: Keys = { key: "M", code: "KeyM", ctrlKey: false, metaKey: false, shiftKey: true, altKey: false };
    expect(shortcutCommand(m, false)).toBe("");
    // Ctrl on a Mac is not ⌘
    expect(shortcutCommand({ ...m, ctrlKey: true }, true)).toBe("");
  });

  it("follows the keyboard's layout for letters", () => {
    // on AZERTY the key in QWERTY's Q position types A: Ctrl+A is Select All, not nothing
    const azertyA: Keys = { key: "a", code: "KeyQ", ctrlKey: true, metaKey: false, shiftKey: false, altKey: false };
    expect(shortcutCommand(azertyA, false)).toBe("select_all");
    // ⌥⌘F types ƒ on a Mac: the key's position says F
    const optF: Keys = { key: "ƒ", code: "KeyF", ctrlKey: false, metaKey: true, shiftKey: false, altKey: true };
    expect(shortcutCommand(optF, true)).toBe("find_replace");
  });

  it("takes Ctrl or ⌘ in a browser, but only ⌘ for the Mac desktop app", () => {
    const save: Keys = { key: "s", code: "KeyS", ctrlKey: true, metaKey: false, shiftKey: false, altKey: false };
    expect(shortcutCommand(save, true, true)).toBe("save");
    expect(shortcutCommand(save, true)).toBe("");
    // Ctrl+G stays Greek in math even in a browser on a Mac
    expect(shortcutCommand({ ...save, key: "g", code: "KeyG" }, true, true)).toBe("");
  });

  describe("AltGr (U1)", () => {
    const altGr = (key: string, code: string, state = false): Keys => ({
      key,
      code,
      ctrlKey: true,
      metaKey: false,
      shiftKey: false,
      altKey: true,
      getModifierState: (k) => state && k === "AltGraph",
    });
    const cases: [string, string, string, string][] = [
      ["German }", "}", "Digit0", ""],
      ["German \\", "\\", "Minus", ""],
      ["German {", "{", "Digit7", ""],
      ["German @", "@", "KeyQ", ""],
      ["Spanish \\", "\\", "Backquote", ""],
      ["French AZERTY \\", "\\", "Digit8", ""],
      ["French AZERTY @", "@", "Digit0", ""],
      ["Polish ń", "ń", "KeyN", ""],
      ["Polish ą", "ą", "KeyA", ""],
    ];
    for (const [name, key, code] of cases) {
      it(`types ${name} (identified by what the key typed)`, () => {
        expect(shortcutCommand(altGr(key, code), false)).toBe("");
        expect(shortcutCommand(altGr(key, code), false, true)).toBe("");
      });
      it(`types ${name} (identified by AltGraph)`, () => {
        expect(shortcutCommand(altGr(key, code, true), false)).toBe("");
      });
    }
    it("lets AltGraph alone decide even when the key is a letter", () => {
      expect(shortcutCommand(altGr("n", "KeyN", true), false)).toBe("");
    });
    it("treats a dead key with Ctrl+Alt as typing", () => {
      expect(shortcutCommand(altGr("Dead", "Quote"), false)).toBe("");
    });
    it("keeps the real Ctrl+Alt shortcuts on a US keyboard", () => {
      expect(shortcutCommand(altGr("t", "KeyT"), false)).toBe("insert_table");
      expect(shortcutCommand(altGr("T", "KeyT"), false)).toBe("insert_table");
      expect(shortcutCommand(altGr("i", "KeyI"), false)).toBe("toggle_inspector");
      expect(shortcutCommand(altGr(",", "Comma"), false)).toBe("document_settings");
    });
    it("comments with Ctrl+Alt+M, and types µ on a German keyboard", () => {
      expect(shortcutCommand(altGr("m", "KeyM"), false)).toBe("insert_comment");
      expect(shortcutCommand(altGr("µ", "KeyM"), false)).toBe("");
    });
    it("types a backslash wherever AltGr has it, and Ctrl+Alt+\\ is focus mode where the key is its own", () => {
      // Spanish: AltGr+º; Swiss: AltGr+<; and by its state on a key that could be either
      expect(shortcutCommand(altGr("\\", "Backquote"), false, true)).toBe("");
      expect(shortcutCommand(altGr("\\", "IntlBackslash"), false, true)).toBe("");
      expect(shortcutCommand(altGr("\\", "Backslash", true), false, true)).toBe("");
      expect(shortcutCommand(altGr("\\", "Backslash"), false)).toBe("focus_mode");
    });
    it("keeps Ctrl+Alt+letter on a German keyboard (letters are not AltGr there)", () => {
      expect(shortcutCommand(altGr("t", "KeyT"), false)).toBe("insert_table");
    });
    it("leaves plain Ctrl shortcuts on those layouts alone", () => {
      const ctrl = (key: string, code: string): Keys => ({ ...altGr(key, code), altKey: false });
      expect(shortcutCommand(ctrl("0", "Digit0"), false)).toBe("zoom_reset");
      expect(shortcutCommand(ctrl("ß", "Minus"), false)).toBe("zoom_out");
      expect(shortcutCommand(ctrl("n", "KeyN"), false)).toBe("new");
    });
  });
});

describe("text formatting keys (U8, U9)", () => {
  it("never collide with a page or menu shortcut", () => {
    const k = (key: string, code: string, shift: boolean, alt: boolean): Keys => ({
      key,
      code,
      ctrlKey: true,
      metaKey: false,
      shiftKey: shift,
      altKey: alt,
    });
    const text: Keys[] = [
      k("*", "Digit8", true, false),
      k("&", "Digit7", true, false),
      k("X", "KeyX", true, false),
      k("K", "KeyK", true, false),
      k(".", "Period", false, false),
      k("≥", "Period", false, true),
      k("1", "Digit1", false, true),
      k("2", "Digit2", false, true),
      k("3", "Digit3", false, true),
      k("0", "Digit0", false, true),
    ];
    // Ctrl+Alt+digit and Ctrl+Alt+. with an AltGr-typed character are typing, the rest are not commands
    expect(text.map((e) => shortcutCommand(e, false))).toEqual(text.map(() => ""));
    expect(text.map((e) => shortcutCommand({ ...e, ctrlKey: false, metaKey: true }, true))).toEqual(text.map(() => ""));
  });
});

describe("shortcutLabel", () => {
  it("shows a shortcut as the Mac draws it", () => {
    expect(shortcutLabel("⌥⌘\\", true)).toBe("⌥⌘\\");
  });

  it("names the keys everywhere else, Ctrl first", () => {
    expect(shortcutLabel("⌘S", false)).toBe("Ctrl+S");
    expect(shortcutLabel("⌥⌘\\", false)).toBe("Ctrl+Alt+\\");
    expect(shortcutLabel("⇧⌘Z", false)).toBe("Ctrl+Shift+Z");
    expect(shortcutLabel("⌘↩", false)).toBe("Ctrl+Enter");
  });

  it("leaves keys without a modifier as they are", () => {
    expect(shortcutLabel("F3", false)).toBe("F3");
  });
});

describe("textShortcut", () => {
  const press = (key: string, code: string, mods: Partial<Keys> = {}): Keys => ({
    key,
    code,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    ...mods,
  });

  it("knows a selected text box's shortcuts on each system", () => {
    expect(textShortcut(press("¡", "Digit1", { metaKey: true, altKey: true }), true)).toBe("fmt_h1");
    expect(textShortcut(press("1", "Digit1", { ctrlKey: true, altKey: true }), false)).toBe("fmt_h1");
    expect(textShortcut(press("b", "KeyB", { metaKey: true }), true)).toBe("fmt_bold");
    expect(textShortcut(press("&", "Digit7", { ctrlKey: true, shiftKey: true }), false)).toBe("fmt_numbers");
  });

  it("leaves AltGr, other keys and the other system's key alone", () => {
    expect(textShortcut(press("}", "Digit0", { ctrlKey: true, altKey: true }), false)).toBe("");
    expect(textShortcut(press("0", "Digit0", { metaKey: true }), true)).toBe("");
    expect(textShortcut(press("b", "KeyB", { ctrlKey: true }), true)).toBe("");
  });
});
