// The Structures and Symbols galleries and the `\` list in the interface's language (#11).
import { afterEach, describe, expect, test } from "vitest";
import { setPref } from "./settings";
import { categoryEnglish, categoryTitle, commandsFor, completions, exact, STRUCTURES, symbolLabel } from "./symbols";
import en from "./i18n/locales/en";

describe("symbol names", () => {
  afterEach(() => setPref("uiLang", "en"));

  test("every structure and gallery section is in the catalogs, or kept as written", () => {
    const kept = new Set(["matrix", "matrix3", "for", "while", "block"]);
    for (const c of STRUCTURES) {
      expect(`symbols.cat.${c.id}` in en.messages).toBe(true);
      for (const x of c.items) expect(kept.has(x.name) || `symbols.${x.name}` in en.messages, x.name).toBe(true);
    }
  });

  test("they follow the interface's language, and English stays for searching", () => {
    setPref("uiLang", "es");
    const sqrt = exact("sqrt");
    expect(sqrt && symbolLabel(sqrt)).toBe("Raíz cuadrada");
    expect(completions("sq")[0]?.label).toBe("Cuadrado");
    expect(categoryTitle(STRUCTURES[0])).toBe("Fracción");
    expect(categoryEnglish(STRUCTURES[0])).toBe("Fraction");
    expect(commandsFor("math").find((c) => c.name === "table")?.note).toBe("\\table  insertar una tabla");
    setPref("uiLang", "pt-BR");
    expect(completions("sqrt")[0]?.label).toBe("Raiz quadrada");
    expect(exact("matrix")?.label).toBe("2 × 2");
    setPref("uiLang", "en");
    expect(completions("sqrt")[0]?.label).toBe("Square root");
  });
});
