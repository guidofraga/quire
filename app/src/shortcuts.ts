// The menu's keyboard shortcuts, as the page sees them. The desktop app's native menu has the
// same ones (app/src-tauri/src/main.rs; shortcuts.test.ts checks they agree), but a browser has
// no menu, and on Windows and Linux the web view can keep a key press from ever reaching the
// menu (#168), so the page runs the command itself.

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
 * The command a key press is the shortcut for, or "" when it is none. `mac` picks ⌘ over Ctrl.
 * `either` takes Ctrl or ⌘ on any system, as a web page does: a browser can't tell which a
 * keyboard means, and Ctrl+S on a Mac in a browser has always saved. The desktop app is strict.
 * Formatting shortcuts (Bold, Italic, Underline) are left out: the text editor has them.
 */
export function shortcutCommand(e: Keys, mac: boolean, either = false): string {
  if (e.key === "F1") return "help";
  if (e.key === "F3") return e.shiftKey ? "find_prev" : "find_next";
  if (isAltGr(e)) return "";
  if (!(either ? e.metaKey || e.ctrlKey : mac ? e.metaKey : e.ctrlKey)) return "";
  // the letter the key types, so shortcuts follow the keyboard's layout (Ctrl+S is the S key
  // on AZERTY and Dvorak too); only when ⌥ or Shift changes what it types (⌥⌘F gives ƒ,
  // Ctrl+Shift+- gives _) is the key read from its position
  const key = /^[a-z]$/i.test(e.key)
    ? e.key.toLowerCase()
    : e.code.startsWith("Key")
      ? e.code.slice(3).toLowerCase()
      : e.code.startsWith("Digit")
        ? e.code.slice(5)
        : (CODES[e.code] ?? e.key.toLowerCase());
  const { shiftKey: shift, altKey: alt } = e;
  switch (key) {
    case "s":
      return alt ? "" : shift ? "save_as" : "save";
    case "o":
      return alt ? "" : shift ? "open_notebook" : "open";
    case "n":
      return alt ? "new_section" : shift ? "new_from_template" : "new";
    case "\\":
      return shift ? "" : alt ? "focus_mode" : "toggle_sidebar";
    case "z":
      return alt ? "" : shift ? "redo" : "undo";
    // Ctrl+Y, as on Windows and Linux; on a Mac ⌘Y is not Redo
    case "y":
      return !mac && !shift && !alt ? "redo" : "";
    case "a":
      return !shift && !alt ? "select_all" : "";
    case "p":
      return alt ? "insert_plot" : shift ? "page_view" : "print";
    case "e":
      return shift || alt ? "" : "export_pdf";
    case "d":
      return shift || alt ? "" : "duplicate";
    case "i":
      return alt ? "toggle_inspector" : shift ? "insert_image" : "";
    case "t":
      return alt ? "insert_table" : shift ? "insert_text" : "";
    case "m":
      return alt ? (shift ? "" : "insert_comment") : shift ? "insert_math" : "";
    case "r":
      return alt ? (shift ? "" : "display_next") : shift ? "insert_ref" : "";
    case "f":
      return alt ? "find_replace" : shift ? "search_notebook" : "find";
    case "=":
      return alt ? "" : "zoom_in";
    case "-":
      return alt ? "" : "zoom_out";
    case "0":
      return alt ? "" : "zoom_reset";
    case "'":
      return "next_error";
    case "/":
      return shift ? "help" : "";
    // Ctrl+G is Greek in math, so Find Next is ⌘G only
    case "g":
      return mac && e.metaKey ? (shift ? "find_prev" : "find_next") : "";
    case ",":
      return alt ? "document_settings" : "settings";
    default:
      return "";
  }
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
