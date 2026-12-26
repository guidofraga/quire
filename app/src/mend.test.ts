import { describe, expect, it } from "vitest";
import { mend } from "./mend";

describe("a table written by hand or by another program", () => {
  it("has cells of text, and formats, columns and a name of the right kind", () => {
    const table = {
      kind: "table",
      rows: [["Title", 5, null, true], "no row"],
      formats: { A1: null, B1: { bold: true, later: { x: 1 } }, C1: "bold" },
      columns: [null, { width: 40 }],
      name: 7,
    };
    const regions = [{ kind: "area", regions: [table] }];
    mend(regions);
    expect(table).toEqual({
      kind: "table",
      rows: [["Title", "5", "", "true"], []],
      formats: { B1: { bold: true, later: { x: 1 } } },
      columns: [{}, { width: 40 }],
    });
  });

  it("is left as it is when nothing is wrong, whatever else it says", () => {
    const table = {
      kind: "table",
      rows: [["a"], ["b", "c"]],
      formats: { A1: { size: "large" } },
      name: "T",
      more: [1],
    };
    const rows = table.rows;
    const before = structuredClone(table);
    mend([table, null, { kind: "table", source: "M" }]);
    expect(table).toEqual(before);
    expect(table.rows).toBe(rows);
    expect(() => mend("nothing")).not.toThrow();
  });
});

describe("a region with a place or a size nobody gives", () => {
  it("stays where it can be shown, without asking for a million pages", () => {
    const regions = [
      { kind: "area", at: [0, 1e12], height: 1e9, regions: 3 },
      { kind: "plot2d", at: [36, 36], size: [320, 1e9], series: [null, { y: "x", parametric: "x" }] },
      { kind: "image", at: [36, 36], size: ["x", 7], width: "wide" },
    ];
    mend(regions);
    expect(regions).toEqual([
      { kind: "area", at: [0, 1e6], height: 1e6 },
      { kind: "plot2d", at: [36, 36], size: [320, 20000], series: [{ y: "x" }] },
      { kind: "image", at: [36, 36] },
    ]);
  });
});
