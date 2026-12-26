// Review and sign-off: who prepared, checked and approved the document, and its revisions, kept
// in `meta.review` (docs/02-file-format.md §3). A signature holds the engine's mark of what was
// signed (crates/quire-service/src/review.rs); once the document says something else, the mark
// differs and the signature reads as out of date, here, on the page and in the Word export.
import { createEffect, createRoot, createSignal, on } from "solid-js";
import { unwrap } from "solid-js/store";
import { api, isWeb, type Version } from "./api";
import { ensureDocId } from "./history";
import { commitEditing, loadCount, state, updateDoc } from "./store";
import { prefs } from "./settings";
import type { Doc, Review, Revision, Role } from "./types";

/** The name last signed or commented with, on this computer; before that, the author in Settings. */
const SIGNER = "quire.signer";
export const signer = () => localStorage.getItem(SIGNER) || prefs.author.trim();
export const setSigner = (name: string) => localStorage.setItem(SIGNER, name);

export const ROLES: Role[] = ["prepared", "checked", "approved"];

export const [reviewOpen, setReviewOpen] = createSignal(false);

/** The document's review; anything in the file that isn't one is left alone and not shown. */
export function reviewOf(doc: Doc): Review {
  const r = doc.meta?.review;
  return r && typeof r === "object" && !Array.isArray(r) ? r : {};
}

export const signatureOf = (doc: Doc, role: Role) => {
  const s = reviewOf(doc)[role];
  return s && typeof s.name === "string" && s.name ? s : undefined;
};

export const revisionsOf = (doc: Doc): Revision[] => {
  const all = reviewOf(doc).revisions;
  return Array.isArray(all) ? all.filter((r) => r && typeof r.rev === "string" && r.rev) : [];
};

const signed = () => ROLES.some((role) => signatureOf(state.doc, role));

/** The mark of the document as it is now, worked out only while something in it is signed. */
const [mark, setMark] = createSignal<string | null>(null);
let asked = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
const [due, setDue] = createSignal(false);

/** Whether the mark of the last edit is still being worked out (a print waits for it). */
export const markPending = due;

createRoot(() =>
  createEffect(
    on([() => state.rev, () => state.path, signed], ([, , any]) => {
      const turn = ++asked;
      clearTimeout(timer);
      setDue(any);
      if (!any) return void setMark(null);
      timer = setTimeout(async () => {
        const now = await api.contentMark(unwrap(state.doc), state.path).catch(() => null);
        if (turn !== asked) return;
        setMark(now);
        setDue(false);
      }, 250);
    }),
  ),
);

/** Whether the document changed since `role` signed it; false while that isn't known. */
export function changedSince(role: Role): boolean {
  const s = signatureOf(state.doc, role);
  return !!s?.mark && mark() !== null && mark() !== s.mark;
}

/** The last role whose signature is out of date, for the toolbar. */
export const outdated = () => [...ROLES].reverse().find(changedSince);

/** `2026-12-22`, where the person is. */
export function today(d = new Date()): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

/** The revision after `last`: B after A, AA after Z, 3 after 2, P03 after P02; A for the first. */
export function nextRev(last: string | undefined): string {
  if (!last) return "A";
  const digits = /^(.*?)(\d+)$/.exec(last);
  if (digits) return digits[1] + String(Number(digits[2]) + 1).padStart(digits[2].length, "0");
  const letters = /^(.*?)([A-Z]+)$/.exec(last);
  if (!letters) return "";
  const out = letters[2].split("");
  for (let i = out.length - 1; i >= 0; i--) {
    if (out[i] !== "Z") {
      out[i] = String.fromCharCode(out[i].charCodeAt(0) + 1);
      return letters[1] + out.join("");
    }
    out[i] = "A";
  }
  return `${letters[1]}A${out.join("")}`;
}

/** Change the document's review, as one undo step. */
export function changeReview(fn: (r: Review) => void) {
  updateDoc((d) => {
    const meta = (d.meta ??= {});
    const review = { ...reviewOf(d) };
    fn(review);
    if (review.revisions && !review.revisions.length) delete review.revisions;
    if (Object.keys(review).length) meta.review = review;
    else delete meta.review;
  });
}

let stamping: Promise<unknown> | null = null;

/** A signature or revision whose mark is still being worked out, if any: a save waits for it. */
export const signing = () => stamping;

/**
 * Change the review with the mark of the document as it is on screen. False when another
 * document was opened meanwhile: that one isn't what was signed, so it is left alone.
 */
async function stamp(fn: (r: Review, mark: string) => void): Promise<boolean> {
  commitEditing();
  const loaded = loadCount();
  const work = api.contentMark(unwrap(state.doc), state.path).then((now) => {
    if (loadCount() !== loaded) return false;
    changeReview((r) => fn(r, now));
    return true;
  });
  // what failed is told to the person who signed, not to the save that waits
  const settled = work.catch(() => {});
  stamping = settled;
  try {
    return await work;
  } finally {
    if (stamping === settled) stamping = null;
  }
}

export const sign = (role: Role, name: string) => stamp((r, now) => (r[role] = { name, date: today(), mark: now }));

export const unsign = (role: Role) => changeReview((r) => delete r[role]);

/** What the version of revision `rev` is called in the version history, in every language. */
export const versionName = (rev: string) => `Rev. ${rev}`;

/**
 * Issue a revision of the document as it is now. Where there is a version history, the document
 * is kept there under the revision's name, so what changed since can be read later.
 */
export async function issue(rev: string, description: string, by: string) {
  const done = await stamp((r, now) => {
    const last: Revision = { rev, date: today(), description, by, mark: now };
    r.revisions = [...revisionsOf(state.doc).map((x) => ({ ...x })), last];
  });
  if (!done || isWeb || !state.path) return;
  ensureDocId();
  const [path, doc] = [state.path, structuredClone(unwrap(state.doc))];
  await api.keepVersion(path, doc, "revision");
  const id = doc.meta!.id!;
  const [newest] = await api.listVersions(path, id);
  if (newest) await api.nameVersion(path, id, newest.key, versionName(rev));
}

/** Take back the last revision: only it can go, so the ones before stay as they were issued. */
export const withdraw = () => changeReview((r) => (r.revisions = revisionsOf(state.doc).slice(0, -1)));

/** The versions kept of the open document's revisions, by revision. */
export async function revisionVersions(): Promise<Map<string, Version>> {
  const id = state.doc.meta?.id;
  if (isWeb || !state.path || !id) return new Map();
  const all = await api.listVersions(state.path, id).catch(() => [] as Version[]);
  // newest first: a revision issued again after being withdrawn is the later one
  return new Map(
    all
      .filter((v) => v.name)
      .reverse()
      .map((v) => [v.name!, v]),
  );
}
