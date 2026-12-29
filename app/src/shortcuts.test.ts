import { describe, expect, it } from "vitest";
import {
  accelerator,
  hasKeys,
  heldKeys,
  searchedKeys,
  writtenKeys,
  chosenKeys,
  commandFor,
  commandsWith,
  defaultKeys,
  fixedUse,
  isShortcut,
  type Keys,
  shortcutCommand,
  shortcutLabel,
  textKeys,
  textShortcut,
} from "./shortcuts";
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

  it("shows the menu's shortcuts, those of its text commands too", () => {
    const written = (a: string) =>
      (a.includes("Alt+") ? "⌥" : "") +
      (a.includes("Shift+") ? "⇧" : "") +
      (/Cmd/.test(a) ? "⌘" : "") +
      a.split("+").at(-1)!.replace("Backslash", "\\");
    for (const { id, mac, other } of accelerators.filter((a) => a.id !== "command_palette")) {
      expect(defaultKeys(id, true) || textKeys(id), id).toBe(written(mac));
      expect(defaultKeys(id, false) || textKeys(id), id).toBe(written(other));
    }
  });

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

describe("shortcuts of the user's own (Settings ▸ Keyboard)", () => {
  const press = (key: string, code: string, mods: Partial<Keys> = {}): Keys => ({
    key,
    code,
    ctrlKey: true,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    ...mods,
  });

  it("run the command they were given to, and no longer what they did", () => {
    const custom = { insert_plot: ["⌘D"], duplicate: [] };
    expect(shortcutCommand(press("d", "KeyD"), false, false, custom)).toBe("insert_plot");
    // the plot's own keys are free, and other commands keep theirs
    expect(shortcutCommand(press("p", "KeyP", { altKey: true }), false, false, custom)).toBe("");
    expect(shortcutCommand(press("s", "KeyS"), false, false, custom)).toBe("save");
  });

  it("take the other ways to press a shortcut with it", () => {
    const custom = { zoom_in: ["⌘J"], help: [], find_next: ["F4"] };
    expect(shortcutCommand(press("+", "Equal", { shiftKey: true }), false, false, custom)).toBe("");
    expect(shortcutCommand(press("F1", "F1", { ctrlKey: false }), false, false, custom)).toBe("");
    expect(shortcutCommand(press("F3", "F3", { ctrlKey: false }), false, false, custom)).toBe("");
    expect(shortcutCommand(press("F4", "F4", { ctrlKey: false }), false, false, custom)).toBe("find_next");
  });

  it("leave typing alone: AltGr, plain letters, the other system's key", () => {
    const custom = { insert_plot3d: ["⌥⌘Q"], insert_solve: ["⌘J"] };
    expect(shortcutCommand(press("@", "KeyQ", { altKey: true }), false, false, custom)).toBe("");
    expect(shortcutCommand(press("q", "KeyQ", { altKey: true }), false, false, custom)).toBe("insert_plot3d");
    expect(shortcutCommand(press("j", "KeyJ", { ctrlKey: false }), false, false, custom)).toBe("");
    expect(shortcutCommand(press("j", "KeyJ"), true, false, custom)).toBe("");
  });

  it("with ⌥ alone run only when chosen, and ⌃⌥ and AltGr are not ⌥", () => {
    const s = press("ß", "KeyS", { ctrlKey: false, altKey: true });
    expect(shortcutCommand(s, true)).toBe("");
    expect(shortcutCommand(s, true, false, { insert_solve: ["⌥S"] })).toBe("insert_solve");
    expect(shortcutCommand({ ...s, ctrlKey: true }, true, false, { insert_solve: ["⌥S"] })).toBe("");
    const altGr = { ...s, getModifierState: (k: string) => k === "AltGraph" };
    expect(shortcutCommand(altGr, false, false, { insert_solve: ["⌥S"] })).toBe("");
  });

  it("can be more than one, the default and its other ways to press it kept with them", () => {
    const custom = { zoom_in: ["⌘=", "⌘J"], help: ["⌥H"] };
    const run = (e: Keys) => shortcutCommand(e, false, false, custom);
    expect([run(press("=", "Equal")), run(press("+", "Equal", { shiftKey: true })), run(press("j", "KeyJ"))]).toEqual([
      "zoom_in",
      "zoom_in",
      "zoom_in",
    ]);
    // the default taken away goes with its other ways
    expect(run(press("F1", "F1", { ctrlKey: false }))).toBe("");
  });

  it("of two commands run the one that chose them, and of two that did the last", () => {
    expect(commandFor("⌘D", true, { insert_plot: ["⌥⌘P", "⌘D"] })).toBe("insert_plot");
    // more keys for the command they come with don't take them back
    expect(commandFor("⌘D", true, { insert_plot: ["⌘D"], duplicate: ["⌘D", "⌘J"] })).toBe("insert_plot");
    expect(commandFor("⌘J", true, { insert_plot: ["⌘J"], insert_solve: ["⌘J"] })).toBe("insert_solve");
    expect(commandsWith("⌘D", true, { insert_plot: ["⌘D"] })).toEqual(["duplicate", "insert_plot"]);
    expect(commandsWith("⌘D", true, { duplicate: [] })).toEqual([]);
  });

  it("are read from a press, or refused with the reason", () => {
    expect(chosenKeys(press("j", "KeyJ"), false)).toEqual({ keys: "⌘J" });
    expect(chosenKeys(press("J", "KeyJ", { shiftKey: true, altKey: true }), false)).toEqual({ keys: "⌥⇧⌘J" });
    const arrow = (mods: Partial<Keys>) => press("ArrowRight", "ArrowRight", { ctrlKey: false, ...mods });
    expect(chosenKeys(arrow({ metaKey: true, altKey: true }), true)).toEqual({ keys: "⌥⌘→" });
    expect(chosenKeys(arrow({ ctrlKey: true, altKey: true, shiftKey: true }), false)).toEqual({ keys: "⌥⇧⌘→" });
    expect(isShortcut("⌥⌘→") && isShortcut("⌥⇧⌘↑")).toBe(true);
    expect(accelerator("⌥⌘→", true)).toBe("CmdOrCtrl+Alt+ArrowRight");
    expect(shortcutLabel("⌥⌘→", false)).toBe("Ctrl+Alt+→");
    // the ones that move or select stay as they are, and say so
    for (const mods of [{ metaKey: true }, { metaKey: true, shiftKey: true }, { altKey: true }]) {
      const pressed = chosenKeys(arrow(mods), true) as { keys: string };
      expect(fixedUse(pressed.keys, true, false)).toBe("keyboard.fixed.arrows");
      expect(isShortcut(pressed.keys)).toBe(false);
      expect(searchedKeys(arrow(mods), true)).toBe("");
    }
    expect(searchedKeys(arrow({ metaKey: true, altKey: true }), true)).toBe("⌥⌘→");
    expect(chosenKeys(arrow({}), true)).toEqual({ no: "form" });
    expect(chosenKeys(press("F5", "F5", { ctrlKey: false }), false)).toEqual({ keys: "F5" });
    expect(chosenKeys(press("@", "KeyQ", { altKey: true }), false)).toEqual({ no: "typed" });
    for (const e of [
      press("j", "KeyJ", { ctrlKey: false }),
      press("Enter", "Enter"),
      // a Brazilian keyboard's ; is where a US one has /
      press(";", "Slash"),
      press("ç", "Semicolon"),
    ])
      expect(chosenKeys(e, false), e.key).toEqual({ no: "form" });
    // ⌥ alone, read from the key's place as it types something else on a Mac; never ⇧ alone
    const mac = (key: string, code: string, mods: Partial<Keys> = {}) =>
      chosenKeys(press(key, code, { ctrlKey: false, ...mods }), true);
    expect(mac("ß", "KeyS", { altKey: true })).toEqual({ keys: "⌥S" });
    expect(mac("Í", "KeyS", { altKey: true, shiftKey: true })).toEqual({ keys: "⌥⇧S" });
    expect(mac("S", "KeyS", { shiftKey: true })).toEqual({ no: "shift" });
    expect(mac("Dead", "KeyE", { altKey: true })).toEqual({ no: "typed" });
    expect(chosenKeys(press("s", "KeyS", { ctrlKey: false, altKey: true }), false)).toEqual({ keys: "⌥S" });
    // ⌃⌘ on a Mac is the system's
    expect(chosenKeys(press("f", "KeyF", { metaKey: true }), true)).toEqual({ no: "form" });
  });

  it("are never the clipboard's, the editors' or the system's", () => {
    for (const keys of ["⌘C", "⌘V", "⌘Z", "⌘A", "⌘K", "⌘B", "⌥⌘1", "F2"])
      for (const mac of [true, false]) expect(fixedUse(keys, mac, false), keys).not.toBeNull();
    expect(fixedUse("⌘Q", true, false)).toBe("native.quit");
    expect(fixedUse("⌘G", false, false)).toBe("keyboard.fixed.greek");
    expect(fixedUse("⌘G", true, false)).toBeNull();
    expect(fixedUse("⌘T", true, true)).toBe("keyboard.fixed.browser");
    expect(fixedUse("⌘T", true, false)).toBeNull();
  });

  it("the text editor's keys are all fixed", () => {
    for (const id of ["bold", "italic", "underline", "strike", "numbers", "bullets", "h1", "h2", "h3", "body", "link"])
      expect(fixedUse(textKeys(`fmt_${id}`), false, false), id).not.toBeNull();
  });

  it("are given to the native menu as it writes them, but for Ctrl+Alt off a Mac (AltGr)", () => {
    expect(accelerator("⌥⇧⌘J", true)).toBe("CmdOrCtrl+Alt+Shift+J");
    expect(accelerator("⌘\\", false)).toBe("CmdOrCtrl+Backslash");
    expect(accelerator("⇧F5", false)).toBe("Shift+F5");
    expect(accelerator("⌥⌘J", false)).toBe("");
    expect(accelerator("", true)).toBe("");
    expect(accelerator("nonsense", true)).toBe("");
  });

  it("every default could be chosen again, and no two are the same", () => {
    const ids = [...new Set(accelerators.map((a) => a.id))].filter((id) => !LEFT_TO_OTHERS.has(id));
    for (const mac of [true, false]) {
      const keys = ids.map((id) => defaultKeys(id, mac));
      expect(new Set(keys).size).toBe(keys.length);
      for (const id of ids) {
        expect(isShortcut(defaultKeys(id, mac)) || /[⌥⇧].*[\\,/]$/.test(defaultKeys(id, mac)), id).toBe(true);
        expect(commandFor(defaultKeys(id, mac), mac)).toBe(id);
      }
    }
  });
});

describe("a search for a shortcut", () => {
  it("reads one written by hand, in signs or words", () => {
    for (const text of ["⌘R", "cmd r", "Command R", "command + r", "comando r"])
      expect(writtenKeys(text, true)).toBe("⌘R");
    for (const text of ["⌥⌘R", "command option r", "opção comando R"]) expect(writtenKeys(text, true)).toBe("⌥⌘R");
    expect(writtenKeys("Ctrl+Shift+R", false)).toBe("⇧⌘R");
    expect(writtenKeys("ctrl r", true)).toBe("");
    expect(writtenKeys("f3", true)).toBe("F3");
    expect(writtenKeys("shift f3", true)).toBe("⇧F3");
    for (const words of ["", "r", "cmd", "⌥⌘", "cmd dupl", "constructor r", "save as"])
      expect(writtenKeys(words, true)).toBe("");
  });

  it("finds the shortcuts with those keys, alone or with more held", () => {
    for (const keys of ["⌘R", "⌥⌘R", "⇧⌘R", "⌥⇧⌘R"]) expect(hasKeys(keys, "⌘R")).toBe(true);
    for (const keys of ["", "⌥R", "⌘E", "F1"]) expect(hasKeys(keys, "⌘R")).toBe(false);
    expect(hasKeys("⌘R", "⌥⌘R")).toBe(false);
    expect(hasKeys("F12", "F1")).toBe(false);
    expect(hasKeys("⌥⌘R", "⌘")).toBe(true);
    expect(hasKeys("⌘R", "⌥⌘")).toBe(false);
  });

  it("takes a press, but not one that types or is the system's", () => {
    const press = (key: string, code: string, mods: Partial<Keys> = {}): Keys =>
      ({ key, code, ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, ...mods }) as Keys;
    const mac = (key: string, code: string, mods: Partial<Keys> = { metaKey: true }) =>
      searchedKeys(press(key, code, { ctrlKey: false, ...mods }), true);
    expect(mac("r", "KeyR")).toBe("⌘R");
    expect(mac("®", "KeyR", { metaKey: true, altKey: true })).toBe("⌥⌘R");
    expect(mac("Enter", "Enter")).toBe("⌘↩");
    expect(mac("F5", "F5", {})).toBe("F5");
    expect(mac("r", "KeyR", {})).toBe("");
    expect(mac("Dead", "KeyE", { altKey: true })).toBe("");
    expect(mac("ArrowLeft", "ArrowLeft")).toBe("");
    expect(mac("Backspace", "Backspace")).toBe("");
    for (const k of ["q", "w", "h", "m"]) expect(mac(k, `Key${k.toUpperCase()}`)).toBe("");
    for (const k of ["a", "c", "x", "v", "z"]) expect(mac(k, `Key${k.toUpperCase()}`)).toBe(`⌘${k.toUpperCase()}`);
    // the keys held before the last one; ⇧ alone types capitals
    const held = (mods: Partial<Keys>, on: boolean) => heldKeys(press("Alt", "", { ctrlKey: false, ...mods }), on);
    expect(held({ metaKey: true }, true)).toBe("⌘");
    expect(held({ metaKey: true, altKey: true, shiftKey: true }, true)).toBe("⌥⇧⌘");
    expect(held({ shiftKey: true }, true)).toBe("");
    expect(held({ ctrlKey: true }, false)).toBe("⌘");
    expect(held({ altKey: true, getModifierState: (k) => k === "AltGraph" }, false)).toBe("");
    // AltGr types
    expect(searchedKeys(press("@", "KeyQ", { altKey: true }), false)).toBe("");
    expect(searchedKeys(press("r", "KeyR"), false)).toBe("⌘R");
  });
});
