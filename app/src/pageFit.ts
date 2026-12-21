// Page view: a page seen whole stays whole when a panel opens beside it.

/** A zoom set here rather than by the person: the one they had, and the one that fits. */
export interface Fitted {
  from: number;
  to: number;
}

const EPS = 0.001;

/**
 * The zoom after the room for the page changed. `was` and `now` are the zooms at which the page
 * fills the width, before and after. A page that fitted and no longer does is made to fit; one the
 * person zoomed in past the width is left alone; and a page made smaller here goes back towards
 * its own zoom as the room returns, unless the person has zoomed since.
 */
export function refit(
  zoom: number,
  was: number,
  now: number,
  auto: Fitted | null,
): { zoom: number; auto: Fitted | null } {
  const from = auto && Math.abs(zoom - auto.to) < EPS ? auto.from : zoom;
  if (from === zoom && zoom > was + EPS) return { zoom, auto: null };
  const to = Math.min(from, now);
  return to < from - EPS ? { zoom: to, auto: { from, to } } : { zoom: from, auto: null };
}
