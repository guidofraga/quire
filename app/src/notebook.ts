// Notebooks: a folder of sections and notes, shown in the sidebar. Notes save themselves
// as you work (there is no Save in a notebook); the folder layout is in
// crates/quire-service/src/notebook.rs.
import { batch, createEffect, createRoot, createSignal, on } from "solid-js";
import { createStore, produce, reconcile, unwrap } from "solid-js/store";
import { announce } from "./a11y";
import { api, DOC_EXT, isWeb, type Opened } from "./api";
import { moveStamp, reloadFromDisk, reportOpened, saveAsCopy, saveChecked } from "./disk";
import { commitEditing, flash, loadDoc, markSaved, revealRegion, setState, startOpen, state } from "./store";
import type { Doc } from "./types";
import { ensureDocId } from "./history";
import { type Key, t } from "./i18n";

export interface NbNode {
  kind: "section" | "note";
  name: string;
  /** Path from the notebook's folder, `/`-separated: `Mechanics/Kinematics.quire`. */
  rel: string;
  modified?: number;
  color?: string;
  icon?: string;
  children?: NbNode[];
}

export interface Notebook {
  name: string;
  path: string;
  children: NbNode[];
}

export interface Hit {
  rel: string;
  title: string;
  section: string;
  snippet: string;
  mark: [number, number] | null;
  titleMatch: boolean;
  region: string | null;
}

interface NbState {
  book: Notebook | null;
  /** The note being edited, when it belongs to the notebook. */
  current: string | null;
  /** Sections shown open, by path. */
  expanded: Record<string, boolean>;
  /** The item whose name is being edited in the sidebar. */
  renaming: string | null;
  /** The items picked in the sidebar (⌘/Ctrl-click, Shift-click), to move or delete together. */
  selected: string[];
  /** Where a Shift-click range starts. */
  anchor: string | null;
  query: string;
  hits: Hit[] | null;
}

export const [nb, setNb] = createStore<NbState>({
  book: null,
  current: null,
  expanded: {},
  renaming: null,
  selected: [],
  anchor: null,
  query: "",
  hits: null,
});

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------

export const parentOf = (rel: string) => (rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "");
export const baseOf = (rel: string) => rel.slice(rel.lastIndexOf("/") + 1);
export const titleOf = (rel: string) => baseOf(rel).replace(/\.quirez?$/i, "");
const sep = () => (nb.book?.path.includes("\\") && !nb.book.path.includes("/") ? "\\" : "/");
export const absPath = (rel: string) => `${nb.book!.path.replace(/[\\/]+$/, "")}${sep()}${rel.split("/").join(sep())}`;

/** A path on disk as a note of the open notebook, if it is one. */
export function relOf(path: string | null): string | null {
  const root = nb.book?.path.replace(/[\\/]+$/, "");
  if (!root || !path || !/\.quirez?$/i.test(path)) return null;
  const norm = (p: string) => p.replace(/\\/g, "/");
  const r = norm(root) + "/";
  return norm(path).startsWith(r) ? norm(path).slice(r.length) : null;
}

/** Every node, depth first, in sidebar order. */
export function walk(nodes: NbNode[] = nb.book?.children ?? []): NbNode[] {
  return nodes.flatMap((n) => [n, ...walk(n.children ?? [])]);
}

export const notes = () => walk().filter((n) => n.kind === "note");
export const find = (rel: string) => walk().find((n) => n.rel === rel);

/** `rel` is `of` or lies inside it. */
export const within = (rel: string, of: string) => rel === of || rel.startsWith(`${of}/`);

/** The items of section `dir` (`""` is the notebook itself). */
export const childrenOf = (dir: string): NbNode[] => (dir ? (find(dir)?.children ?? []) : (nb.book?.children ?? []));

/** Items to move or delete together: in sidebar order, without what lies inside another of them
 *  (a section takes its notes along). */
export function topmost(rels: string[]): string[] {
  const order = walk().map((n) => n.rel);
  const known = rels.filter((r) => order.includes(r));
  return order.filter((r) => known.includes(r) && !known.some((o) => o !== r && within(r, o)));
}

/** The rows on screen, in order: every item whose sections are open. */
export function visible(nodes: NbNode[] = nb.book?.children ?? []): NbNode[] {
  return nodes.flatMap((n) => [n, ...(n.kind === "section" && nb.expanded[n.rel] ? visible(n.children ?? []) : [])]);
}

export type Where = "before" | "after" | "inside";

/**
 * Where items dropped `where` on `onto` end up: section `to` and the index there among the items
 * that stay (dragged ones left out), or null when the drop isn't allowed: a section into itself
 * or something inside it. `onto` null is the end of the notebook.
 */
export function dropPlace(rels: string[], onto: string | null, where: Where): { to: string; index: number } | null {
  const to = onto === null ? "" : where === "inside" ? onto : parentOf(onto);
  if (rels.some((r) => within(to, r))) return null;
  if (onto !== null && where !== "inside" && rels.includes(onto)) return null;
  const stay = childrenOf(to)
    .map((n) => n.rel)
    .filter((r) => !rels.includes(r));
  if (onto === null || where === "inside") return { to, index: stay.length };
  return { to, index: stay.indexOf(onto) + (where === "after" ? 1 : 0) };
}

/** Whether moving `rels` to `to` at `index` would leave everything where it is. */
export function changesNothing(rels: string[], to: string, index: number): boolean {
  const now = childrenOf(to).map((n) => n.rel);
  if (rels.some((r) => parentOf(r) !== to)) return false;
  const stay = now.filter((r) => !rels.includes(r));
  const after = [...stay.slice(0, index), ...rels, ...stay.slice(index)];
  return after.every((r, i) => r === now[i]);
}

/** Pick `rels` in the sidebar; `anchor` starts the next Shift-click range. */
export function select(rels: string[], anchor: string | null = rels[rels.length - 1] ?? null) {
  setNb({ selected: rels, anchor });
}

/** The visible rows from the anchor to `rel`, for a Shift-click. */
export function rangeTo(rel: string): string[] {
  const rows = visible().map((n) => n.rel);
  const a = rows.indexOf(nb.anchor ?? rel);
  const b = rows.indexOf(rel);
  if (a < 0 || b < 0) return [rel];
  return rows.slice(Math.min(a, b), Math.max(a, b) + 1);
}

/** The sections leading to `rel`, outermost first. */
export function trail(rel: string): NbNode[] {
  const out: NbNode[] = [];
  for (let p = parentOf(rel); p; p = parentOf(p)) {
    const n = find(p);
    if (n) out.unshift(n);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Remembered per machine: recent notebooks, the last note, open sections, the sidebar
// ---------------------------------------------------------------------------

const RECENT = "quire.notebooks";

function read<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : (JSON.parse(v) as T);
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // blocked storage: it is only remembered for this session
  }
}

export const recentNotebooks = (): string[] => read<string[]>(RECENT, []).filter((p) => typeof p === "string");
const rememberNotebook = (path: string) =>
  write(RECENT, [path, ...recentNotebooks().filter((p) => p !== path)].slice(0, 8));
export const forgetNotebook = (path: string) =>
  write(
    RECENT,
    recentNotebooks().filter((p) => p !== path),
  );
export const lastNotebook = () => read<string | null>("quire.notebook.last", null);

const lastNoteKey = () => `quire.notebook.note:${nb.book?.path}`;
const expandedKey = (path: string) => `quire.notebook.open:${path}`;

/** px: as it comes, and how far it can be dragged. */
export const SIDEBAR_WIDTH = 248;
export const SIDEBAR_LEAST = 190;
export const SIDEBAR_MOST = 420;
/** A width the sidebar can have; its own for what is no width. */
function sidebarFit(px: unknown): number {
  const w = typeof px === "number" && Number.isFinite(px) ? px : SIDEBAR_WIDTH;
  return Math.round(Math.min(SIDEBAR_MOST, Math.max(SIDEBAR_LEAST, w)));
}
export const [sidebarWidth, setSidebarWidthSignal] = createSignal(
  sidebarFit(read("quire.sidebar.width", SIDEBAR_WIDTH)),
);

/** What can stand beside the strip of icons (Rail.tsx): the notebook's notes, or a list of the document. */
export const LISTS = ["headings", "figures", "checks", "variables"] as const;
export type List = (typeof LISTS)[number];
export const PANELS = ["notebook", ...LISTS] as const;
export type Panel = (typeof PANELS)[number];

/** Whether the strip of icons is on screen: always, unless someone puts it away. */
const [railOpen, setRailSignal] = createSignal(read<unknown>("quire.sidebar.strip", true) !== false);
export { railOpen };
/**
 * Whether a panel is open beside it. Until it is chosen: with a notebook, yes, unless the sidebar
 * was closed in a version that had no strip (`quire.sidebar.open`).
 */
const paneRead = read<unknown>("quire.sidebar.pane", null);
const [pane, setPaneSignal] = createSignal<boolean | null>(
  typeof paneRead === "boolean" ? paneRead : read<unknown>("quire.sidebar.open", null) === false ? false : null,
);
/** Which one. Until it is chosen: the notebook when there is one, else the headings. */
const panelRead = read<unknown>("quire.sidebar.panel", null);
const [picked, setPicked] = createSignal<Panel | null>(PANELS.find((p) => p === panelRead) ?? null);

export const panel = (): Panel => {
  const p = picked() ?? (nb.book ? "notebook" : "headings");
  return isWeb && p === "notebook" ? "headings" : p;
};

/** A second panel, under that one. */
const belowRead = read<unknown>("quire.sidebar.below", null);
const [second, setSecond] = createSignal<Panel | null>(PANELS.find((p) => p === belowRead) ?? null);

export const below = (): Panel | null => {
  const p = second();
  return p === panel() || (isWeb && p === "notebook") ? null : p;
};

/** The part of the height that the panel above has, with two. */
const SPLIT_LEAST = 0.15;
const [splitAt, setSplitSignal] = createSignal(0.5);
export { splitAt };
export function setSplitAt(part: number) {
  const at = Number.isFinite(part) ? Math.min(1 - SPLIT_LEAST, Math.max(SPLIT_LEAST, part)) : 0.5;
  setSplitSignal(at);
  write("quire.sidebar.split", at);
}
setSplitAt(Number(read<unknown>("quire.sidebar.split", 0.5)));

/** Whether a panel is on screen. */
export const sidebarShown = () => pane() ?? nb.book !== null;

export function setRailOpen(open: boolean) {
  setRailSignal(open);
  write("quire.sidebar.strip", open);
}

export function setPaneOpen(open: boolean) {
  setPaneSignal(open);
  write("quire.sidebar.pane", open);
}

export const panelShown = (p: Panel) => sidebarShown() && (p === panel() || p === below());

function setPanels(above: Panel, under: Panel | null) {
  batch(() => {
    setPicked(above);
    write("quire.sidebar.panel", above);
    setSecond(under);
    write("quire.sidebar.below", under);
    setPaneOpen(true);
  });
}

/** Open a panel: in the place of the one that is open, or of the one above when there are two. */
export function showPanel(p: Panel) {
  if (p === below()) setPaneOpen(true);
  else setPanels(p, below());
}

/** Open a panel above or below the one that is open; with two, it takes the place of the one there. */
export function placePanel(p: Panel, where: "above" | "below") {
  const [top, under] = [panel(), below()];
  // one of the two that show changes places with the other; one alone has no other to be beside
  if (p === top) return where === "below" && under ? setPanels(under, p) : setPaneOpen(true);
  if (where === "below") setPanels(top, p);
  else setPanels(p, under === null || under === p ? top : under);
}

/** Close one panel: the other, if there is one, has the whole height. */
export function hidePanel(p: Panel) {
  const under = below();
  if (under === null) return setPaneOpen(false);
  setPanels(p === under ? panel() : under, null);
}

export function setSidebarWidth(px: number) {
  const w = sidebarFit(px);
  setSidebarWidthSignal(w);
  write("quire.sidebar.width", w);
}

export function setExpanded(rel: string, open: boolean) {
  setNb("expanded", rel, open);
  if (nb.book) write(expandedKey(nb.book.path), unwrap(nb.expanded));
}

/** Open the sections that lead to `rel`, so it shows. */
function expandTo(rel: string) {
  for (let p = parentOf(rel); p; p = parentOf(p)) if (!nb.expanded[p]) setExpanded(p, true);
}

// ---------------------------------------------------------------------------
// Saving as you go
// ---------------------------------------------------------------------------

const SAVE_DELAY = 600;
/** A save that failed is tried again by itself, a few times, waiting longer each time. */
const RETRY_DELAY = 2000;
const RETRIES = 4;
let saveTimer: ReturnType<typeof setTimeout> | undefined;
let saving: Promise<void> = Promise.resolve();
let writes = 0;

function clearSave() {
  clearTimeout(saveTimer);
  saveTimer = undefined;
}

function armSave(delay: number) {
  clearSave();
  saveTimer = setTimeout(() => {
    saveTimer = undefined;
    void flushSave();
  }, delay);
}

/** Notes being read, to open. */
let reading = 0;
/** Whether a save is waiting for its moment or being written, a change to the notebook is under
 *  way or a note is being opened (for tests: see idle.ts). */
export const notebookBusy = () => saveTimer !== undefined || writes > 0 || turns > 0 || reading > 0;
let retries = 0;
/** The note or section being moved to the Trash right now; nothing may write it back meanwhile. */
let leaving: string[] = [];
const isLeaving = (rel: string | null) => !!rel && leaving.some((l) => within(rel, l));
/**
 * What is being renamed, moved or duplicated right now. The open note's path changes only once the
 * disk has done it, which may take long on a synced folder: a save made meanwhile would write the
 * old path again and make a second copy of the note. Edits made meanwhile wait, and are saved to
 * the new path when it is done (`holding`).
 */
let moving: string[] = [];
/** Settles when the change that holds the open note is done (at once when there is none). */
let held: Promise<void> = Promise.resolve();
const isHeld = (rel: string | null) => isLeaving(rel) || (!!rel && moving.some((m) => within(rel, m)));
/** Notes whose newest edits are not saved because the file changed on disk and the person walked
 *  away from the question: autosave leaves them alone until Save is asked for. */
const suspended = new Set<string>();

/**
 * Do `change` (a rename, a move, a copy of `rels`) with autosave held for the open note when it is
 * among them: what was typed so far is saved first, to where the note is now; edits made during
 * the change are saved to where it is afterwards.
 */
async function holding<T>(rels: string[], change: () => Promise<T>): Promise<T> {
  let release = () => {};
  if (nb.current && rels.some((r) => within(nb.current!, r))) {
    // typed up to the moment the hold starts; nothing awaits between this and the hold
    do await flushBeforeLeaving();
    while (moving.length);
    moving = rels;
    held = new Promise((r) => (release = r));
  }
  try {
    return await change();
  } finally {
    // only its own hold: a change to other notes may end while this one's is under way
    if (moving === rels) moving = [];
    release();
    if (nb.current && state.dirty) void flushSave();
  }
}

/** Save the current note now if it has changes; resolves once it is on disk. `explicit`: asked for
 *  (⌘S), so a question left unanswered is asked again. */
export function flushSave(explicit = false): Promise<void> {
  clearSave();
  const rel = nb.current;
  const path = state.path;
  if (!rel || !path || !state.dirty || isHeld(rel)) return saving;
  if (explicit) suspended.delete(path);
  else if (suspended.has(path)) return saving;
  const rev = state.rev;
  // the title lives in the file name; the document carries it for headers and PDFs
  ensureDocId();
  const doc: Doc = { ...structuredClone(unwrap(state.doc)) };
  doc.meta = { ...doc.meta, title: titleOf(rel) };
  writes++;
  saving = saving
    .then(async () => {
      // this may have waited behind a slow save, or a rename: if the note is not where it was, or
      // is being moved now, leave it; whoever moved it saves it to its new place when done. The
      // save before this one may have written these same edits already
      if (state.path !== path || nb.current !== rel || isHeld(rel) || !state.dirty) return;
      const outcome = await saveChecked(path, doc, path, true, true);
      if (outcome === "saved") {
        retries = 0;
        suspended.delete(path);
        if (state.path === path) markSaved(rev);
      } else if (outcome === "cancelled") {
        suspended.add(path);
      } else {
        // Save As writes the copy; the note itself must not be written meanwhile (it is theirs)
        if (outcome === "copy") suspended.add(path);
        // after this save is out of the way: both of these save, or read, the note themselves
        setTimeout(() => void (outcome === "theirs" ? reloadFromDisk() : saveAsCopy()));
      }
    })
    .catch((e) => {
      flash(t("notebook.couldNotSave", { name: titleOf(rel), error: (e as Error).message }));
      // a drive that was busy or away for a moment: the note is still Edited, so try again
      // rather than wait for the next edit
      if (retries < RETRIES && state.path === path) {
        clearSave();
        armSave(RETRY_DELAY * 2 ** retries++);
      }
    })
    .finally(() => {
      writes--;
    });
  return saving;
}

/**
 * Save the note before another document takes its place, with what was typed while that one
 * was being read too: save again until nothing new was typed during the save. A note that is
 * being renamed or moved can only be saved once that is done, so this waits for it.
 */
export async function flushBeforeLeaving() {
  let rev = -1;
  while (moving.length) await held;
  while (nb.current && state.dirty && state.rev !== rev) {
    rev = state.rev;
    await flushSave();
  }
}

/** Changes to a note in a notebook are saved shortly after you stop. */
export function installAutosave() {
  createRoot(() =>
    createEffect(
      on(
        () => state.rev,
        () => {
          if (!nb.current || !state.dirty || isHeld(nb.current)) return;
          // an edit's own save may be tried again as often as the first
          retries = 0;
          clearSave();
          armSave(SAVE_DELAY);
        },
      ),
    ),
  );
  // leaving the window (another app, a crash) shouldn't wait for the timer
  window.addEventListener("blur", () => void flushSave());
  window.addEventListener("focus", () => void refresh());
  document.addEventListener("visibilitychange", () => document.hidden && void flushSave());
}

// ---------------------------------------------------------------------------
// Opening
// ---------------------------------------------------------------------------

function call<T>(op: string, args: Record<string, unknown> = {}) {
  return api.notebook<T>(op, { root: nb.book?.path, ...args });
}

/** Reread the folder: after a change, or when the window comes back (files changed in Finder). */
let listing = 0;
export async function refresh() {
  if (!nb.book) return;
  // only the listing asked for last is shown: an older one can come back after a newer one
  const mine = ++listing;
  try {
    const book = await call<Notebook>("list");
    if (mine !== listing) return;
    setNb("book", reconcile(book, { key: "rel" }));
    // the open note was moved or deleted outside Quire
    if (nb.current && !find(nb.current)) setNb("current", null);
    if (nb.selected.some((r) => !find(r)))
      select(
        nb.selected.filter((r) => find(r)),
        null,
      );
  } catch {
    // the folder went away (a disconnected drive): keep what is shown
  }
}

export async function openNotebook(path: string, note?: string | null) {
  await flushBeforeLeaving();
  const book = await api.notebook<Notebook>("list", { root: path });
  batch(() => {
    setNb({
      book,
      current: null,
      renaming: null,
      selected: [],
      anchor: null,
      query: "",
      hits: null,
      expanded: read(expandedKey(book.path), {}),
    });
    undoMoves.length = 0;
  });
  rememberNotebook(book.path);
  write("quire.notebook.last", book.path);
  const wanted = note ?? read<string | null>(lastNoteKey(), null);
  const first = (wanted && find(wanted)) || notes()[0];
  if (first) await openNote(first.rel);
  else await newNote("");
}

export async function closeNotebook() {
  await flushBeforeLeaving();
  setNb({ book: null, current: null, renaming: null, selected: [], anchor: null, query: "", hits: null, expanded: {} });
  undoMoves.length = 0;
  write("quire.notebook.last", null);
}

/** Open a note of the notebook; `region` scrolls to and selects that region. */
export async function openNote(rel: string, region?: string | null) {
  if (rel !== nb.current) {
    const current = startOpen();
    const picked = unwrap(nb.selected);
    // a table cell being typed is not in the document until the edit ends
    commitEditing();
    await flushSave();
    const path = absPath(rel);
    let opened: Opened;
    reading++;
    try {
      opened = await api.open(path);
    } catch (e) {
      if (!current()) return;
      flash(t("notebook.couldNotOpen", { name: titleOf(rel), error: (e as Error).message }));
      return void refresh();
    } finally {
      reading--;
    }
    // another note or document was asked for meanwhile: that one shows
    if (!current()) return;
    commitEditing();
    await flushBeforeLeaving();
    if (!current()) return;
    // a note whose newest edits could not be saved (the file changed on disk and the question
    // was left, or the disk is full or away) stays until that is settled, rather than lose them
    if (state.dirty && state.path && (nb.current || suspended.has(state.path))) {
      flash(t("disk.stillUnsaved", { name: titleOf(nb.current ?? rel) }));
      return;
    }
    // an opened note takes the keyboard to its page, but not from someone who has gone on in the
    // tree meanwhile (an arrow key, ⇧-click then Delete)
    const inTree = document.activeElement;
    const wentOn = unwrap(nb.selected) !== picked && !!inTree?.closest('[role="tree"]');
    loadDoc(opened.doc, path);
    reportOpened(path, opened);
    fadeInPage();
    // show the file's name as its title in headers, without counting it as an edit
    setTitle(titleOf(rel));
    setNb("current", rel);
    // rows picked while the note was being read (⇧-click right after a click) stay picked
    if (unwrap(nb.selected) === picked) select([rel]);
    write(lastNoteKey(), rel);
    expandTo(rel);
    if (wentOn && document.contains(inTree)) (inTree as HTMLElement).focus({ preventScroll: true });
  }
  if (region) setTimeout(() => revealRegion(region), 60);
}

/** Read the open note again from disk, dropping what was changed here (it changed outside Quire). */
export async function reloadNote() {
  const rel = nb.current;
  const path = state.path;
  if (!rel || !path) return;
  const current = startOpen();
  try {
    const opened = await api.open(path);
    if (!current() || nb.current !== rel) return;
    loadDoc(opened.doc, path);
    reportOpened(path, opened);
    setTitle(titleOf(rel));
    suspended.delete(path);
    flash(t("disk.reloaded", { name: titleOf(rel) }));
  } catch (e) {
    flash(t("notebook.couldNotOpen", { name: titleOf(rel), error: (e as Error).message }));
  }
}

/** The open note's title is its file's name; its file may have no `meta` yet. */
const setTitle = (title: string) => setState("doc", "meta", (m) => ({ ...(m ?? {}), title }));

/** Switching notes cross-fades the page instead of cutting to it. */
function fadeInPage() {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  document.querySelector(".canvas-pane")?.animate(
    [
      { opacity: 0.35, transform: "translateY(4px)" },
      { opacity: 1, transform: "none" },
    ],
    { duration: 200, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" },
  );
}

/** After a document was opened by its path (File ▸ Open, Recent): is it one of ours? */
export function adoptPath(path: string | null) {
  const rel = relOf(path);
  const was = nb.current;
  setNb("current", rel && find(rel) ? rel : null);
  // the note that was open, picked as the open one, isn't picked once another document is
  if (was && was !== nb.current && nb.selected.length === 1 && nb.selected[0] === was)
    select(nb.current ? [nb.current] : []);
  if (nb.current) {
    write(lastNoteKey(), nb.current);
    expandTo(nb.current);
  }
}

// ---------------------------------------------------------------------------
// Changes
// ---------------------------------------------------------------------------

/** Every rename and move so far, oldest first. */
const moves: { from: string; to: string }[] = [];

/**
 * Where items named now are by the time their change gets its turn. A change asked for while a
 * rename is still being written names its note as it was called then; without this it would look
 * for a file that is gone, and the second of two quick renames would be lost.
 */
function whereabouts(): (rel: string) => string {
  const asked = moves.length;
  return (rel) =>
    moves.slice(asked).reduce((r, { from, to }) => (within(r, from) ? to + r.slice(from.length) : r), rel);
}

/** After `from` became `to`, what followed it follows: the open note, open sections, the selection. */
function follow(from: string, to: string) {
  moves.push({ from, to });
  const moved = (r: string) => (within(r, from) ? to + r.slice(from.length) : r);
  batch(() => {
    // renamed where it is: its row stays the same row when the new listing arrives, so a name
    // already being typed there again keeps its field
    if (parentOf(from) === parentOf(to))
      setNb(
        produce((s) => {
          for (const n of walk(s.book?.children)) n.rel = moved(n.rel);
        }),
      );
    if (nb.renaming) setNb("renaming", moved(nb.renaming));
  });
  // open sections stay open under their new name
  const exp = { ...unwrap(nb.expanded) };
  for (const k of Object.keys(exp))
    if (within(k, from)) {
      exp[moved(k)] = exp[k];
      if (moved(k) !== k) delete exp[k];
    }
  setNb("expanded", reconcile(exp));
  if (nb.book) write(expandedKey(nb.book.path), exp);
  setNb({ selected: nb.selected.map(moved), anchor: nb.anchor && moved(nb.anchor) });
  // a move still to undo finds its items, and their old places, under their new names
  for (const u of undoMoves)
    for (const it of u.items) {
      it.now = moved(it.now);
      it.dir = moved(it.dir);
    }
  const cur = nb.current;
  if (!cur || !within(cur, from)) return;
  setNb("current", moved(cur));
  if (state.path) moveStamp(state.path, absPath(moved(cur)));
  setState("path", absPath(moved(cur)));
  setTitle(titleOf(moved(cur)));
  write(lastNoteKey(), moved(cur));
}

/** Do a change on disk, then reread the folder. `apply` runs in between, so the open note
 *  already follows a rename or move when the new listing arrives. Changes run one at a time,
 *  in the order asked for: a name typed and a new section clicked straight after it don't
 *  cross on disk. */
function run<T>(what: Key, fn: () => Promise<T>, apply?: (v: T) => void): Promise<T | undefined> {
  return inTurn(() => runNow(what, fn, apply));
}

/** `run`, from inside a change that already has its turn (a move, the Trash). */
async function runNow<T>(what: Key, fn: () => Promise<T>, apply?: (v: T) => void): Promise<T | undefined> {
  try {
    const v = await fn();
    apply?.(v);
    return v;
  } catch (e) {
    flash(t(what, { error: (e as Error).message }));
    return undefined;
  } finally {
    await refresh();
  }
}

/** Where a new item goes "where you are": beside the open note, in its section. */
function besideCurrent(): { dir: string; index?: number } {
  const cur = nb.current;
  if (!cur || !find(cur)) return { dir: "" };
  const dir = parentOf(cur);
  const at = childrenOf(dir).findIndex((n) => n.rel === cur);
  return { dir, index: at < 0 ? undefined : at + 1 };
}

/** Where a new section goes by default: right after the section the open note is in (or after
 *  the note, at the top level). */
function besideOpenSection(): { dir: string; index?: number } {
  const cur = nb.current && find(nb.current) ? nb.current : null;
  const beside = cur && parentOf(cur) ? parentOf(cur) : cur;
  const dir = beside ? parentOf(beside) : "";
  const at = beside ? childrenOf(dir).findIndex((n) => n.rel === beside) : -1;
  return { dir, index: at < 0 ? undefined : at + 1 };
}

/** What a new note is saved as: a `.quirez`, unless every note in the notebook is a `.quire`
 *  folder (a notebook kept in Git), whose new notes are folders as well. */
export function noteExt(): "quire" | "quirez" {
  const all = notes();
  return all.length > 0 && all.every((n) => /\.quire$/i.test(n.rel)) ? "quire" : DOC_EXT;
}

/** A new note, opened with its name ready to type: in section `dir` at `index` there, or by
 *  default right after the open note. */
export async function newNote(dir?: string, index?: number) {
  if (!nb.book) return;
  // its name is typed in the notebook's panel
  if (sidebarShown()) showPanel("notebook");
  // "beside the open note" is worked out when this change has its turn, from the listing as the
  // changes before it left it (a rename just typed)
  let at = dir ?? "";
  const rel = await run("notebook.couldNot.makeNote", () => {
    const place = dir === undefined ? besideCurrent() : { dir, index };
    at = place.dir;
    return call<string>("create_note", { dir: place.dir, ext: noteExt(), index: place.index });
  });
  if (!rel) return;
  if (at) setExpanded(at, true);
  await openNote(rel);
  setNb("renaming", rel);
}

/** A new section with its name ready to type: in section `dir` at `index` there, or by default
 *  right after the section the open note is in (or after the note, at the top level). */
export async function newSection(dir?: string, index?: number) {
  if (!nb.book) return;
  // its name is typed in the notebook's panel
  if (sidebarShown()) showPanel("notebook");
  // where it goes is worked out when this change has its turn, as for a new note
  let at = dir ?? "";
  const rel = await run("notebook.couldNot.makeSection", () => {
    const place = dir === undefined ? besideOpenSection() : { dir, index };
    at = place.dir;
    return call<string>("create_section", { dir: place.dir, index: place.index });
  });
  if (!rel) return;
  if (at) setExpanded(at, true);
  setExpanded(rel, true);
  select([rel]);
  setNb("renaming", rel);
  return rel;
}

/** "New Section with 3 Items": a section where the first of them was, holding them all. */
export async function newSectionWith(rels: string[]) {
  const items = topmost(rels);
  const first = items[0];
  if (!nb.book || first === undefined) return;
  const dir = parentOf(first);
  const index = childrenOf(dir).findIndex((n) => n.rel === first);
  const sec = await run("notebook.couldNot.makeSection", () =>
    call<string>("create_section", { dir, index: Math.max(0, index) }),
  );
  if (!sec) return;
  await moveItems(items, sec, 0, { undo: false, quiet: true });
  if (dir) setExpanded(dir, true);
  setExpanded(sec, true);
  select([sec]);
  setNb("renaming", sec);
}

export async function rename(rel: string, name: string) {
  setNb("renaming", null);
  const now = whereabouts();
  // its turn is taken now, before the open note is saved: a section asked for while that save
  // is written comes after the rename, as it was asked for after it
  await inTurn(async () => {
    const at = now(rel);
    const current = find(at);
    if (!current || name.trim() === current.name) return;
    await holding([at], () =>
      runNow(
        "notebook.couldNot.rename",
        () => call<string>("rename", { rel: at, name }),
        (to) => follow(at, to),
      ),
    );
  });
}

/** How to put a move back: each item, where it came from and its place there. */
interface Undo {
  items: { now: string; dir: string; index: number }[];
  what: string;
}
const undoMoves: Undo[] = [];
/** The last move, while it can still be undone (the sidebar offers Undo). */
export const [lastMove, setLastMove] = createSignal<{ what: string; seq: number } | null>(null);
let moveSeq = 0;

const labelOf = (rels: string[]) =>
  rels.length === 1 ? (find(rels[0])?.name ?? titleOf(rels[0])) : t("notebook.items", { count: rels.length });
const sectionName = (to: string) =>
  to ? (find(to)?.name ?? baseOf(to)) : (nb.book?.name ?? t("notebook.theNotebook"));

/**
 * Move sections and notes into section `to` (`""` is the notebook itself), side by side at
 * `index` among the items that stay there (the end by default), keeping their order in the
 * sidebar. A section takes everything in it along. The move can be undone (⌘Z in the sidebar).
 */
export function moveItems(
  rels: string[],
  to: string,
  index?: number,
  opts: { undo?: boolean; quiet?: boolean } = {},
): Promise<string[] | undefined> {
  const now = whereabouts();
  return inTurn(() => moveNow(rels.map(now), now(to), index, opts));
}

/**
 * Moves, their undoing and trashing one at a time: each works out places from the sidebar as
 * the one before left it, not as it was when it was asked for (⌘Z twice, a drag during Undo).
 */
let busy: Promise<unknown> = Promise.resolve();
let turns = 0;
function inTurn<T>(fn: () => Promise<T>): Promise<T> {
  turns++;
  const done = busy.then(fn).finally(() => turns--);
  busy = done.catch(() => {});
  return done;
}

async function moveNow(
  rels: string[],
  to: string,
  index?: number,
  opts: { undo?: boolean; quiet?: boolean } = {},
): Promise<string[] | undefined> {
  const items = topmost(rels);
  if (!items.length) return;
  if (index !== undefined && changesNothing(items, to, index)) return items;
  // where each one is now, to put it back
  const back = items.map((r) => ({
    dir: parentOf(r),
    index: childrenOf(parentOf(r)).findIndex((n) => n.rel === r),
  }));
  const what = labelOf(items);
  const moved = await holding(items, () =>
    runNow(
      items.length > 1 ? "notebook.couldNot.moveMany" : "notebook.couldNot.move",
      () => call<string[]>("move_many", { rels: items, to, index }),
      (now) => {
        batch(() => {
          items.forEach((r, i) => now[i] !== r && follow(r, now[i]));
          select(now);
        });
      },
    ),
  );
  if (!moved) return;
  if (to) setExpanded(to, true);
  if (opts.undo !== false) {
    undoMoves.push({ items: moved.map((now, i) => ({ now, ...back[i] })), what });
    if (undoMoves.length > 20) undoMoves.shift();
  }
  if (!opts.quiet) {
    const msg = t("notebook.moved", { what, where: sectionName(to) });
    announce(msg);
    if (opts.undo !== false) setLastMove({ what: msg, seq: ++moveSeq });
  }
  return moved;
}

/** Put the last move back (⌘Z in the sidebar, or Undo on its message). */
export const undoMove = () => inTurn(undoNow);

async function undoNow() {
  const last = undoMoves.pop();
  setLastMove(null);
  if (!last) return false;
  // back to each section in turn, lowest place first, so every place is right as it is filled
  const byDir = new Map<string, { now: string; index: number }[]>();
  for (const it of last.items) byDir.set(it.dir, [...(byDir.get(it.dir) ?? []), it]);
  for (const [dir, list] of byDir) {
    list.sort((a, b) => a.index - b.index);
    for (const it of list) {
      const rel = it.now;
      if (!find(rel)) continue;
      await moveNow([rel], dir, Math.max(0, it.index), { undo: false, quiet: true });
    }
  }
  select(last.items.map((it) => (it.dir ? `${it.dir}/${baseOf(it.now)}` : baseOf(it.now))).filter((r) => find(r)));
  announce(t("notebook.undidMove", { what: last.what }));
  return true;
}

export async function duplicate(rel: string) {
  const copy = await holding([rel], () => run("notebook.couldNot.duplicate", () => call<string>("duplicate", { rel })));
  if (copy) await openNote(copy);
}

export async function setStyle(rel: string, style: { color?: string | null; icon?: string | null }) {
  const now = whereabouts();
  await run("notebook.couldNot.change", () => {
    // as the change before this one left it: a colour, then an icon, keeps both
    const at = now(rel);
    const node = find(at);
    return call("set_style", {
      rel: at,
      color: style.color === undefined ? node?.color : style.color,
      icon: style.icon === undefined ? node?.icon : style.icon,
    });
  });
}

/** Move to the system's Trash; the open note moves on to its neighbour. */
export const trashItem = (rel: string) => trashItems([rel]);

/** Move several items to the system's Trash. If the open note goes, the note after them opens
 *  (or the one before; a new note when none is left). */
export async function trashItems(rels: string[]) {
  // the note to open after is opened once the Trash has finished its turn
  const now = whereabouts();
  const then = await inTurn(() => trashNow(rels.map(now)));
  if (then) await then();
}

async function trashNow(rels: string[]): Promise<(() => Promise<unknown>) | undefined> {
  const items = topmost(rels);
  if (!items.length) return;
  const holdsCurrent = !!nb.current && items.some((r) => within(nb.current!, r));
  const gone = (r: string) => items.some((g) => within(r, g));
  const list = notes().map((n) => n.rel);
  const at = list.findIndex((r) => r === nb.current);
  const next =
    list.slice(Math.max(0, at)).find((r) => !gone(r)) ??
    list
      .slice(0, Math.max(0, at))
      .reverse()
      .find((r) => !gone(r));
  const names = labelOf(items);
  // edits to what is being trashed must not be saved back while it goes (that would make the
  // file again), but they stay marked if it stays
  leaving = items;
  let unsaved = false;
  if (holdsCurrent) {
    clearSave();
    await saving;
    unsaved = state.dirty;
    setState({ dirty: false });
  }
  let trashed = 0;
  const ok = await runNow("notebook.couldNot.trash", async () => {
    for (const rel of items) {
      await call("trash", { rel });
      trashed++;
    }
    return true;
  });
  leaving = [];
  const currentGone = holdsCurrent && !!nb.current && !find(nb.current);
  if (!ok && !currentGone) {
    // edits made while it was going are still in the note, so they are saved after all
    if (holdsCurrent && nb.current && (unsaved || state.dirty)) {
      setState({ dirty: true });
      void flushSave();
    }
    if (!trashed) return;
  }
  // a moved item's old place can't be put back once it is gone
  undoMoves.length = 0;
  setLastMove(null);
  select(nb.selected.filter((r) => !gone(r)));
  flash(ok ? t("notebook.trashed", { names }) : t("notebook.trashedSome", { trashed, count: items.length }));
  if (holdsCurrent && (ok || currentGone)) {
    setNb("current", null);
    return next ? () => openNote(next) : () => newNote("");
  }
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

let searchTimer: ReturnType<typeof setTimeout> | undefined;
let searchSeq = 0;

export function setQuery(q: string) {
  setNb("query", q);
  clearTimeout(searchTimer);
  if (!q.trim()) return setNb("hits", null);
  searchTimer = setTimeout(async () => {
    const seq = ++searchSeq;
    await flushSave(); // so the note being written is found as it is now
    const hits = await call<Hit[]>("search", { query: q, limit: 60 }).catch(() => [] as Hit[]);
    if (seq === searchSeq && nb.query === q) setNb("hits", hits);
  }, 120);
}
