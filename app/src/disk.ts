// A document's file as Quire last saw it, and what to do when it is not so any more: Dropbox,
// iCloud or Git may change a file while it is open, and the next save would overwrite that.
// The backend returns a stamp (crates/quire-service `file_stamp`) with every open and save; a save
// that finds another one on disk writes nothing and asks (DiskDialogs.tsx). The same module holds
// the warnings an open or save came with (what was kept as a placeholder, left out or ignored).
import { createSignal } from "solid-js";
import { announce } from "./a11y";
import { api, confirmDiscard, type Opened } from "./api";
import { state } from "./store";
import { summarise } from "./warnings";

/** The stamp last seen for each file we opened or saved, by path (`null`: the file has none). */
const stamps = new Map<string, string | null>();

/** Whatever is said of the document on screen about changes outside: cleared with the next stamp. */
export const [outside, setOutside] = createSignal<{ path: string; name: string } | null>(null);

export function rememberStamp(path: string, stamp: string | null) {
  stamps.set(path, stamp);
  if (outside()?.path === path) setOutside(null);
}

/** The file at `from` is now at `to` (a rename or move): it is the same file, so what was seen of
 *  it still holds. */
export function moveStamp(from: string, to: string) {
  if (stamps.has(from)) stamps.set(to, stamps.get(from) ?? null);
  stamps.delete(from);
}

/** What a save should expect to find: nothing is expected of a file never opened or saved here. */
export const seenStamp = (path: string): string | null => stamps.get(path) ?? null;

/** The file's name without its folder or extension. */
export const baseName = (path: string) =>
  path
    .replace(/[\\/]+$/, "")
    .split(/[\\/]/)
    .pop()!
    .replace(/\.quirez?$/i, "");

// ---------------------------------------------------------------------------
// Warnings
// ---------------------------------------------------------------------------

export interface Notes {
  kind: "opened" | "saved";
  name: string;
  /** The backend's own words, shown translated (warnings.ts). */
  items: string[];
}

/** What the last open or save left out, for the banner; null when there was nothing to say. */
export const [notes, setNotes] = createSignal<Notes | null>(null);
/** Whether the details dialog is open. */
export const [notesOpen, setNotesOpen] = createSignal(false);

export function reportNotes(kind: Notes["kind"], name: string, items: string[]) {
  if (items.length) {
    setNotes({ kind, name, items });
    announce(summarise(kind, items.length));
  } else if (kind === "opened" || notes()?.kind === "saved") {
    setNotes(null);
    setNotesOpen(false);
  }
}

/** A document was opened from `path`: remember its stamp and show what came with it. */
export function reportOpened(path: string, opened: Opened) {
  rememberStamp(path, opened.stamp);
  reportNotes("opened", baseName(path), opened.warnings);
}

// ---------------------------------------------------------------------------
// A save that finds the file changed
// ---------------------------------------------------------------------------

export type Choice = "keep" | "theirs" | "copy" | "cancel";
export type SaveOutcome = "saved" | "theirs" | "copy" | "cancelled";

/** The question being asked: a file that changed on disk and a save waiting for the answer. */
export const [conflict, setConflict] = createSignal<{ name: string; answer: (c: Choice) => void } | null>(null);

function askConflict(name: string): Promise<Choice> {
  // one question at a time: an earlier one that is still up is answered "not now"
  conflict()?.answer("cancel");
  return new Promise((resolve) =>
    setConflict({
      name,
      answer: (c) => {
        setConflict(null);
        resolve(c);
      },
    }),
  );
}

/** What the app does for the answers that are more than a save (set by App.tsx). */
export interface Handlers {
  /** Read the open document again from disk, dropping what was changed here. */
  reload(): Promise<void>;
  /** Save As, for "Save mine as a copy". */
  saveCopy(): Promise<void>;
}
let handlers: Handlers = { reload: async () => {}, saveCopy: async () => {} };
export const setDiskHandlers = (h: Handlers) => (handlers = h);
export const reloadFromDisk = () => handlers.reload();
export const saveAsCopy = () => handlers.saveCopy();

/**
 * Save `doc` to `path`, unless the file was changed outside Quire since it was last opened or
 * saved here (`check`: false for a new file or another place, which nothing was seen of): then
 * nothing is written, and the person says what to do. "Load theirs" and "Save mine as a copy" are
 * left to the caller, after the save is out of the way (`reloadFromDisk`, `saveAsCopy`).
 */
export async function saveChecked(
  path: string,
  doc: Parameters<typeof api.save>[1],
  from: string | null,
  check = true,
  autosave = false,
): Promise<SaveOutcome> {
  let res = await api.save(path, doc, from, check ? seenStamp(path) : null, autosave);
  if (res.conflict) {
    const choice = await askConflict(baseName(path));
    if (choice === "theirs") return "theirs";
    if (choice === "copy") return "copy";
    if (choice === "cancel") return "cancelled";
    res = await api.save(path, doc, from, null, autosave);
  }
  rememberStamp(path, res.stamp);
  reportNotes("saved", baseName(path), res.warnings);
  return "saved";
}

// ---------------------------------------------------------------------------
// Changes noticed while the window was away
// ---------------------------------------------------------------------------

/**
 * When the window comes back: has the open document's file changed meanwhile? With unsaved edits
 * nothing is said now, the save asks; without, a banner offers to reload (never reloads by itself).
 */
export async function checkOutside() {
  const path = state.path;
  if (!path || state.dirty || !stamps.has(path)) return;
  const seen = stamps.get(path);
  const now = await api.fileStamp(path).catch(() => null);
  if (state.path !== path || state.dirty || !now || !seen || now === seen) return;
  setOutside({ path, name: baseName(path) });
}

/** "Reload" on the banner: asks first when there are unsaved edits that would go. */
export async function reloadAsked() {
  if (state.dirty && !(await confirmDiscard())) return;
  setOutside(null);
  await handlers.reload();
}
