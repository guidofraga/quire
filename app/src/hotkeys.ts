// The shortcuts in use: Quire's own (shortcuts.ts) with those chosen in Settings ▸ Keyboard over
// them. Everything that shows a shortcut asks here, so it says what the keys really do.
import { createMemo, createRoot, createSignal } from "solid-js";
import { isMac, isTauri, isWeb } from "./api";
import { KEYED_COMMANDS } from "./commandList";
import { prefs, setPref } from "./settings";
import {
  accelerator,
  chosenKeys,
  commandFor,
  commandsWith,
  type CustomKeys,
  defaultKeys,
  fixedUse,
  type Keys,
  pressedKeys,
  shortcutCommand,
  shortcutLabel,
  textKeys,
  heldKeys,
  searchedKeys,
} from "./shortcuts";

/** Shortcuts a browser keeps for itself (new window, private window, print, reopen tab): they never reach the page. */
const WEB_RESERVED = new Set(["new", "new_from_template", "page_view", "insert_text"]);

/** All that is kept, also for commands this version hasn't: another one may have written them. */
const kept = (): CustomKeys => Object.fromEntries(Object.entries(prefs.keys).map(([id, keys]) => [id, [...keys]]));

/** What the user chose, read once each time it changes: the store follows every read, and showing the keys takes many. */
const chosen = createRoot(() =>
  createMemo<CustomKeys>(() => {
    // keys of a command that isn't here would run nothing, and hide the command they come with
    const here = new Set(KEYED_COMMANDS.map((c) => c.id));
    return Object.fromEntries(Object.entries(kept()).filter(([id]) => here.has(id)));
  }),
);

/** The keys a command comes with, here. */
function ownKeys(id: string): string[] {
  // on the web the browser takes these before the page: none is better than one that does something else
  const keys = isWeb && WEB_RESERVED.has(id) ? "" : defaultKeys(id, isMac) || textKeys(id);
  return keys ? [keys] : [];
}

/** All the keys of a command, written as a Mac's ("⌥⌘T"). */
export function allKeys(id: string): readonly string[] {
  return chosen()[id] ?? ownKeys(id);
}

/** The command that runs when `keys` are pressed, or "". */
export const runs = (keys: string) => commandFor(keys, isMac, chosen());

/** The command a key press is the shortcut of, or "". `either` as in `shortcutCommand`. */
export const pressedCommand = (e: Keys, either = false): string => shortcutCommand(e, isMac, either, chosen());

/** The keys to show for a command: the first that run it, not another that has them too, or "". */
export const keysOf = (id: string): string => allKeys(id).find((k) => [id, ""].includes(runs(k))) ?? "";

/** The same in the words of the keyboard in use ("Ctrl+Alt+T"). */
export const keyLabel = (id: string) => shortcutLabel(keysOf(id), isMac);

/** A tooltip: the name, with the command's keys when it has any. */
export const withKeys = (name: string, id: string) => (keysOf(id) ? `${name} (${keyLabel(id)})` : name);

/** Whether the user changed this command's keys. */
export const isCustom = (id: string) => chosen()[id] !== undefined;

/**
 * The other commands that show `keys` too. Another way to press a shortcut (⇧⌘= zooms in too) is
 * not shown, so it is no conflict: the command given it only covers it.
 */
export const alsoWith = (keys: string, id: string) =>
  commandsWith(keys, isMac, chosen()).filter((other) => other !== id && allKeys(other).includes(keys));

export const fixedKeys = (keys: string) => fixedUse(keys, isMac, !isTauri);

function change(id: string, keys: readonly string[]) {
  const next = kept();
  const own = ownKeys(id);
  if (keys.length === own.length && keys.every((k) => own.includes(k))) delete next[id];
  else next[id] = [...keys];
  setPref("keys", next);
}

/** Give `id` these keys too, or in the place of `old`. Another command that has them keeps them too: `runs` says which one they run. */
export function addKeys(id: string, keys: string, old = "") {
  if (old === keys) return;
  const list = allKeys(id).filter((k) => k !== keys);
  const at = list.indexOf(old);
  if (at < 0) list.push(keys);
  else list[at] = keys;
  // the last given runs, so it goes to the end, even when it was there
  if (alsoWith(keys, id).length && isCustom(id)) {
    const { [id]: _moved, ...others } = kept();
    setPref("keys", others);
  }
  change(id, list);
}

export const removeKeys = (id: string, keys: string) =>
  change(
    id,
    allKeys(id).filter((k) => k !== keys),
  );

/** Back to the keys Quire comes with: of one command, or of all. */
export function resetKeys(id?: string) {
  const { [id ?? ""]: _own, ...others } = kept();
  setPref("keys", id ? others : {});
}

/** The keys in use, for the commands of the native menu where they are not the menu's own. */
export function menuKeys(): Record<string, string> {
  const ids = new Set(Object.entries(chosen()).flatMap(([id, keys]) => [id, ...keys.flatMap((k) => alsoWith(k, id))]));
  return Object.fromEntries(
    [...ids].filter((id) => keysOf(id) !== defaultKeys(id, isMac)).map((id) => [id, accelerator(keysOf(id), isMac)]),
  );
}

/** The command Settings ▸ Keyboard opens at, when ⌘K asked for its keys. */
export const [wanted, setWanted] = createSignal("");

// ---------------------------------------------------------------------------
// Choosing keys
// ---------------------------------------------------------------------------

type Pressed = ReturnType<typeof chosenKeys> | "cancel" | "clear";
/** The command being given keys, and those they replace ("" for one more): the next press is its shortcut, and runs nothing. */
export const [choosing, setChoosing] = createSignal<{ id: string; old: string } | null>(null);
let onPressed: (p: Pressed) => void = () => {};

export function chooseKeys(id: string, old: string, done: typeof onPressed) {
  onPressed = done;
  setChoosing({ id, old });
}

function press(p: Pressed) {
  if (!choosing()) return;
  setChoosing(null);
  onPressed(p);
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
    // the keys a command comes with can always be given back to it, also those no other can have
    const own = pressedKeys(e as Keys, isMac).replace("Enter", "↩");
    if (own && own === defaultKeys(choosing()!.id, isMac)) return press({ keys: own });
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
