// Comments on regions: what a checker, a teacher or a colleague says about a line, kept in
// `meta.review.comments` (docs/02-file-format.md §3). The comments on one region are one
// conversation, resolved and reopened as a whole. They are part of the review and not of what
// the document says: they never print or export, and don't put a signature out of date.
import { createMemo, createRoot } from "solid-js";
import { changeReview, reviewOf, today } from "./review";
import { findDraft, layout, newId, state } from "./store";
import type { Comment, Doc, Region } from "./types";

/** Who wrote a comment, as the file has it: nothing when that isn't a name. */
export const writer = (c: Comment): string => (typeof c.by === "string" ? c.by : "");

/** The document's comments, oldest first; anything in the file that isn't one is not shown. */
export function commentsOf(doc: Doc): Comment[] {
  const all = reviewOf(doc).comments;
  const text = (v: unknown) => typeof v === "string" && !!v;
  return Array.isArray(all) ? all.filter((c) => c && text(c.id) && text(c.region) && text(c.text)) : [];
}

/** A comment as the clipboard has it: whose it is, and what it says only for regions that were cut. */
export type CarriedComment = Pick<Comment, "id" | "region"> & Partial<Comment>;

/** What goes on the clipboard with these regions (areas with what is in them) for `bringComments`. */
export function carriedComments(doc: Doc, regions: readonly Region[], cut: boolean): CarriedComment[] {
  const ids = new Set<string>();
  const walk = (r: Region) => {
    ids.add(r.id);
    if (Array.isArray(r.regions)) r.regions.forEach(walk);
  };
  regions.forEach(walk);
  return commentsOf(doc)
    .filter((c) => ids.has(c.region))
    .map((c) => (cut ? { ...c } : { id: c.id, region: c.region }));
}

export interface Conversation {
  region: string;
  comments: Comment[];
  /** Something in it is still to be dealt with. */
  open: boolean;
}

/** The conversations of `doc`, in the order each began. */
export function conversationsOf(doc: Doc): Conversation[] {
  const by = new Map<string, Conversation>();
  for (const c of commentsOf(doc)) {
    const talk = by.get(c.region) ?? { region: c.region, comments: [], open: false };
    talk.comments.push(c);
    talk.open ||= !c.resolved;
    by.set(c.region, talk);
  }
  return [...by.values()];
}

/** Those of the open document in reading order, the ones of deleted regions last. */
export const conversations = createRoot(() =>
  createMemo(() => {
    const all = conversationsOf(state.doc);
    if (!all.length) return all;
    const at = new Map(layout().list.map((p, i) => [p.region.id, i]));
    return all.sort((a, b) => (at.get(a.region) ?? Infinity) - (at.get(b.region) ?? Infinity) || 0);
  }),
);

const byRegion = createRoot(() => createMemo(() => new Map(conversations().map((c) => [c.region, c]))));

export const conversationOn = (region: string) => byRegion().get(region);

/** Conversations still open, on regions that are there: what the toolbar counts. */
export const openConversations = () => conversations().filter((c) => c.open && layout().byId.has(c.region));

/** Runs `fn` on the comments as they will be saved; entries this version can't read are kept. */
const change = (fn: (all: Comment[]) => Comment[]) =>
  changeReview((r) => {
    const next = fn(Array.isArray(r.comments) ? [...r.comments] : []);
    if (next.length) r.comments = next;
    else delete r.comments;
  });

export const addComment = (region: string, by: string, text: string) =>
  change((all) => [...all, { id: newId(), region, by, date: today(), text }]);

/** Takes out this one: a file may hold two with the same id. */
export const removeComment = (one: Comment) =>
  change((all) => {
    const same = (c: Comment) => c?.id === one.id && c.region === one.region && c.text === one.text;
    const at = all.findIndex(same);
    return all.filter((_, i) => i !== at);
  });

export const removeConversation = (region: string) => change((all) => all.filter((c) => c?.region !== region));

/**
 * What was said about regions being pasted goes to the region each came back as (`renamed`, old id
 * to new): the comments still in `d` whose region is gone, and those of regions cut from another
 * document. Any other comment stays where it is, even on a region that had the same id.
 */
export function bringComments(d: Doc, carried: readonly CarriedComment[], renamed: ReadonlyMap<string, string>) {
  const here = new Map(commentsOf(d).map((c) => [c.id, c]));
  const arrived: Comment[] = [];
  for (const c of carried) {
    const to = renamed.get(c.region);
    const own = here.get(c.id);
    if (!to) continue;
    if (own) {
      if (own.region === c.region && !findDraft(d, c.region)) own.region = to;
    } else if (typeof c.text === "string" && c.text)
      arrived.push({ ...c, by: writer(c as Comment), text: c.text, region: to });
  }
  if (!arrived.length) return;
  const review = reviewOf(d);
  const all = Array.isArray(review.comments) ? review.comments : [];
  d.meta = { ...d.meta, review: { ...review, comments: [...all, ...arrived] } };
}

export const resolveConversation = (region: string, resolved: boolean) =>
  change((all) =>
    all.map((c) => {
      if (c?.region !== region) return c;
      const { resolved: _, ...rest } = c;
      return resolved ? { ...rest, resolved: true } : rest;
    }),
  );
