import { describe, expect, it } from "vitest";
import { unsolved, withUnknown } from "./solveFind";

describe("solving for one more name", () => {
  it.each([
    ["[x; y] := find(x, y)", "[x; y; z] := find(x, y, z)"],
    ["x := find(x)", "[x; z] := find(x, z)"],
    ["find(x, y)", "find(x, y, z)"],
    ["[b; h] := minimize(b*h, b, h)", "[b; h; z] := minimize(b*h, b, h, z)"],
    ["[b; h] := maximise(max(b, h), b, h)", "[b; h; z] := maximise(max(b, h), b, h, z)"],
    ["[x; y] := minerr(x, y)", "[x; y; z] := minerr(x, y, z)"],
  ])("%s", (find, as) => expect(withUnknown(find, "z")).toBe(as));
  it("leaves what it can't read", () => {
    for (const s of [
      "",
      "x := 2",
      "[x; y] := find(x)",
      "s := find(x, y)",
      "[x, y] := find(x, y)",
      "[x; z] := find(x, z)",
    ])
      expect(withUnknown(s, "z"), s).toBeNull();
  });
  it("finds the guesses left out", () => {
    expect(unsolved(["x := 1", "y := 1", "z := 1", "z := 2", "w :=", ""], "[x; y] := find(x, y)")).toEqual(["z"]);
    expect(unsolved(["x := 1"], "x + 1")).toEqual([]);
  });
});
