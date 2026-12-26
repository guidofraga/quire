import { describe, expect, it } from "vitest";
import { mendTables } from "./mendTables";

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
    mendTables(regions);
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
    mendTables([table, null, { kind: "table", source: "M" }]);
    expect(table).toEqual(before);
    expect(table.rows).toBe(rows);
    expect(() => mendTables("nothing")).not.toThrow();
  });
});
