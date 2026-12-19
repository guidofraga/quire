import { describe, expect, it } from "vitest";
import { docWord } from "./labels";
import { loadDoc } from "./store";
import type { Doc } from "./types";

const withLang = (lang?: string): Doc => ({
  format: "quire/1",
  meta: lang ? { title: "x", lang } : { title: "x" },
  regions: [],
});

describe("the words a document prints", () => {
  it("follow the document's language, not the interface's", () => {
    loadDoc(withLang("pt-BR"), null);
    expect(docWord("checksTitle")).toBe("Resumo das verificações");
    expect(docWord("allPass", { n: 3 })).toBe("Todas as 3 verificações passam");
    loadDoc(withLang("es"), null);
    expect(docWord("nothingToList")).toBe("Aún no hay nada que listar.");
    expect(docWord("someFailing", { f: 1, n: 4 })).toBe("1 de 4 no cumplen");
  });

  it("fall back to English for a language without them", () => {
    loadDoc(withLang("de"), null);
    expect(docWord("contentsTitle")).toBe("Contents");
    loadDoc(withLang(), null);
    expect(docWord("fails")).toBe("fails");
  });
});
