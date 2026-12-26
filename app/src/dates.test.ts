import { describe, expect, it } from "vitest";
import { readDate, typedDate, writeDate } from "./dates";

describe("dates typed in cells", () => {
  it("reads a day in the order of the language", () => {
    expect(readDate("26/12/2026", undefined, "pt-BR")).toEqual({ iso: "2026-12-26", pattern: "dd/mm/yyyy" });
    expect(readDate("03/04/2026", undefined, "pt-BR")?.iso).toBe("2026-04-03");
    expect(readDate("03/04/2026", undefined, "en")).toEqual({ iso: "2026-03-04", pattern: "mm/dd/yyyy" });
    expect(readDate("3/4/2026", undefined, "es")?.iso).toBe("2026-04-03");
    expect(readDate("25.12.2026", undefined, "de")).toEqual({ iso: "2026-12-25", pattern: "dd.mm.yyyy" });
  });
  it("goes by the cell's own pattern first, and takes the only way there is", () => {
    expect(readDate("03/04/2026", "mm/dd/yyyy", "pt-BR")?.iso).toBe("2026-03-04");
    expect(readDate("03/04/2026", "yyyy-mm-dd", "pt-BR")?.iso).toBe("2026-04-03");
    expect(readDate("26/12/2026", undefined, "en")).toEqual({ iso: "2026-12-26", pattern: "dd/mm/yyyy" });
  });
  it.each([
    "31/02/2026",
    "1.2.2026",
    "26/12/26",
    "26/12",
    "26/12-2026",
    "2026-13-01",
    "99/99/2026",
    "1/2/0026",
    "12/2026",
    "L",
  ])("%s is text", (t) => expect(readDate(t, undefined, "pt-BR")).toBeNull());
  it("types a day back as its cell shows it", () => {
    expect(writeDate("2026-12-05", "d/m/yy")).toBe("5/12/2026");
    expect(typedDate("2026-04-03", "mm/dd/yyyy")).toBe("04/03/2026");
    expect(typedDate("2026-04-03", "mm/yyyy")).toBe("2026-04-03");
    expect(typedDate("2026-04-03", undefined)).toBeNull();
    expect(typedDate("26/12/2026", "dd/mm/yyyy")).toBeNull();
  });
  it("keeps every day through typing it again", () => {
    for (let i = 0; i < 400; i++) {
      const iso = new Date(Date.UTC(1950 + (i % 100), 0, 1 + i * 7)).toISOString().slice(0, 10);
      for (const p of ["dd/mm/yyyy", "mm/dd/yyyy", "d/m/yy", "dd.mm.yyyy", "yyyy-mm-dd"])
        expect(readDate(typedDate(iso, p)!, p, "pt-BR")?.iso, `${iso} ${p}`).toBe(iso);
    }
  });
});
