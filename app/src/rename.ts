// Renaming a variable, a function or a named table everywhere it is used. When a line is left
// with another name in its definition (`L := 2 m` is now `L.total := 2 m`), the uses of the old
// name are offered the new one, beside the formula: Tab or a click takes it, Esc or going on
// working leaves them as they are. "Rename Variable…" in the context menu asks for the name
// first. The engine says which places are that variable (`api.rename`); nothing here searches text.
import { createSignal } from "solid-js";
import { unwrap } from "solid-js/store";
import { announce } from "./a11y";
import { api } from "./api";
import { t } from "./i18n";
import { definedPrime, primesIn } from "./primes";
import { commitEditing, findDraft, lastUndoStep, layout, loadCount, mutate, onEditEnded, state } from "./store";
import type { Region, Rename } from "./types";

export interface Offer {
  id: string;
  from: string;
  to: string;
  /** Asked from the menu: the new name is being typed. */
  asking: boolean;
  /** What it would change; null while the engine hasn't said. */
  found: Rename | null;
  /** How many places, as last counted: it stays while the next name is looked at. */
  uses: number;
  /** For the math of a table's cell: the name it gives a value to now. */
  cell?: () => string | undefined;
  /** Why the name typed can't be used, from the engine. */
  error: string | null;
}

const [offer, setOffer] = createSignal<Offer | null>(null);
export { offer };

/** The undo step the edit of the definition made: accepting right after it is part of it. */
let step: string | undefined;
/** The last offer left without an answer: another change to the same definition starts from its name. */
let passed: { key: string; from: string; load: number } | null = null;
/** ↩ was pressed in the field before the engine had answered for the name in it. */
let hurry = false;
/** Grows with everything typed or pressed: an answer that comes after more of it is too late. */
let went = 0;
let waiting = 0;

/** Whether the engine is still working out an offer (for tests: see idle.ts). */
export const renamePending = () => waiting > 0;

const NAME = String.raw`[\p{L}_∞…°][\p{L}\p{N}_′″‴]*(?:\.[\p{L}\p{N}_′″‴]+)*`;
const DEFINITION = new RegExp(String.raw`^\s*(${NAME})\s*(?:\(([^()]*)\))?\s*(?::=|≔|≡|::=)`, "u");

/** What a definition gives a value: its name, and how many parameters when it is a function. */
export function defined(expr: string | undefined): { name: string; params: number | null } | null {
  const m = DEFINITION.exec(expr ?? "");
  if (!m) return null;
  return { name: m[1], params: m[2] === undefined ? null : m[2].split(",").length };
}

/** The name region `r` defines, that "Rename Variable…" can change. */
export function renamable(r: Region | undefined): string | null {
  if (r?.kind === "math") return defined(r.expr)?.name ?? null;
  if (r?.kind === "choice" || (r?.kind === "table" && Array.isArray(r.rows)))
    return String(r.name ?? "").trim() || null;
  return null;
}

const regionOf = (id: string) => layout().byId.get(id)?.region;

/** The engine's answer, or null when it has none or came too late (`fresh` says no). */
async function ask(id: string, from: string, to: string, fresh: () => boolean): Promise<Rename | string | null> {
  waiting++;
  try {
    const found = await api.rename(unwrap(state.doc), id, from, to);
    return fresh() ? found : null;
  } catch (e) {
    return fresh() ? String((e as Error).message ?? e) : null;
  } finally {
    waiting--;
  }
}

/**
 * Region `id` now calls `to` what it called `from`: offer to change what still says `from`. `cell`:
 * it is the math of a table's cell that does, told apart by `key`; `name` reads what it says now.
 */
export async function renamed(
  id: string,
  from: string | null | undefined,
  to: string | null | undefined,
  cell?: { key: string; name: () => string | undefined },
) {
  if (!from || !to || from === to) return;
  const now = went;
  const last = lastUndoStep();
  const fresh = () => went === now && (cell ? cell.name() : renamable(regionOf(id))) === to;
  const key = cell?.key ?? id;
  const again = passed?.key === key && passed.load === loadCount() ? passed.from : from;
  const names = again !== from && again !== to ? [from, again] : [from];
  for (const name of names) {
    const found = await ask(id, name, to, fresh);
    if (!found || typeof found === "string") continue;
    if (!found.uses) continue;
    step = last;
    passed = { key, from: name, load: loadCount() };
    setOffer({ id, from: name, to, asking: false, found, uses: found.uses, error: null, cell: cell?.name });
    announce(offerText(offer()!) + (found.taken || cell ? "" : ` (${t("rename.key")})`));
    return;
  }
}

onEditEnded((id, before) => {
  const r = regionOf(id);
  const [was, is] = [defined(before), defined(r?.expr)];
  if (r?.kind === "math" && was && is && was.params === is.params) void renamed(id, was.name, is.name);
});

/** "Rename Variable…": ask for the new name beside region `id`. */
export function askRename(id: string) {
  const from = renamable(regionOf(id));
  if (!from) return;
  commitEditing();
  setOffer({ id, from, to: from, asking: true, found: null, uses: 0, error: null });
  void typeName(from);
}

/** The new name as typed so far: how many places it changes, or why it can't be. */
export async function typeName(to: string) {
  const o = offer();
  if (!o?.asking) return;
  to = to.trim();
  // `V'` and `f'c`, as they are typed in a formula
  to = definedPrime(to) ?? primesIn(to);
  hurry = false;
  setOffer({ ...o, to, found: null, error: null });
  if (!to) return;
  // the count is there from the start, for the name it still has
  const same = to === o.from;
  const found = await ask(o.id, o.from, same ? `${to}_` : to, () => offer()?.asking === true && offer()?.to === to);
  if (found === null) return;
  if (typeof found === "string") setOffer({ ...offer()!, found: null, error: t("rename.invalid", { name: to }) });
  else {
    setOffer({ ...offer()!, found: same ? { ...found, taken: undefined } : found, uses: found.uses });
    if (hurry) void acceptRename();
  }
}

/** What the offer says. */
export function offerText(o: Offer): string {
  if (o.found?.taken?.kind === "defined" && o.asking) return t("rename.defined", { name: o.to });
  if (o.found?.taken)
    return t(o.found.taken.kind === "defined" ? "rename.taken" : "rename.takenLocal", { name: o.to, old: o.from });
  return t("rename.offer", { from: o.from, to: o.to, count: o.uses });
}

/** Whether the offer can be taken as it stands. */
export const canRename = (o: Offer) => !!o.found && !o.found.taken && !o.error && o.to !== "" && o.to !== o.from;

export function dismissRename() {
  setOffer(null);
}

/** Something was typed or pressed elsewhere: an offer still open is passed over. */
export function wentOn() {
  went++;
  if (offer()) dismissRename();
}

/** Make the change: one undo step, joined to the edit of the definition when it was just made. */
export async function acceptRename() {
  const o = offer();
  if (!o || !canRename(o)) {
    hurry = !!o?.asking && !o.found && !o.error && o.to !== o.from;
    return;
  }
  // a line opened meanwhile (Tab goes to the next one) closes: its undo step starts elsewhere
  commitEditing();
  setOffer(null);
  passed = null;
  let edits = o.found!.edits;
  const stale = () => edits.some((e) => read(regionOf(e.regionId), e.pointer) !== e.was);
  if (stale()) {
    const again = await ask(o.id, o.from, o.to, () => true);
    if (!again || typeof again === "string" || again.taken) return;
    edits = again.edits;
    if (stale()) return;
  }
  const joined = !o.asking && step !== undefined && lastUndoStep() === step;
  mutate((d) => {
    for (const e of edits) {
      const r = findDraft(d, e.regionId);
      if (r) write(r, e.pointer, e.text);
    }
  }, !joined);
  announce(t("rename.done", { from: o.from, to: o.to, count: o.uses }));
}

type Tree = Record<string, unknown>;
const keys = (pointer: string) =>
  pointer
    .slice(1)
    .split("/")
    .map((k) => k.replace(/~1/g, "/").replace(/~0/g, "~"));

/** The value at a JSON pointer in a region. */
function read(r: Region | undefined, pointer: string): unknown {
  return keys(pointer).reduce<unknown>((v, k) => (v as Tree | undefined)?.[k], r);
}

function write(r: Region, pointer: string, text: string) {
  const path = keys(pointer);
  const last = path.pop()!;
  const holder = path.reduce<unknown>((v, k) => (v as Tree | undefined)?.[k], r) as Tree | undefined;
  if (holder) holder[last] = text;
}
