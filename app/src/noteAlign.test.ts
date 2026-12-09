import { describe, expect, it } from "vitest";
import { noteRuns, runWidths, type RunItem } from "./noteAlign";

const item = (id: string, top: number, left = 100, member = true, page = 0): RunItem => ({
  id,
  page,
  left,
  top,
  member,
});

describe("noteRuns", () => {
  it("groups stacked members at the same left edge", () => {
    expect(noteRuns([item("c", 300), item("a", 100), item("b", 200)])).toEqual([["a", "b", "c"]]);
  });
  it("leaves a single formula alone", () => {
    expect(noteRuns([item("a", 100)])).toEqual([]);
  });
  it("tolerates a pixel or two of difference in x, not more", () => {
    expect(noteRuns([item("a", 100, 100), item("b", 200, 101.5)])).toEqual([["a", "b"]]);
    expect(noteRuns([item("a", 100, 100), item("b", 200, 140)])).toEqual([]);
  });
  it("ends a run at a region that is not a member", () => {
    const items = [item("a", 100), item("b", 200), item("x", 300, 100, false), item("c", 400), item("d", 500)];
    expect(noteRuns(items)).toEqual([
      ["a", "b"],
      ["c", "d"],
    ]);
  });
  it("keeps a formula in another column out of the run, without breaking it", () => {
    expect(noteRuns([item("a", 100), item("far", 150, 400), item("b", 200)])).toEqual([["a", "b"]]);
  });
  it("lines up two columns side by side, each on its own", () => {
    const l = (id: string, top: number) => ({ ...item(id, top, 100), right: 300 });
    const r = (id: string, top: number) => item(id, top, 400);
    expect(noteRuns([l("a", 100), r("x", 100), l("b", 200), r("y", 200)])).toEqual([
      ["a", "b"],
      ["x", "y"],
    ]);
  });
  it("ends a run at a region of unknown width that starts left of the column", () => {
    expect(noteRuns([item("a", 100, 100), item("text", 150, 50, false), item("b", 200, 100)])).toEqual([]);
  });
  it("does not run across pages", () => {
    expect(noteRuns([item("a", 100), item("b", 100, 100, true, 1)])).toEqual([]);
  });
});

describe("runWidths", () => {
  const line = (id: string, width: number, room?: number) => ({ id, left: 0, width, note: 150, room });
  it("gives every line the widest formula's width", () => {
    expect(runWidths([line("a", 100), line("b", 300)])).toEqual({ a: 300, b: 300 });
  });
  it("leaves a line alone whose note would reach the region beside it", () => {
    // b's note at 300 would end at 450, past c beside it at 330
    expect(runWidths([line("a", 100), line("b", 300), line("c", 60, 330)])).toEqual({ a: 300, b: 300 });
    // with room, it lines up
    expect(runWidths([line("a", 100), line("b", 300), line("c", 60, 500)])).toEqual({ a: 300, b: 300, c: 300 });
  });
  it("lines up nothing when one line is all that is left", () => {
    expect(runWidths([line("a", 300), line("b", 60, 330)])).toEqual({});
  });
});
