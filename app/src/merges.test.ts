import { describe, expect, it } from "vitest";
import { expand, mergeAt, mergesOf, shiftMerges, writeMerges } from "./merges";

const table = (merged: unknown, fill: Record<string, string> = {}) => ({
  rows: ["1", "2", "3", "4"].map((r) => ["A", "B", "C"].map((c) => fill[c + r] ?? "")),
  merged: merged as string[],
});
const names = (merged: unknown, fill?: Record<string, string>) => writeMerges(mergesOf(table(merged, fill)));

describe("merged cells", () => {
  it("are drawn only over empty cells, inside the table and apart", () => {
    // the same cases are in crates/quire-service/src/cells.rs
    expect(names(["A1:C1", "A2:A3"], { A1: "Title", A2: "5 kN" })).toEqual(["A1:C1", "A2:A3"]);
    expect(names(["A1:C1"], { B1: "5 kN" })).toBeUndefined();
    expect(names(["A1:B2", "B2:C3"])).toEqual(["A1:B2"]);
    expect(names(["C3:F9", "D1:E1", "B2:B2", "C1:A1", "x", 3])).toEqual(["C3:C4"]);
    expect(names("A1:C1")).toBeUndefined();
  });

  it("said over and over, or over numbers, are read all the same", () => {
    const rows = Array.from({ length: 100 }, () => Array<string>(100).fill(""));
    expect(mergesOf({ rows, merged: Array<string>(100_000).fill("A1:J100") })).toHaveLength(1);
    expect(mergesOf({ rows: [["Title", 5]] as unknown as string[][], merged: ["A1:B1"] })).toEqual([]);
  });

  it("a selection takes in the whole of each merge it touches", () => {
    const merges = mergesOf(table(["A1:B1", "B2:C2"]));
    expect(expand({ r0: 0, r1: 0, c0: 0, c1: 0 }, merges)).toEqual({ r0: 0, r1: 0, c0: 0, c1: 1 });
    // one brings in the other
    expect(expand({ r0: 0, r1: 1, c0: 1, c1: 1 }, merges)).toEqual({ r0: 0, r1: 1, c0: 0, c1: 2 });
    expect(mergeAt(merges, 1, 2)).toEqual(merges[1]);
    expect(mergeAt(merges, 3, 0)).toBeUndefined();
  });

  it("follow rows and columns", () => {
    const merges = mergesOf(table(["A1:C1", "A2:A4"]));
    const shifted = (axis: "row" | "col", at: number, delta: number) =>
      writeMerges(shiftMerges(merges, axis, at, delta));
    expect(shifted("row", 0, 1)).toEqual(["A2:C2", "A3:A5"]);
    // inside one, it grows; at its end, it doesn't
    expect(shifted("row", 2, 1)).toEqual(["A1:C1", "A2:A5"]);
    expect(shifted("row", 4, 1)).toEqual(["A1:C1", "A2:A4"]);
    expect(shifted("col", 1, 1)).toEqual(["A1:D1", "A2:A4"]);
    expect(shifted("row", 0, -1)).toEqual(["A1:A3"]);
    expect(shifted("row", 1, -1)).toEqual(["A1:C1", "A2:A3"]);
    expect(shifted("row", 2, -2)).toEqual(["A1:C1"]);
    expect(shifted("col", 0, -1)).toEqual(["A1:B1"]);
    expect(shifted("col", 1, -2)).toEqual(["A2:A4"]);
  });
});
