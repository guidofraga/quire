import { beforeEach, describe, expect, it } from "vitest";
import { setSystemLanguages } from "./i18n";
import { signTemplate, templateLang } from "./openTemplate";
import { prefs, resetPrefs, setPref } from "./settings";
import type { Doc } from "./types";

const doc = {
  format: "quire/1",
  meta: { title: "Report", authors: ["A. Engineer"], company: "Your Company" },
  regions: [
    {
      id: "a",
      kind: "table",
      at: [0, 0],
      rows: [
        ["Prepared by", "A. Engineer"],
        ["By", "AE"],
        ["F", "=B1"],
        [1, null],
      ],
    },
    { id: "b", kind: "text", at: [0, 90], text: "A. Engineer" },
  ],
} as unknown as Doc;

describe("a built-in template", () => {
  beforeEach(() => {
    resetPrefs();
    setSystemLanguages(["en"]);
  });

  it("opens in the interface's language, or in the one chosen for new documents", () => {
    expect(templateLang()).toBe("en");
    setPref("uiLang", "pt-BR");
    expect(templateLang()).toBe("pt-BR");
    setPref("lang", "es-MX");
    expect(templateLang()).toBe("es-MX");
    setPref("lang", "de"); // not written in German
    expect(templateLang()).toBe("pt-BR");
  });

  it("keeps your name when the other settings go back to the defaults", () => {
    setPref("author", "Ana");
    setPref("decimals", 7);
    resetPrefs();
    expect([prefs.author, prefs.decimals]).toEqual(["Ana", 4]);
    setPref("author", "");
  });

  it("has your name and company where it says who wrote it", () => {
    const d = signTemplate(doc, "Maria da Silva", "Pontes Ltda.");
    expect(d.meta?.authors).toEqual(["Maria da Silva"]);
    expect(d.meta?.company).toBe("Pontes Ltda.");
    expect(d.regions[0].rows).toEqual([
      ["Prepared by", "Maria da Silva"],
      ["By", "MS"],
      ["F", "=B1"],
      [1, null],
    ]);
    expect(d.regions[1].text).toBe("A. Engineer");
  });

  it("is left as it is when Settings has no name", () => {
    expect(signTemplate(doc, "", "")).toEqual(doc);
  });
});
