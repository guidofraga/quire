// Comments on regions: what a checker, a teacher or a colleague says about a line, kept in
// `meta.review.comments` (docs/02-file-format.md §3). The comments on one region are one
// conversation, resolved and reopened as a whole. They are part of the review and not of what
// the document says: they never print or export, and don't put a signature out of date.
import { createMemo, createRoot } from "solid-js";
import { changeReview, reviewOf, today } from "./review";
import { findDraft, layout, newId, state } from "./store";
import type { Comment, Doc } from "./types";

/** Who wrote a comment, as the file has it: nothing when that isn't a name. */
export const writer = (c: Comment): string => (typeof c.by === "string" ? c.by : "");

/** The document's comments, oldest first; anything in the file that isn't one is not shown. */
export function commentsOf(doc: Doc): Comment[] {
  const all = reviewOf(doc).comments;
  const text = (v: unknown) => typeof v === "string" && !!v;
  return Array.isArray(all) ? all.filter((c) => c && text(c.id) && text(c.region) && text(c.text)) : [];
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

export const removeComment = (id: string) => change((all) => all.filter((c) => c?.id !== id));

export const removeConversation = (region: string) => change((all) => all.filter((c) => c?.region !== region));

/** Comments on regions no longer in `d` go to the region each came back as (`renamed`, old id to new). */
export function moveComments(d: Doc, renamed: ReadonlyMap<string, string>) {
  for (const c of commentsOf(d)) {
    const to = renamed.get(c.region);
    if (to && !findDraft(d, c.region)) c.region = to;
  }
}

export const resolveConversation = (region: string, resolved: boolean) =>
  change((all) =>
    all.map((c) => {
      if (c?.region !== region) return c;
      const { resolved: _, ...rest } = c;
      return resolved ? { ...rest, resolved: true } : rest;
    }),
  );
