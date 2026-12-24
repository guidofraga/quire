import { describe, expect, it } from "vitest";
import { COVERS, coverRegions, type CoverSetting } from "./covers";

const A4: CoverSetting = {
  width: 640,
  height: 930,
  has: { title: true, author: true, company: true },
  date: "2026-12-24",
};
const text = (c: ReturnType<typeof coverRegions>) => JSON.stringify(c.regions);

describe("a cover page", () => {
  it("keeps the document's title, author and company as fields, and words where it has none", () => {
    for (const kind of COVERS) {
      expect(text(coverRegions(kind, A4))).toContain("{title}");
      expect(text(coverRegions(kind, A4))).toContain("{author}");
      const blank = text(coverRegions(kind, { ...A4, has: { title: false, author: false, company: false } }));
      expect(blank).toContain("Document title");
      expect(blank).not.toMatch(/\{(title|author|company)\}/);
    }
  });

  it("is written in the document's language", () => {
    expect(text(coverRegions("report", { ...A4, lang: "pt-BR" }))).toContain("Memória de cálculo");
    expect(text(coverRegions("academic", { ...A4, lang: "es" }))).toContain("Asignatura");
    expect(text(coverRegions("report", { ...A4, lang: "fr" }))).toContain("Calculation report");
  });

  it("fits on the page, on small paper too", () => {
    for (const [width, height] of [
      [640, 930],
      [380, 560],
      [930, 640],
    ])
      for (const kind of COVERS) {
        const { regions, end } = coverRegions(kind, { ...A4, width, height });
        expect(end).toBeLessThan(height);
        const ys = regions.map((r) => (r.at as number[])[1]);
        expect(ys).toEqual([...ys].sort((a, b) => a - b));
        expect(ys.at(-1)).toBeLessThan(end);
      }
  });
});
