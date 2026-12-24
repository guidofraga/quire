import { beforeEach, describe, expect, it } from "vitest";
import { changed, definedName, forgetChanges, noteReport } from "./changes";
import type { Region, RegionView } from "./types";

const math = (id: string, expr: string): Region => ({ id, kind: "math", expr, at: [0, 0] }) as Region;
const view = (id: string, resultText: string | null, check?: boolean): RegionView =>
  ({ id, input: null, result: null, resultText, check, error: null, syntaxError: false }) as RegionView;
const tick = () => new Promise((r) => queueMicrotask(() => r(null)));

describe("which results an edit changed (#238)", () => {
  beforeEach(forgetChanges);

  it("measures from the first report, so opening a document says nothing", () => {
    expect(noteReport([view("M", "54 kN*m")], [math("L", "L := 6 m"), math("M", "M := q*L^2/8")])).toBeNull();
  });

  it("names the definition and counts the results that moved", async () => {
    const regions = [
      math("L", "L := 6 m"),
      math("M", "M := L*9 kN"),
      math("V", "V := 3 kN"),
      math("c", "M <= 60 kN*m"),
    ];
    noteReport([view("M", "54 kN*m"), view("V", "3 kN"), view("c", null, true)], regions);
    regions[0] = math("L", "L := 8 m");
    const said = noteReport([view("M", "72 kN*m"), view("V", "3 kN"), view("c", null, false)], regions);
    expect(said).toBe("L changed, 2 results updated, 1 check now fails");
    await tick();
    expect([...changed().results]).toEqual(["M", "c"]);
    expect([...changed().causes]).toEqual(["L"]);
    expect([...changed().nowFail]).toEqual(["c"]);
  });

  it("gives only the count when several definitions changed, and says how many are off screen", () => {
    const regions = [math("a", "a := 1"), math("b", "b := 2"), math("s", "s := a + b")];
    noteReport([view("s", "3")], regions);
    const now = [math("a", "a := 2"), math("b", "b := 3"), regions[2]];
    expect(noteReport([view("s", "5")], now, () => false)).toBe("1 result updated, 1 off screen");
  });

  it("looks for math in a text or a cell where its region is", () => {
    const table = (cell: string) => ({ id: "t", kind: "table", rows: [[cell]] }) as unknown as Region;
    const regions = [table("a"), math("s", "s := a")];
    noteReport([view("t:m0", "1"), view("x:m0", "1"), view("s", "1")], regions);
    // the table was edited: its own math is the change, not a result of it
    const said = noteReport(
      [view("t:m0", "2"), view("x:m0", "2"), view("s", "2")],
      [table("b"), regions[1]],
      (id) => id === "x" || id === "s",
    );
    expect(said).toBe("2 results updated");
  });

  it("says nothing when no result moved, or when an error replaced it", () => {
    const regions = [math("a", "a := 1"), math("s", "s := a")];
    noteReport([view("s", "1")], regions);
    expect(noteReport([view("s", "1")], regions)).toBeNull();
    expect(noteReport([{ ...view("s", null), error: "oops" }], [math("a", "a := x"), regions[1]])).toBeNull();
  });

  it("reads the name a definition defines", () => {
    expect(definedName("M.Ed := q*L^2/8")).toBe("M.Ed");
    expect(definedName("g ≡ 9.81 m/s^2")).toBe("g");
    expect(definedName("M <= 60 kN*m")).toBeNull();
  });
});
