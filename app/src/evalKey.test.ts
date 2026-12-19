import { describe, expect, it } from "vitest";
import { evaluationKey } from "./evalKey";
import type { Doc } from "./types";

const doc = (a: [number, number], b: [number, number], expr = "x*3"): Doc =>
  ({
    format: "quire/1",
    meta: { lang: "en" },
    styles: { body: { size: 10 } },
    page: { size: "A4" },
    regions: [
      { id: "a", kind: "math", at: a, expr: "x:=2" },
      { id: "b", kind: "math", at: b, expr, show: "value", style: { size: 12 } },
    ],
  }) as unknown as Doc;

describe("evaluationKey", () => {
  it("ignores moving, resizing, fonts and page settings", () => {
    const before = doc([0, 0], [0, 40]);
    const after = doc([30, 5], [0, 90]) as unknown as Record<string, any>;
    after.styles = { body: { size: 14 } };
    after.page = { size: "Letter" };
    after.regions[1].style = { size: 20 };
    after.regions[1].size = [100, 50];
    expect(evaluationKey(after as Doc)).toBe(evaluationKey(before));
  });

  it("notices what a region says and the order they are evaluated in", () => {
    const before = evaluationKey(doc([0, 0], [0, 40]));
    expect(evaluationKey(doc([0, 0], [0, 40], "x*4"))).not.toBe(before);
    expect(evaluationKey(doc([0, 80], [0, 40]))).not.toBe(before);
  });
});
