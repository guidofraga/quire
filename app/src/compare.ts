// What differs between two states of a document (an older version and now, two revisions): the
// lines added, removed or changed, and the results that moved though their line didn't. Where a
// region sits on the page is not a difference worth reading; those are only counted.
import { definedName } from "./changes";
import { prettyValue } from "./math";
import type { Doc, Region, RegionView, Report } from "./types";

/** One state of a document: as it was worked out, and the results it showed then when they are known. */
export interface Side {
  doc: Doc;
  report: Report;
  /** Results by region id, in linear syntax; what the document said at the time, whatever it says now. */
  results?: Record<string, string>;
}

/** A region in one of the two states. */
export interface Was {
  region: Region;
  view?: RegionView;
  html?: string;
  /** What it showed: a value, or null when it showed none. */
  result: string | null;
  check?: boolean;
}

export interface Difference {
  id: string;
  kind: "added" | "removed" | "edited" | "result";
  /** `L`, for a line that defines it. */
  name: string | null;
  before?: Was;
  after?: Was;
}

export interface Comparison {
  changes: Difference[];
  /** Regions that only moved or changed size. */
  moved: number;
  /** The document's settings, units, styles or page setup differ. */
  settings: boolean;
}

/** What only says where or how large a region is, or whether an area is open. */
const PLACE = new Set(["at", "size", "width", "height", "collapsed", "regions", "id"]);

/** A value as text to compare: the keys in order, so writing them differently is no difference. */
const text = (v: unknown): string =>
  JSON.stringify(v, (_, x: unknown) =>
    x && typeof x === "object" && !Array.isArray(x)
      ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1)))
      : x,
  ) ?? "";

const pick = (r: Region, place: boolean) =>
  text(
    Object.fromEntries(
      Object.entries(r).filter(([k]) => k !== "collapsed" && PLACE.has(k) === place && k !== "regions"),
    ),
  );

/** Every region with its place on the page, areas opened up. */
function regionsOf(regions: Region[], dx = 0, dy = 0): { region: Region; x: number; y: number }[] {
  return regions.flatMap((region) => {
    const [x, y] = [region.at[0] + dx, region.at[1] + dy];
    const inside = (region as { regions?: Region[] }).regions ?? [];
    return [{ region, x, y }, ...regionsOf(inside, x, y)];
  });
}

function stateOf(side: Side) {
  const views = new Map(side.report.regions.map((v) => [v.id, v]));
  return new Map(
    regionsOf(side.doc.regions).map(({ region, x, y }) => {
      const view = views.get(region.id);
      const shown = side.results?.[region.id] ?? view?.resultText ?? null;
      const was: Was = {
        region,
        view,
        html: side.report.html[region.id],
        result: view?.check === undefined && shown !== null ? prettyValue(shown) : null,
        check: view?.check,
      };
      return [region.id, { was, x, y }] as const;
    }),
  );
}

/** What a table's cells worked out to. */
const cells = (w: Was) => text(w.view?.cells?.map((row) => row.map((c) => c.text)));

const page = (doc: Doc) => {
  const { view: _, ...rest } = (doc.page ?? {}) as Record<string, unknown>;
  const d = doc as unknown as Record<string, unknown>;
  return text([d.settings ?? {}, d.units ?? {}, d.styles ?? {}, rest]);
};

export function compare(before: Side, after: Side): Comparison {
  const [a, b] = [stateOf(before), stateOf(after)];
  const found: (Difference & { x: number; y: number })[] = [];
  let moved = 0;
  const add = (kind: Difference["kind"], x: number, y: number, was?: Was, now?: Was) => {
    const region = (now ?? was)!.region;
    const name = region.kind === "math" ? definedName(region.expr) : (region.name ?? null);
    found.push({ id: region.id, kind, name, before: was, after: now, x, y });
  };
  for (const [id, { was, x, y }] of a) if (!b.has(id)) add("removed", x, y, was);
  for (const [id, { was: now, x, y }] of b) {
    const was = a.get(id)?.was;
    if (!was) add("added", x, y, undefined, now);
    else if (pick(was.region, false) !== pick(now.region, false)) add("edited", x, y, was, now);
    else if (was.result !== now.result || was.check !== now.check || cells(was) !== cells(now))
      add("result", x, y, was, now);
    else if (pick(was.region, true) !== pick(now.region, true)) moved++;
  }
  // as the page is read: down, then across
  found.sort((p, q) => p.y - q.y || p.x - q.x);
  return {
    changes: found.map(({ x: _x, y: _y, ...d }) => d),
    moved,
    settings: page(before.doc) !== page(after.doc),
  };
}
