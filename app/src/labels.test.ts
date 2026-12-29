import { describe, expect, it } from "vitest";
import { defaultWord, type DocWord, docWord, listTitle } from "./labels";
import { loadDoc } from "./store";
import type { Doc, Region } from "./types";

// the Word export's words are the page's, word for word
const fs: { readFileSync(p: string, enc: string): string } = await import(/* @vite-ignore */ "node:" + "fs");
const ROOT = decodeURIComponent(import.meta.url.replace(/^file:\/\//, "")).replace(/app\/src\/[^/]*$/, "");
const rust = fs.readFileSync(`${ROOT}crates/quire-service/src/docx/mod.rs`, "utf8");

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

  it("are the document's own where it sets them, and nothing where it empties them", () => {
    const words = { someFailing: "{f} a rever de {n}", allPass: "", row: 3, changedSince: "  " };
    loadDoc({ ...withLang("pt-BR"), settings: { words } }, null);
    expect(docWord("someFailing", { f: 1, n: 8 })).toBe("1 a rever de 8");
    expect(docWord("allPass", { n: 8 })).toBe("");
    // what a file holds that isn't text is left aside
    expect(docWord("row", { n: 2 })).toBe("linha 2");
    // a signature that no longer holds always says so
    expect(docWord("changedSince")).toBe("Alterado desde a assinatura");
  });

  it("are the same in the Word export", () => {
    for (const lang of ["en", "pt", "es"]) {
      loadDoc(withLang(lang), null);
      const keys = [...rust.matchAll(new RegExp(`\\("${lang}", "(\\w+)"\\) => "(.*)",`, "g"))];
      expect(keys.length).toBeGreaterThan(20);
      for (const [, key, word] of keys) expect(defaultWord(key as DocWord), `${lang} ${key}`).toBe(word);
    }
  });

  it("title a list: its own, or none when emptied, or the language's", () => {
    loadDoc(withLang("pt-BR"), null);
    const list = (title?: unknown) => listTitle({ id: "a", kind: "toc", at: [0, 0], of: "figures", title } as Region);
    expect(list()).toBe("Lista de figuras");
    expect(list("")).toBe("");
    expect(list("Figuras")).toBe("Figuras");
    expect(list({ "pt-BR": "Figuras", en: "Figures" })).toBe("Figuras");
  });
});
