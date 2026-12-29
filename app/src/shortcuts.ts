// The menu's keyboard shortcuts, as the page sees them. The desktop app's native menu has the
// same ones (app/src-tauri/src/main.rs; shortcuts.test.ts checks they agree), but a browser has
// no menu, and on Windows and Linux the web view can keep a key press from ever reaching the
// menu (#168), so the page runs the command itself.
import { fold } from "./fold";
import type { Key } from "./i18n";

/** ⌘↩: Canvas.tsx reads it, on the page only. */
export const PAGE_BREAK_KEYS = "⌘↩";

/** The parts of a key press a shortcut depends on. */
export interface Keys {
  key: string;
  code: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  /** A key event's own `getModifierState`: "AltGraph" is true while AltGr is held. */
  getModifierState?: (key: string) => boolean;
}

/** The key a physical position stands for on a US keyboard, or "" when it is none we use. */
function positionKey(code: string): string {
  return code.startsWith("Key")
    ? code.slice(3).toLowerCase()
    : code.startsWith("Digit")
      ? code.slice(5)
      : (CODES[code] ?? "");
}

/**
 * AltGr: Windows and Linux send it as Ctrl+Alt, so on a keyboard that types `}`, `\`, `@` or ń
 * with it, the press looked like a shortcut for the key's position (Ctrl+Alt+0 is Zoom reset)
 * and the character was never typed. It is AltGr when the browser says so, or when the key
 * typed something other than what the shortcut's key would (a real Ctrl+Alt+T types t).
 */
function isAltGr(e: Keys): boolean {
  if (!e.ctrlKey || !e.altKey || e.metaKey) return false;
  if (e.getModifierState?.("AltGraph")) return true;
  if (e.key === "Dead") return true;
  const typed = [...e.key].length === 1 && !/^[a-z]$/i.test(e.key);
  return typed && positionKey(e.code) !== e.key.toLowerCase();
}

/**
 * The shortcuts Quire comes with, written as a Mac's; ⌘ is Ctrl elsewhere. This is the one list of
 * them: the menus, ⌘K, the tooltips and Help read it, with what the user chose in Settings ▸
 * Keyboard over it (hotkeys.ts). The native menu has its own copy, which a test checks.
 * Where a pair is given, the first is the Mac's.
 */
const DEFAULTS: Record<string, string | [mac: string, other: string]> = {
  new: "⌘N",
  new_from_template: "⇧⌘N",
  new_section: "⌥⌘N",
  open: "⌘O",
  open_notebook: "⇧⌘O",
  save: "⌘S",
  save_as: "⇧⌘S",
  export_pdf: "⌘E",
  print: "⌘P",
  document_settings: "⌥⌘,",
  settings: "⌘,",
  undo: "⌘Z",
  redo: "⇧⌘Z",
  duplicate: "⌘D",
  select_all: "⌘A",
  find: "⌘F",
  find_replace: "⌥⌘F",
  // Ctrl+G is Greek in math
  find_next: ["⌘G", "F3"],
  find_prev: ["⇧⌘G", "⇧F3"],
  insert_math: "⇧⌘M",
  insert_text: "⇧⌘T",
  insert_image: "⇧⌘I",
  insert_table: "⌥⌘T",
  insert_plot: "⌥⌘P",
  insert_comment: "⌥⌘M",
  insert_ref: "⇧⌘R",
  // on the page only, where Canvas.tsx reads it: in text and math it goes on below
  insert_pagebreak: PAGE_BREAK_KEYS,
  display_next: "⌥⌘R",
  search_notebook: "⇧⌘F",
  toggle_sidebar: "⌘\\",
  page_view: "⇧⌘P",
  toggle_inspector: "⌥⌘I",
  focus_mode: "⌥⌘\\",
  zoom_in: "⌘=",
  zoom_out: "⌘-",
  zoom_reset: "⌘0",
  next_error: "⌘'",
  help: ["⇧⌘/", "F1"],
};

/** Other ways to press the same shortcuts: they work, but nothing shows them. */
const ALIASES: Record<string, string> = {
  "⌥⇧⌘N": "new_section",
  "⌥⇧⌘P": "insert_plot",
  "⌥⇧⌘I": "toggle_inspector",
  "⌥⇧⌘T": "insert_table",
  "⌥⇧⌘F": "find_replace",
  "⇧⌘=": "zoom_in",
  "⇧⌘-": "zoom_out",
  "⇧⌘0": "zoom_reset",
  "⇧⌘'": "next_error",
  "⌥⌘'": "next_error",
  "⌥⇧⌘'": "next_error",
  "⇧⌘,": "settings",
  "⌥⇧⌘,": "document_settings",
  "⇧⌘/": "help",
  "⌥⇧⌘/": "help",
};

/** The shortcut a command comes with, or "". */
export function defaultKeys(id: string, mac: boolean): string {
  const keys = Object.hasOwn(DEFAULTS, id) ? DEFAULTS[id] : "";
  return typeof keys === "string" ? keys : keys[mac ? 0 : 1];
}

function builtIn(mac: boolean): Map<string, string> {
  const all = new Map(Object.entries(ALIASES));
  // Ctrl+Y, as on Windows and Linux; on a Mac ⌘Y is not Redo
  if (!mac) all.set("⌘Y", "redo");
  else all.set("⌥⌘G", "find_next").set("⌥⇧⌘G", "find_prev");
  for (const id of Object.keys(DEFAULTS)) if (id !== "insert_pagebreak") all.set(defaultKeys(id, mac), id);
  return all;
}
const BUILT_IN = { mac: builtIn(true), other: builtIn(false) };

/** What the user chose, by command: all its keys, or an empty list for none. A command left out keeps its default. */
export type CustomKeys = Record<string, string[]>;

/** Whether a command still has the keys it comes with, and with them the other ways to press them. */
const keepsDefault = (id: string, mac: boolean, custom: CustomKeys) =>
  !Object.hasOwn(custom, id) || custom[id].includes(defaultKeys(id, mac));

const ARROWS: Record<string, string> = { ArrowLeft: "←", ArrowRight: "→", ArrowUp: "↑", ArrowDown: "↓" };
const ARROW = /[←→↑↓]$/;

/**
 * A key press as a shortcut is written ("⌥⇧⌘K"), or "" when it can't be one: ⌘ (Ctrl) or ⌥ (Alt),
 * alone or with others, and a key; or a function key. `either` takes Ctrl or ⌘ on any system.
 */
export function pressedKeys(e: Keys, mac: boolean, either = false): string {
  const main = either ? e.metaKey || e.ctrlKey : mac ? e.metaKey : e.ctrlKey;
  const mods = (e.altKey ? "⌥" : "") + (e.shiftKey ? "⇧" : "") + (main ? "⌘" : "");
  if (/^F([1-9]|1[0-2])$/.test(e.key)) return mods + e.key;
  if (isAltGr(e)) return "";
  if (ARROWS[e.key] && (main || e.altKey)) return mods + ARROWS[e.key];
  // ⌥ with no other: only the user's own shortcuts have it, as on a Mac it types characters (⌥S is ß)
  if (!main && (!e.altKey || e.ctrlKey || e.metaKey || e.getModifierState?.("AltGraph"))) return "";
  // the letter the key types, so shortcuts follow the keyboard's layout (Ctrl+S is the S key
  // on AZERTY and Dvorak too); only when ⌥ or Shift changes what it types (⌥⌘F gives ƒ,
  // Ctrl+Shift+- gives _) is the key read from its position
  const key = /^[a-z]$/i.test(e.key) ? e.key : positionKey(e.code) || e.key;
  // Ctrl+G on a Mac is Greek in math, also in a browser
  if (mac && !e.metaKey && key.toLowerCase() === "g") return "";
  return mods + (key.length === 1 ? key.toUpperCase() : key);
}

/**
 * The command a key press is the shortcut for, or "" when it is none. `mac` picks ⌘ over Ctrl.
 * `either` takes Ctrl or ⌘ on any system, as a web page does: a browser can't tell which a
 * keyboard means, and Ctrl+S on a Mac in a browser has always saved. The desktop app is strict.
 * Formatting shortcuts (Bold, Italic, Underline) are left out: the text editor has them.
 */
export function shortcutCommand(e: Keys, mac: boolean, either = false, custom: CustomKeys = {}): string {
  const keys = pressedKeys(e, mac, either);
  const id = keys ? commandFor(keys, mac, custom) : "";
  if (id) return id;
  // F1 and F3 whatever else is held
  const f = e.key === "F1" ? "help" : e.key === "F3" ? (e.shiftKey ? "find_prev" : "find_next") : "";
  return f && keepsDefault(f, mac, custom) ? f : "";
}

/**
 * The command `keys` run, or "". When more than one has them, keys someone chose come before the
 * default of another command, and of those the last given: `custom` is in that order.
 */
export function commandFor(keys: string, mac: boolean, custom: CustomKeys = {}): string {
  if (!keys) return "";
  let chosen = "";
  for (const id in custom) if (custom[id].includes(keys) && keys !== defaultKeys(id, mac)) chosen = id;
  if (chosen) return chosen;
  const id = BUILT_IN[mac ? "mac" : "other"].get(keys) ?? "";
  return id && keepsDefault(id, mac, custom) ? id : "";
}

/** Every command that shows `keys` as its own: more than one is a conflict. */
export function commandsWith(keys: string, mac: boolean, custom: CustomKeys = {}): string[] {
  const chosen = Object.keys(custom).filter((id) => custom[id].includes(keys));
  const own = Object.keys(DEFAULTS).filter((id) => !Object.hasOwn(custom, id) && defaultKeys(id, mac) === keys);
  return keys ? [...own, ...chosen] : [];
}

/** The chosen keys as they were stored, without what isn't a shortcut. One alone was a string at first. */
export function storedKeys(stored: unknown): CustomKeys {
  const out: CustomKeys = {};
  if (!stored || typeof stored !== "object") return out;
  for (const [id, value] of Object.entries(stored)) {
    const list = Array.isArray(value) ? value : value === "" ? [] : [value];
    const own = [defaultKeys(id, true), defaultKeys(id, false)];
    const good = list.filter((k): k is string => typeof k === "string" && !!k && (isShortcut(k) || own.includes(k)));
    if (good.length || !list.length) out[id] = [...new Set(good)];
  }
  return out;
}

/** Whether `keys` are written as a shortcut someone can choose. An arrow has to have ⌥⌘: the others move or select. */
export const isShortcut = (keys: string) =>
  /^((⌥?⇧?⌘|⌥⇧?)[A-Z0-9]|⌥⇧?⌘[←→↑↓]|⌘[\\=\-',/]|⌥?⇧?⌘?F([1-9]|1[0-2]))$/.test(keys);

/** A key press while a shortcut is being chosen: the keys, or why they can't be ("typed": it writes a
 *  character or an accent; "shift": ⇧ alone writes a capital). */
export function chosenKeys(e: Keys, mac: boolean): { keys: string } | { no: "typed" | "shift" | "form" } {
  if (isAltGr(e) || (e.key === "Dead" && !e.metaKey)) return { no: "typed" };
  if (mac && e.ctrlKey) return { no: "form" };
  if (e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && [...e.key].length === 1) return { no: "shift" };
  const keys = pressedKeys(e, mac);
  // those that move are said to be taken (`fixedUse`)
  if (ARROW.test(keys)) return { keys };
  // a sign is known by its place on a US keyboard: elsewhere the key would be shown as another
  const sign = keys && !/[A-Z0-9]$/.test(keys);
  return isShortcut(keys) && !(sign && !keys.endsWith(e.key)) ? { keys } : { no: "form" };
}

/** The words for the keys held down, in the languages of the app, without accents. */
const HELD = new Map(
  Object.entries({
    ...{ "⌘": "⌘", cmd: "⌘", command: "⌘", comando: "⌘" },
    ...{ "⌥": "⌥", alt: "⌥", opt: "⌥", option: "⌥", opcao: "⌥", opcion: "⌥" },
    ...{ "⇧": "⇧", shift: "⇧", mayus: "⇧" },
  }),
);

/** A shortcut written by hand ("cmd r", "Ctrl+Shift+R", "⌥⌘R", "f3") as the lists have it, or "". */
export function writtenKeys(text: string, mac: boolean): string {
  const words = fold(text)
    .replace(/[⌘⌥⇧]/g, " $& ")
    .split(/[\s+]+/)
    .filter(Boolean);
  const last = words.pop() ?? "";
  const held = words.map((w) => (!mac && (w === "ctrl" || w === "control") ? "⌘" : (HELD.get(w) ?? "")));
  const key = /^(enter|return|↩)$/.test(last) ? "↩" : last.toUpperCase();
  if (held.includes("") || HELD.has(last)) return "";
  if (!/^F([1-9]|1[0-2])$/.test(key) && !(held.length && [...key].length === 1)) return "";
  return ["⌥", "⇧", "⌘"].filter((k) => held.includes(k)).join("") + key;
}

/** Whether `keys` have those of `part`, alone or with others held too: ⌥⌘R has ⌘R, and ⌘ alone. */
export function hasKeys(keys: string, part: string): boolean {
  const key = (k: string) => k.replace(/[⌘⌥⇧]/g, "");
  return (
    !!keys &&
    (!key(part) || key(keys) === key(part)) &&
    ["⌘", "⌥", "⇧"].every((k) => !part.includes(k) || keys.includes(k))
  );
}

/** The keys held for a shortcut, before its last one: "⌥⌘", or "" while only ⇧ is, which types capitals. */
export function heldKeys(e: Keys, mac: boolean): string {
  const main = mac ? e.metaKey : e.ctrlKey;
  if (isAltGr(e) || e.getModifierState?.("AltGraph") || !(main || e.altKey)) return "";
  return (e.altKey ? "⌥" : "") + (e.shiftKey ? "⇧" : "") + (main ? "⌘" : "");
}

/** A press in the search for a shortcut: the keys to look for, or "" for one that only types, or that
 *  closes or hides the window. */
export function searchedKeys(e: Keys, mac: boolean): string {
  if (isAltGr(e) || (e.key === "Dead" && !e.metaKey)) return "";
  const keys = pressedKeys(e, mac).replace("Enter", "↩");
  // ⌘→ and the like move in the search as in any field
  if (ARROW.test(keys) && !isShortcut(keys)) return "";
  if (mac ? Object.hasOwn(FIXED_MAC, keys) : keys === "⌥F4") return "";
  return writtenKeys(keys, mac);
}

/** Keys that always do the same (the clipboard, the editors' and the system's own), and the words for it. */
const FIXED: Record<string, Key> = {
  "⌘C": "native.copy",
  "⌘X": "native.cut",
  "⌘V": "native.paste",
  "⇧⌘V": "native.paste",
  "⌘Z": "native.undo",
  "⇧⌘Z": "native.redo",
  "⌘A": "native.select_all",
  "⌘K": "native.command_palette",
  "⌘B": "native.fmt_bold",
  "⌘I": "native.fmt_italic",
  "⌘U": "native.fmt_underline",
  "⇧⌘X": "native.fmt_strike",
  "⇧⌘7": "native.fmt_numbers",
  "⇧⌘8": "native.fmt_bullets",
  "⇧⌘K": "format.link",
  "⌥⌘1": "format.style.h1",
  "⌥⌘2": "format.style.h2",
  "⌥⌘3": "format.style.h3",
  "⌥⌘0": "format.style.body",
  F2: "keyboard.fixed.edit",
  F6: "keyboard.fixed.panes",
  "⇧F6": "keyboard.fixed.panes",
  "⇧F10": "keyboard.fixed.menu",
};
const FIXED_MAC: Record<string, Key> = {
  "⌘Q": "native.quit",
  "⌘W": "native.close_window",
  "⌘M": "native.minimize",
  "⌘H": "native.hide",
  "⌥⌘H": "native.hide_others",
};
const FIXED_OTHER: Record<string, Key> = {
  "⌘Y": "native.redo",
  "⌘G": "keyboard.fixed.greek",
  "⌥F4": "native.quit_plain",
};
/** A browser never gives these to the page. */
const BROWSERS = new Set(["⌘N", "⇧⌘N", "⌘T", "⇧⌘T", "⌘W", "⇧⌘W", "⌘Q"]);

/** What `keys` always do, so that no command can have them, or null. */
export function fixedUse(keys: string, mac: boolean, browser: boolean): Key | null {
  if (browser && BROWSERS.has(keys)) return "keyboard.fixed.browser";
  if (ARROW.test(keys) && !isShortcut(keys)) return "keyboard.fixed.arrows";
  return FIXED[keys] ?? (mac ? FIXED_MAC : FIXED_OTHER)[keys] ?? null;
}

/**
 * The native menu's way to write `keys`, or "" for an item that shows none. Ctrl+Alt is AltGr on
 * Windows and Linux, where a menu would take the characters it types: there the page reads it.
 */
export function accelerator(keys: string, mac: boolean): string {
  if (!isShortcut(keys) || (!mac && keys.includes("⌥"))) return "";
  const has = (k: string, name: string) => (keys.includes(k) ? `${name}+` : "");
  const arrow = Object.keys(ARROWS).find((k) => keys.endsWith(ARROWS[k]));
  const key = arrow ?? keys.replace(/[⌘⌥⇧]/g, "").replace("\\", "Backslash");
  return has("⌘", "CmdOrCtrl") + has("⌥", "Alt") + has("⇧", "Shift") + key;
}

/**
 * The text command a key press is the shortcut for, or "": for a text box that is selected. While
 * its text is edited, the editor has the same keys (`TEXT_SHORTCUTS` in richtext.ts).
 */
export function textShortcut(e: Keys, mac: boolean): string {
  if (isAltGr(e) || !(mac ? e.metaKey : e.ctrlKey)) return "";
  const letter = /^[a-z]$/i.test(e.key) ? e.key.toLowerCase() : "";
  const key = letter || (e.code === "Period" ? "." : e.code.startsWith("Digit") ? e.code.slice(5) : "");
  return TEXT_KEYS[(e.altKey ? "alt+" : "") + (e.shiftKey ? "shift+" : "") + key] ?? "";
}

const TEXT_KEYS: Record<string, string> = {
  b: "fmt_bold",
  i: "fmt_italic",
  u: "fmt_underline",
  "shift+x": "fmt_strike",
  "shift+7": "fmt_numbers",
  "shift+8": "fmt_bullets",
  ".": "fmt_sup",
  "alt+.": "fmt_sub",
  "alt+1": "fmt_h1",
  "alt+2": "fmt_h2",
  "alt+3": "fmt_h3",
  "alt+0": "fmt_body",
};

/** The keys of a text command, written as a Mac's, or "". */
export function textKeys(id: string): string {
  if (id === "fmt_link") return "⇧⌘K";
  const found = Object.entries(TEXT_KEYS).find(([, c]) => c === id)?.[0];
  if (!found) return "";
  const key = found.split("+").at(-1)!.toUpperCase();
  return (found.includes("alt+") ? "⌥" : "") + (found.includes("shift+") ? "⇧" : "") + "⌘" + key;
}

/** A shortcut written as a Mac's ("⌥⌘T"), in the words of the keyboard in use ("Ctrl+Alt+T"). */
export function shortcutLabel(keys: string, mac: boolean): string {
  if (mac || !/[⌘⌥⇧↩]/.test(keys)) return keys;
  const has = (k: string, name: string) => (keys.includes(k) ? `${name}+` : "");
  const key = keys.replace(/[⌘⌥⇧]/g, "").replace("↩", "Enter");
  return has("⌘", "Ctrl") + has("⌥", "Alt") + has("⇧", "Shift") + key;
}

/** Punctuation keys by position, so Shift or ⌥ don't change which one was pressed. */
const CODES: Record<string, string> = {
  Backslash: "\\",
  Equal: "=",
  Minus: "-",
  Quote: "'",
  Slash: "/",
  Comma: ",",
};

/** Commands an editor handles itself while typing (math, text, a table cell or a field). */
export const EDITOR_KEYS = new Set(["undo", "redo", "select_all", "duplicate"]);
