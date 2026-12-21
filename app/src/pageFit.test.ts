import { describe, expect, it } from "vitest";
import { refit } from "./pageFit";

describe("a page when the room beside it changes", () => {
  it("is made to fit, and goes back to its zoom when the room returns", () => {
    const open = refit(1, 1.5, 0.85, null);
    expect(open).toEqual({ zoom: 0.85, auto: { from: 1, to: 0.85 } });
    // two panels, one closed: as far as it fits
    expect(refit(0.85, 0.85, 0.95, open.auto).zoom).toBe(0.95);
    expect(refit(0.85, 0.85, 1.5, open.auto)).toEqual({ zoom: 1, auto: null });
  });
  it("is left alone while it still fits", () => {
    expect(refit(1, 1.5, 1.1, null)).toEqual({ zoom: 1, auto: null });
  });
  it("is left alone when zoomed in past the width on purpose", () => {
    expect(refit(2, 1.5, 0.85, null)).toEqual({ zoom: 2, auto: null });
  });
  it("keeps the zoom chosen after it was made to fit", () => {
    expect(refit(0.5, 0.85, 1.5, { from: 1, to: 0.85 })).toEqual({ zoom: 0.5, auto: null });
  });
});
