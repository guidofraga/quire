import { describe, expect, it } from "vitest";
import { compare, type Side } from "./compare";
import type { Region, RegionView } from "./types";

const math = (id: string, y: number, expr: string, more: Partial<Region> = {}): Region => ({
  id,
  kind: "math",
  at: [0, y],
  expr,
  ...more,
});

function side(regions: Region[], results: Record<string, string> = {}, more: Partial<Side> = {}): Side {
  const views = Object.entries(results).map(
    ([id, r]) => ({ id, ...(r === "ok" || r === "no" ? { check: r === "ok" } : { resultText: r }) }) as RegionView,
  );
  const report = {
    regions: views,
    html: {},
    elapsedMs: 0,
    errorCount: 0,
    documentErrors: [],
    warnings: [],
    glossary: {},
  };
  return { doc: { format: "quire/1", regions }, report, ...more } as Side;
}

const said = (a: Side, b: Side) => compare(a, b).changes.map((d) => `${d.kind} ${d.id}`);

describe("comparing two states of a document", () => {
  it("lists lines added, removed and edited, in reading order, and results that moved", () => {
    const a = side([math("L", 0, "L := 6 m"), math("x", 40, "x := 1"), math("M", 80, "M := L^2")], { M: "36 'm^2" });
    const b = side([math("n", 90, "n := 2"), math("L", 0, "L := 7 m"), math("M", 80, "M := L^2")], { M: "49 'm^2" });
    expect(said(a, b)).toEqual(["edited L", "removed x", "result M", "added n"]);
    const m = compare(a, b).changes[2];
    expect([m.name, m.before?.result, m.after?.result]).toEqual(
      ["M", "36 m^2", "49 m^2"].map((s) => expect.stringMatching(s.replace("^2", ".*"))),
    );
  });

  it("counts what only moved, whatever the order of its keys", () => {
    const a = side([math("a", 0, "1"), math("b", 40, "2", { note: "n", show: "value" })]);
    const b = side([math("a", 10, "1"), { show: "value", note: "n", ...math("b", 40, "2") }]);
    expect(compare(a, b)).toEqual({ changes: [], moved: 1, settings: false });
  });

  it("compares inside areas, open or not", () => {
    const area = (expr: string, collapsed: boolean): Region =>
      ({ id: "r", kind: "area", at: [0, 0], collapsed, regions: [math("a", 5, expr)] }) as unknown as Region;
    expect(said(side([area("1", true)]), side([area("2", false)]))).toEqual(["edited a"]);
  });

  it("goes by what the older version showed then, and says when a check changed its verdict", () => {
    const line = [math("a", 0, "f(1)")];
    expect(said(side(line, { a: "2" }, { results: { a: "3" } }), side(line, { a: "2" }))).toEqual(["result a"]);
    const c = compare(side(line, { a: "ok" }), side(line, { a: "no" })).changes[0];
    expect([c.before?.check, c.after?.check]).toEqual([true, false]);
  });

  it("notices the settings, not the view", () => {
    const a = side([]);
    const with_ = (more: object) => ({ ...a, doc: { ...a.doc, ...more } }) as Side;
    expect(compare(a, with_({ page: { view: "canvas" } })).settings).toBe(false);
    expect(compare(a, with_({ settings: { display: { decimals: 2 } } })).settings).toBe(true);
  });
});
