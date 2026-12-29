import { beforeEach, describe, expect, it } from "vitest";
import {
  below,
  hidePanel,
  panel,
  panelShown,
  placePanel,
  setSplitAt,
  showPanel,
  sidebarShown,
  splitAt,
} from "./notebook";

const shown = () => (sidebarShown() ? [panel(), below()].filter(Boolean) : []);

describe("the panels of the sidebar", () => {
  beforeEach(() => {
    const under = below();
    if (under) hidePanel(under);
    showPanel("headings");
  });
  it("are one until another is put above or below it", () => {
    expect(shown()).toEqual(["headings"]);
    placePanel("headings", "below");
    placePanel("headings", "above");
    expect(shown()).toEqual(["headings"]);
    placePanel("checks", "below");
    expect(shown()).toEqual(["headings", "checks"]);
    hidePanel("checks");
    placePanel("checks", "above");
    expect(shown()).toEqual(["checks", "headings"]);
  });
  it("are two at most, and never the same one twice", () => {
    const all = ["headings", "figures", "checks", "variables"] as const;
    for (const a of all)
      for (const b of all)
        for (const where of ["above", "below"] as const) {
          placePanel(a, where);
          placePanel(b, where);
          expect(panelShown(b)).toBe(true);
          expect(new Set(shown()).size).toBe(shown().length);
          showPanel(a);
          expect(panelShown(a)).toBe(true);
          expect(new Set(shown()).size).toBe(shown().length);
        }
  });
  it("change places, are replaced, and leave the other when closed", () => {
    placePanel("checks", "below");
    placePanel("headings", "below");
    expect(shown()).toEqual(["checks", "headings"]);
    showPanel("figures");
    expect(shown()).toEqual(["figures", "headings"]);
    placePanel("variables", "below");
    expect(shown()).toEqual(["figures", "variables"]);
    hidePanel("figures");
    expect(shown()).toEqual(["variables"]);
    hidePanel("variables");
    expect(shown()).toEqual([]);
  });
  it("share the height, neither left with nothing", () => {
    for (const [asked, got] of [
      [0.3, 0.3],
      [0, 0.15],
      [9, 0.85],
      [NaN, 0.5],
    ] as const) {
      setSplitAt(asked);
      expect(splitAt()).toBeCloseTo(got);
    }
  });
});
