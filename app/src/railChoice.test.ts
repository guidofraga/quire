import { describe, expect, it } from "vitest";
import { PANELS } from "./notebook";
import { moved, railChoice } from "./railChoice";

const all = [...PANELS];

describe("what was saved of the strip of icons", () => {
  it("is every panel in order when nothing was, or not in a way it can read", () => {
    for (const saved of [null, undefined, 3, "x", [], {}, { order: 4, hidden: "notebook" }])
      expect(railChoice(saved, all)).toEqual({ order: all, hidden: [] });
  });
  it("drops what it doesn't know and what comes twice, and puts new panels at the end", () => {
    expect(railChoice({ order: ["variables", "gone", "variables", "checks"], hidden: ["gone"] }, all)).toEqual({
      order: ["variables", "checks", "notebook", "headings", "figures"],
      hidden: [],
    });
  });
  it("never hides them all", () => {
    expect(railChoice({ hidden: all }, all).hidden).toEqual([]);
  });
});

describe("moving an icon", () => {
  it("goes by those that show, and the ones put away keep their places", () => {
    const choice = { order: all, hidden: ["headings" as const] };
    expect(moved(choice, "variables", 1)).toEqual(["notebook", "headings", "variables", "figures", "checks"]);
    expect(moved(choice, "notebook", 99)).toEqual(["figures", "headings", "checks", "variables", "notebook"]);
  });
  it("keeps every panel once, wherever it lands", () => {
    for (const id of all)
      for (let to = -1; to < 7; to++)
        expect([...moved({ order: all, hidden: [] }, id, to)].sort()).toEqual([...all].sort());
  });
});
