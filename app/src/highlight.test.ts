import { describe, expect, it } from "vitest";
import { HIGHLIGHTS, highlightColor } from "./highlight";

describe("a region's highlight", () => {
  it("draws the colours offered as they are", () => {
    for (const [c] of HIGHLIGHTS) expect(highlightColor(c)).toBe(c);
  });

  // the same colours as `highlights_are_drawn_light_enough_to_read_on` in crates/quire-service/src/docx/tests.rs
  it("reads short and transparent colours, on white paper", () => {
    expect(highlightColor("#FF0")).toBe("#ffff00");
    expect(highlightColor("#ffff0080")).toBe("#ffff7f");
  });

  it("lightens a colour too dark to read on", () => {
    expect(highlightColor("#000080")).toBe("#e6e6f2");
    expect(highlightColor("#000000")).toBe("#e6e6e6");
  });

  it("draws nothing for what isn't a colour", () => {
    for (const c of [undefined, null, 3, "yellow", "#12", "url(x)", "#ggg"]) expect(highlightColor(c)).toBeUndefined();
  });
});
