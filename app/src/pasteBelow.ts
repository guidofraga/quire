// Lines pasted into a line of math: the first stays in it, the rest become new lines below.
// actions.ts does the placing (it registers the handler); this module is light enough for the
// math editors to import without a cycle.

/** What a paste into a single math line keeps: its non-empty lines. */
export function pastedLines(raw: string): string[] {
  return raw
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
}

type Below = (id: string, rest: string, done: () => void) => void;
let handler: Below = (_id, _rest, done) => done();
export function setPasteBelowHandler(fn: Below) {
  handler = fn;
}

/** The lines after the first, as new math lines below `id`; `done` ends the paste's undo step. */
export function pasteLinesBelow(id: string, rest: string, done: () => void) {
  handler(id, rest, done);
}
