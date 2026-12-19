import { describe, expect, it } from "vitest";
import { edgeJump, moveRefs } from "./TableEditor";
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
  });
});

describe("pastedLines (U4)", () => {
  it("keeps non-empty lines, trimmed", () => {
    expect(pastedLines("a := 1\n\n  b := 2  \r\n")).toEqual(["a := 1", "b := 2"]);
  });
});
