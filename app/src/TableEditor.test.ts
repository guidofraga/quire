import { describe, expect, it } from "vitest";
import type { Region } from "./types";
import { edgeJump, moveRefs, readersOf, readsCells, shiftRefs, sortRefs } from "./TableEditor";
import { pastedLines } from "./pasteBelow";

describe("Ctrl+Arrow in a table (U8)", () => {
  const rows = [
    ["a", "b", "", "d"],
    ["", "", "", ""],
    ["x", "", "z", "w"],
  ];
  it("runs to the end of a run of filled cells, else to the next filled one, else the edge", () => {
    expect(edgeJump(rows, 0, 0, 0, 1)).toEqual([0, 1]);
    expect(edgeJump(rows, 0, 1, 0, 1)).toEqual([0, 3]);
    expect(edgeJump(rows, 2, 2, 0, 1)).toEqual([2, 3]);
    expect(edgeJump(rows, 2, 1, 0, 1)).toEqual([2, 2]);
    expect(edgeJump(rows, 0, 0, 1, 0)).toEqual([2, 0]);
    expect(edgeJump(rows, 1, 1, 1, 0)).toEqual([2, 1]);
    expect(edgeJump(rows, 1, 1, 0, -1)).toEqual([1, 0]);
    expect(edgeJump(rows, 2, 3, 0, 1)).toEqual([2, 3]);
  });
});

describe("references shifted on paste (U7)", () => {
  it("moves relative references and keeps absolute ones", () => {
    expect(moveRefs("B2*$C$1+C$3", 2, 1)).toBe("C4*$C$1+D$3");
    expect(moveRefs("SUM(A2:B$3)+A1", 1, 0)).toBe("SUM(A3:B$3)+A2");
    expect(moveRefs("A1+A2", -1, 0)).toBe("#REF!+A1");
  });

  it("leaves another table's cells alone, the whole of a range", () => {
    expect(moveRefs("SUM(loads!A2:A3)+A2", 1, 0)).toBe("SUM(loads!A2:A3)+A3");
    expect(shiftRefs("SUM(loads!A2:A3)+A2", "row", 0, 1)).toBe("SUM(loads!A2:A3)+A3");
  });

  it("leaves names, functions and quoted text alone", () => {
    const formula = 'LOG10(M.B2)+LOG10(5)&"A2:A3"';
    expect(moveRefs(formula, 1, 1)).toBe(formula);
  });
});

describe("references when rows and columns come and go", () => {
  it("a range closes on what is left of it", () => {
    expect(shiftRefs("SUM(A2:A5)", "row", 1, -1)).toBe("SUM(A2:A4)");
    expect(shiftRefs("SUM(A2:A5)", "row", 4, -1)).toBe("SUM(A2:A4)");
    expect(shiftRefs("SUM(A2:A5)", "row", 3, -4)).toBe("SUM(A2:A3)");
    expect(shiftRefs("SUM($A$2:A$5)", "row", 0, -3)).toBe("SUM($A$1:A$2)");
    expect(shiftRefs("SUM(A5:A2)", "row", 1, -1)).toBe("SUM(A4:A2)");
    expect(shiftRefs("SUM(B1:D1)", "col", 1, -1)).toBe("SUM(B1:C1)");
    expect(shiftRefs("SUM(A2:A5)", "row", 2, 1)).toBe("SUM(A2:A6)");
  });

  it("what is gone whole is an error", () => {
    expect(shiftRefs("SUM(A2:A3)+A3+A4", "row", 1, -2)).toBe("SUM(#REF!)+#REF!+A2");
  });

  it("follows another table's cells in the formulas that read it", () => {
    const f = "SUM(loads!A2:A3)+loads!$B$4+A3+other!A3";
    expect(shiftRefs(f, "row", 0, 1, "loads")).toBe("SUM(loads!A3:A4)+loads!$B$5+A3+other!A3");
    expect(shiftRefs("loads!A3+loads!A5", "row", 2, -1, "loads")).toBe("#REF!+loads!A4");
  });

  it("finds what reads a table: from it down to the next one of its name", () => {
    const at = (id: string, y: number, more: object) => ({ id, kind: "table", at: [0, y], ...more }) as Region;
    const t = at("t", 100, { name: "loads" });
    const list = [
      at("d", 300, {}),
      at("again", 400, { name: "loads" }),
      at("e", 500, {}),
      at("above", 0, {}),
      at("area", 150, { kind: "area", regions: [at("in", 20, {})] }),
      t,
    ];
    const ids = (regions: Region[]) => readersOf(regions, t).map((r) => r.id);
    expect(ids(list)).toEqual(["area", "in", "d", "again"]);
    expect(ids([...list, at("m", 200, { kind: "math", expr: "loads := [1; 2]" })])).toEqual(["area", "in", "m"]);
    expect(ids([t, at("m", 200, { kind: "math", expr: "loads2 := 1" }), at("x", 300, {})])).toEqual(["m", "x"]);
    expect(readersOf(list, at("t", 100, {}))).toEqual([]);
  });

  it("knows which cells a formula reads", () => {
    expect(readsCells('IF(B1="x", 1, 2)', [[0, 1]])).toBe(true);
    expect(readsCells("SUM($A$1:C3)", [[1, 1]])).toBe(true);
    expect(readsCells('A2&"B1"+loads!B1', [[0, 1]])).toBe(false);
    expect(readsCells("SUM(loads!A1:B4)", [[2, 1]], "loads")).toBe(true);
  });
});

describe("pastedLines (U4)", () => {
  it("keeps non-empty lines, trimmed", () => {
    expect(pastedLines("a := 1\n\n  b := 2  \r\n")).toEqual(["a := 1", "b := 2"]);
  });
});

describe("references when rows are sorted", () => {
  // rows 2 to 4 of a table of 5: the second goes last
  const to = new Map([
    [1, 3],
    [2, 1],
    [3, 2],
  ]);
  const sorted = (f: string, table?: string) => {
    const { formula, split } = sortRefs(f, to, table);
    return split ? `${formula} (split)` : formula;
  };

  it("a cell is followed, and a range keeps its rows", () => {
    expect(sorted("B2*$C$3+B1+B5")).toBe("B4*$C$2+B1+B5");
    // the whole of what was sorted is still the whole of it: its ends don't trade places
    expect(sorted("SUM(B2:B4)")).toBe("SUM(B2:B4)");
    expect(sorted("SUM(B1:B900)+SUM(B4:B2)")).toBe("SUM(B1:B900)+SUM(B4:B2)");
    expect(sorted("SUM(B3:$B$4)")).toBe("SUM(B2:$B$3)");
    expect(sorted("SUM(B2:C2)")).toBe("SUM(B4:C4)");
  });

  it("a range whose rows were parted stays, and is told", () => {
    expect(sorted("SUM(B2:B3)")).toBe("SUM(B2:B3) (split)");
    expect(sorted("SUM(B1:B2)")).toBe("SUM(B1:B2) (split)");
    expect(sorted("SUM(B4:B9)")).toBe("SUM(B4:B9) (split)");
  });

  it("in another table only that table's, and never in quoted text", () => {
    expect(sorted('loads!B2+B2&"B2 loads!B2"', "loads")).toBe('loads!B4+B2&"B2 loads!B2"');
    expect(sorted('loads!B2+B2&"B2"')).toBe('loads!B2+B4&"B2"');
  });
});
