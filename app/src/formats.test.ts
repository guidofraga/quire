import { describe, expect, it } from "vitest";
import {
  edges,
  type Formats,
  lookOf,
  pasteFormats,
  shiftFormats,
  sortFormats,
  withBorders,
  withStyle,
} from "./formats";

const b2 = { r0: 1, r1: 1, c0: 1, c1: 1 };
const block = { r0: 0, r1: 1, c0: 0, c1: 1 };

describe("the formats of a table's cells", () => {
  it("share the line between two cells, the heavier first", () => {
    // the same case is in crates/quire-service/src/cells.rs
    const f: Formats = { A1: { right: "thin", bottom: "none" }, B1: { left: "thick" }, A2: { top: "thin" } };
    expect(edges(f, 0, 0)).toEqual({ right: "thick", bottom: "thin" });
    expect(edges(f, 0, 1)).toEqual({ left: "thick" });
    expect(edges(f, 1, 0)).toEqual({ top: "thin" });
    expect(edges(f, 1, 1)).toEqual({});
    expect(edges({ A1: { top: "dotted" as never } }, 0, 0)).toEqual({});
  });

  it("the last line chosen wins over what the cell beside said", () => {
    const thick = withBorders({}, { r0: 0, r1: 0, c0: 1, c1: 1 }, "bottom", "thick")!;
    expect(thick).toEqual({ B1: { bottom: "thick" } });
    const none = withBorders(thick, b2, "top", "none")!;
    expect(none).toEqual({ B2: { top: "none" } });
    expect(edges(none, 0, 1)).toEqual({ bottom: "none" });
    expect(withBorders(none, b2, "table", "thin")).toBeUndefined();
  });

  it("draws round a selection, inside it, or all of it", () => {
    expect(withBorders({}, block, "outside", "thick")).toEqual({
      A1: { top: "thick", left: "thick" },
      B1: { top: "thick", right: "thick" },
      A2: { bottom: "thick", left: "thick" },
      B2: { right: "thick", bottom: "thick" },
    });
    expect(withBorders({}, block, "inside", "thin")!.A1).toEqual({ right: "thin", bottom: "thin" });
    expect(withBorders({}, block, "insideRows", "thin")).toEqual({
      A1: { bottom: "thin" },
      B1: { bottom: "thin" },
      A2: { top: "thin" },
      B2: { top: "thin" },
    });
    expect(withBorders({}, { ...block, r1: 0 }, "insideColumns", "thin")).toEqual({
      A1: { right: "thin" },
      B1: { left: "thin" },
    });
    expect(Object.keys(withBorders({}, block, "all", "thin")!.B2)).toHaveLength(4);
  });

  it("bold leaves the lines alone, and what a newer version wrote", () => {
    const f = { B2: { top: "thin", fill: "red" }, "?": { x: 1 } } as unknown as Formats;
    const on = withStyle(f, b2, "bold", true)!;
    expect(on).toEqual({ B2: { top: "thin", fill: "red", bold: true }, "?": { x: 1 } });
    expect(withStyle(on, b2, "bold", false)).toEqual(f);
  });

  it("follow their cells as rows and columns come and go", () => {
    const f: Formats = { A1: { bold: true }, A2: { bold: true, bottom: "thick" }, B3: { italic: true } };
    expect(shiftFormats(f, "row", 1, 1, [3, 2])).toEqual({
      A1: { bold: true },
      // between two bold cells, bold
      A2: { bold: true },
      A3: { bold: true, bottom: "thick" },
      B4: { italic: true },
    });
    expect(shiftFormats(f, "row", 0, -2, [3, 2])).toEqual({ B1: { italic: true } });
    expect(shiftFormats(f, "col", 0, 1, [3, 2])).toEqual({
      B1: { bold: true },
      B2: { bold: true, bottom: "thick" },
      C3: { italic: true },
    });
    expect(shiftFormats({ AA1: { bold: true } }, "col", 0, -1, [1, 27])).toEqual({ Z1: { bold: true } });
  });

  it("sorting takes the bold with the row and leaves the lines", () => {
    const f: Formats = { A1: { bold: true, top: "thick" }, A2: { italic: true } };
    const to = new Map([
      [0, 1],
      [1, 0],
    ]);
    expect(sortFormats(f, to)).toEqual({ A1: { top: "thick", italic: true }, A2: { bold: true } });
  });

  it("pasting replaces what was there", () => {
    expect(pasteFormats({ B2: { bold: true } }, [1, 1], [1, 2], (_, j) => (j ? { italic: true } : undefined))).toEqual({
      C2: { italic: true },
    });
  });
});

describe("what a cell says it looks like", () => {
  it("is read only where it makes sense, as Word reads it", () => {
    const odd = { A1: { bold: "true", size: 1e9, valign: 'top"><b', align: 3 }, B1: { italic: true, size: 14 } };
    expect(lookOf(odd as unknown as Formats, 0, 0)).toEqual({ bold: false, italic: false });
    expect(lookOf(odd as unknown as Formats, 0, 1)).toEqual({ bold: false, italic: true, size: 14 });
    expect(lookOf(undefined, 0, 0)).toEqual({});
  });
});
