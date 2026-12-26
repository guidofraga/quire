import { describe, expect, it } from "vitest";
import { dateFormat, givesDate, numberFormats } from "./numberFormats";

const patterns = (lang: string) => numberFormats(lang).flatMap((g) => g.formats.map((f) => f.pattern));
const samples = (lang: string) => numberFormats(lang).flatMap((g) => g.formats.map((f) => f.sample));

describe("the ways to write a number that are offered", () => {
  it("has the separators, the money and the dates of the language first", () => {
    expect(patterns("pt-BR").slice(0, 5)).toEqual(["0,00", "#.##0", "#.##0,00", "R$ #.##0,00", "US$ #.##0,00"]);
    expect(samples("pt-BR")[3]).toBe("R$ 1.234,50");
    expect(patterns("es")[3]).toBe("#.##0,00 €");
    expect(patterns("en").slice(1, 5)).toEqual(["#,##0", "#,##0.00", "$#,##0.00", "R$ #,##0.00"]);
    expect(patterns("en-GB")[3]).toBe("£#,##0.00");
    expect(patterns("es-MX")[3]).toBe("$#,##0.00");
    expect([dateFormat("pt-BR"), dateFormat("en"), dateFormat("en-GB")]).toEqual([
      "dd/mm/yyyy",
      "mm/dd/yyyy",
      "dd/mm/yyyy",
    ]);
  });

  it("offers none twice", () => {
    for (const lang of ["pt-BR", "pt-PT", "es", "es-MX", "en", "en-US", "en-GB", "de"])
      for (const list of [patterns(lang), samples(lang)]) expect(new Set(list).size, lang).toBe(list.length);
  });
});

describe("a formula that gives a day", () => {
  it("is a date alone, not what is worked out from one", () => {
    for (const yes of ["=DATE(2026, 1, 2)", "= edate(A1; 3) ", '=EDATE(DATE(A1,2,3), LEN(")"))'])
      expect(givesDate(yes), yes).toBe(true);
    for (const no of ["=DATE(2026,1,2)-A1", "=DAY(A1)", "DATE(1,2,3)", "=DATE(2026,1", "=DATE(1,2,3)+DATE(1,2,3)"])
      expect(givesDate(no), no).toBe(false);
  });

  it("is a day and a number of days, and not the days between two", () => {
    const isDay = (cell: string) => ["A2", "A3", "A4"].includes(cell);
    for (const yes of ["=A2", "=A2+30", "= $a$2 - B1", "=30+A2+n.d", "=A3-A2+A4", "=MAX(A2:A4)", "=min($A$2:A4)"])
      expect(givesDate(yes, isDay), yes).toBe(true);
    for (const no of [
      "=A3-A2",
      "=A2*2",
      "=30-A2",
      "=B1+30",
      "=A2+A3",
      "=MAX(A2:B9)",
      "=A2+30 kN",
      "=A2>B1",
      "=YEAR(A2)",
      "A2+30",
      "=A2+",
      "=A2 + SUM(B1:B2)",
    ])
      expect(givesDate(no, isDay), no).toBe(false);
  });
});
