// The shortcuts in use: Quire's own (shortcuts.ts) with those chosen in Settings ▸ Keyboard over
// them. Everything that shows a shortcut asks here, so it says what the keys really do.
import { createSignal } from "solid-js";
import { isMac, isTauri, isWeb } from "./api";
import { prefs, setPref } from "./settings";
import {
  accelerator,
  chosenKeys,
  commandFor,
  defaultKeys,
  fixedUse,
  type Keys,
  shortcutLabel,
  textKeys,
  heldKeys,
  searchedKeys,
} from "./shortcuts";

/** Shortcuts a browser keeps for itself (new window, private window, print, reopen tab): they never reach the page. */
const WEB_RESERVED = new Set(["new", "new_from_template", "page_view", "insert_text"]);

/** A command's keys, written as a Mac's ("⌥⌘T"), or "" when it has none. */
export function keysOf(id: string): string {
  // read by name, so what shows it is drawn again when it changes (hasOwn is not followed)
  const own = prefs.keys[id];
  if (own !== undefined) return own;
  // on the web the browser takes these before the page: none is better than one that does something else
  if (isWeb && WEB_RESERVED.has(id)) return "";
  return defaultKeys(id, isMac) || textKeys(id);
}

/** The same in the words of the keyboard in use ("Ctrl+Alt+T"). */
export const keyLabel = (id: string) => shortcutLabel(keysOf(id), isMac);

/** A tooltip: the name, with the command's keys when it has any. */
export const withKeys = (name: string, id: string) => (keysOf(id) ? `${name} (${keyLabel(id)})` : name);

/** Whether the user chose this command's keys (or took them away). */
export const isCustom = (id: string) => prefs.keys[id] !== undefined;

/**
 * The command shown with `keys` now, other than `id`, or "". Another way to press a shortcut
 * (⇧⌘= zooms in too) has no owner to ask: the new command only covers it.
 */
export function ownerOf(keys: string, id: string): string {
  const owner = commandFor(keys, isMac, prefs.keys);
  return owner && owner !== id && keysOf(owner) === keys ? owner : "";
}

export const fixedKeys = (keys: string) => fixedUse(keys, isMac, !isTauri);

/** Give `id` these keys ("": none), taking them from the command that has them. */
export function setKeys(id: string, keys: string) {
  const next = { ...prefs.keys };
  const owner = keys ? ownerOf(keys, id) : "";
  if (owner) next[owner] = "";
  if (keys === defaultKeys(id, isMac)) delete next[id];
  else next[id] = keys;
  setPref("keys", next);
}

export const resetKeys = () => setPref("keys", {});

/** The chosen keys as the native menu writes them. */
export const menuKeys = () =>
  Object.fromEntries(Object.entries(prefs.keys).map(([id, keys]) => [id, accelerator(keys, isMac)]));

// ---------------------------------------------------------------------------
// Choosing keys
// ---------------------------------------------------------------------------

type Pressed = ReturnType<typeof chosenKeys> | "cancel" | "clear";
/** The command whose keys are being chosen: the next press is its shortcut, and runs nothing. */
export const [choosing, setChoosing] = createSignal<string | null>(null);
let onPressed: (id: string, p: Pressed) => void = () => {};

export function chooseKeys(id: string, done: typeof onPressed) {
  onPressed = done;
  setChoosing(id);
}

function press(p: Pressed) {
  const id = choosing();
  if (id === null) return;
  setChoosing(null);
  onPressed(id, p);
}

/** Takes the shortcuts pressed while the search of Settings ▸ Keyboard has the focus: they are looked
 *  for, and run nothing. `how` is "whole" for a shortcut, and "down" or "up" when the keys held before its last one change. */
let seek: ((keys: string, how: "whole" | "down" | "up") => void) | null = null;
export const seekKeys = (found: typeof seek) => (seek = found);

/** On a Mac the menu may see a press before the page does: it is then the keys of that item. */
export function menuPressed(id: string): boolean {
  if (choosing() === null) {
    if (!seek || !keysOf(id)) return false;
    seek(keysOf(id), "whole");
    return true;
  }
  press({ keys: keysOf(id) });
  return true;
}

const MODIFIERS = new Set(["Shift", "Control", "Alt", "Meta", "AltGraph", "CapsLock"]);

// listening from the start, so before anything else that reads the keys
globalThis.window?.addEventListener(
  "keydown",
  (e) => {
    if (MODIFIERS.has(e.key)) {
      if (choosing() !== null || !seek) return;
      // off a Mac, Alt alone would take the focus to the browser's menu
      if (e.key === "Alt" && !isMac) e.preventDefault();
      return seek(heldKeys(e as Keys, isMac), "down");
    }
    if (choosing() === null) {
      const keys = seek && searchedKeys(e as Keys, isMac);
      if (!seek) return;
      if (!keys) return seek("", "down");
      e.stopImmediatePropagation();
      e.preventDefault();
      return seek(keys, "whole");
    }
    e.stopImmediatePropagation();
    const bare = !e.metaKey && !e.ctrlKey && !e.altKey;
    if (bare && e.key === "Tab") return press("cancel");
    e.preventDefault();
    if (bare && e.key === "Escape") return press("cancel");
    if (bare && (e.key === "Backspace" || e.key === "Delete")) return press("clear");
    press(chosenKeys(e as Keys, isMac));
  },
  true,
);
globalThis.window?.addEventListener(
  "keyup",
  (e) => {
    if (seek && choosing() === null && MODIFIERS.has(e.key)) seek(heldKeys(e as Keys, isMac), "up");
  },
  true,
);
