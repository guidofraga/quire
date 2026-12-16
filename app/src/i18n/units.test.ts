// Unit, constant and quantity names in other languages (#11): every name the engine's tables hold
// has a translation, and compounds the engine builds from them are said with each language's grammar.
import { describe, expect, test } from "vitest";
import { PREFIX_WORDS, quantityIn, unitCatalogs, unitNameIn } from "./units";

interface Fs {
  readFileSync(p: string, enc: string): string;
}
const fs: Fs = await import(/* @vite-ignore */ "node:" + "fs");
const ROOT = decodeURIComponent(import.meta.url.replace(/^file:\/\//, "")).replace(/app\/src\/i18n\/[^/]*$/, "");
const read = (p: string) => fs.readFileSync(`${ROOT}crates/${p}`, "utf8");

const db = read("quire-units/src/db.rs");
const block = (src: string, start: string) => {
  const from = src.indexOf(start);
  return src.slice(from, src.indexOf("\n];", from));
};
const all = (src: string, re: RegExp) => [...new Set([...src.matchAll(re)].map((m) => m[1]))];

/** The units' names, as db.rs `DEFS` gives them (`sm(&["kph"], "kilometre per hour", …)`). */
const unitTitles = all(block(db, "DEFS"), /\b(?:sm|si|u|d)\(&\[[^\]]*\],\s*"([^"]+)"/g);
/** The constants' names (constants.rs `k("g", "standard gravity", …)`). */
const constantTitles = all(read("quire-eval/src/constants.rs"), /\bk\("[^"]*",\s*"([^"]+)"/g);
/** What units measure: the dimensions' quantities, the units' own (`.measures("stress")`), and the service's. */
const quantities = [
  ...all(block(db, "static KINDS"), /kind\([A-Z_]+,\s*"([^"]+)"/g),
  ...all(db, /\.measures\("([^"]+)"\)/g),
  ...all(read("quire-service/src/unit_search.rs"), /Some\("([a-z ]+)"\)/g).filter((q) => q === "moment"),
];
const prefixes = all(block(db, "pub static PREFIXES"), /px\("[^"]*",\s*[^,]+,\s*"([^"]+)"/g);

describe("unit names", () => {
  test("the tables are read", () => {
    expect(unitTitles.length).toBeGreaterThan(140);
    expect(constantTitles).toContain("standard gravity");
    expect(quantities).toContain("force");
    expect(quantities).toContain("stress");
  });

  test("PREFIX_WORDS are db.rs's prefixes", () => {
    expect([...PREFIX_WORDS].sort()).toEqual([...prefixes].sort());
  });

  for (const [id, c] of Object.entries(unitCatalogs()))
    test(`${id} names every unit, constant, quantity and prefix`, () => {
      expect([...unitTitles, ...constantTitles].filter((n) => !(n in c.names))).toEqual([]);
      expect(quantities.filter((q) => !(q in c.quantities))).toEqual([]);
      expect(PREFIX_WORDS.filter((p) => !(p in c.prefixes))).toEqual([]);
      expect(c.feminine.filter((n) => !(n in c.names))).toEqual([]);
    });

  test("English stays as the engine wrote it", () => {
    expect(unitNameIn("newton per square millimetre", "en")).toBe("newton per square millimetre");
    expect(quantityIn("energy, moment", "en")).toBe("energy, moment");
  });

  test.each([
    ["metre", "metro", "metro"],
    ["kilonewton", "kilonewton", "quilonewton"],
    ["kilogram", "kilogramo", "quilograma"],
    ["kilometre", "kilómetro", "quilômetro"],
    ["millimetre", "milímetro", "milímetro"],
    ["decametre", "decámetro", "decâmetro"],
    ["kilowatt", "kilovatio", "quilowatt"],
    ["degree Celsius", "grado Celsius", "grau Celsius"],
    ["kilonewton metre", "kilonewton metro", "quilonewton metro"],
    ["newton per square millimetre", "newton por milímetro cuadrado", "newton por milímetro quadrado"],
    ["square inch", "pulgada cuadrada", "polegada quadrada"],
    ["cubic metre", "metro cúbico", "metro cúbico"],
    ["cubic foot", "pie cúbico", "pé cúbico"],
    ["metre per second squared", "metro por segundo al cuadrado", "metro por segundo ao quadrado"],
    ["kilometre per hour", "kilómetro por hora", "quilômetro por hora"],
    ["pound-force per square inch", "libra-fuerza por pulgada cuadrada", "libra-força por polegada quadrada"],
    ["kilonewton per metre", "kilonewton por metro", "quilonewton por metro"],
    ["standard gravity", "gravedad estándar", "gravidade padrão"],
  ])("%s", (en, es, pt) => {
    expect(unitNameIn(en, "es")).toBe(es);
    expect(unitNameIn(en, "pt-BR")).toBe(pt);
  });

  test("a name it cannot read stays English", () => {
    expect(unitNameIn("frobnicator", "es")).toBe("frobnicator");
    expect(unitNameIn("newton per frobnicator", "pt-BR")).toBe("newton per frobnicator");
  });

  test("quantities, one by one when there are several", () => {
    expect(quantityIn("force", "es")).toBe("fuerza");
    expect(quantityIn("energy, moment", "pt-BR")).toBe("energia, momento");
  });
});
