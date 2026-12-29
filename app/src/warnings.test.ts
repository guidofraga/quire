import { afterEach, describe, expect, it } from "vitest";
import { setPref } from "./settings";
import { normalise, unescape } from "./i18n/engineSource";
import { describeError, describeWarning } from "./warnings";
import en from "./i18n/locales/en";
import es from "./i18n/locales/es";
import ptBR from "./i18n/locales/pt-BR";

describe("warnings from the backend", () => {
  it("are said in English as the backend words them", () => {
    expect(describeWarning("results.json is damaged and was ignored: expected value at line 1")).toBe(
      "results.json is damaged and was ignored: expected value at line 1",
    );
    expect(describeWarning("region at top=10: <chart> is not supported and is kept as a placeholder")).toBe(
      "Region at top=10: <chart> is not supported and is kept as a placeholder",
    );
  });

  it("say what changed about rpm, in the backend's words", () => {
    // the exact text crates/quire-service pushes (RPM_CHANGED)
    const said =
      "this document was saved before Quire 0.14 and uses rpm, which is now one revolution a minute (2π/60 rad/s) instead of 1/60 Hz: check the lines that use it";
    expect(describeWarning(said)).toMatch(/^This document was saved before Quire 0\.14 and uses rpm/);
  });

  it("that nothing here fits are shown as they came", () => {
    expect(describeWarning("something new")).toBe("something new");
  });

  it("have every message in every language", () => {
    const mine = (k: string) => /^(warn|disk)\./.test(k) || k.startsWith("app.recovery");
    for (const [id, catalog] of [
      ["es", es],
      ["pt-BR", ptBR],
    ] as const)
      for (const key of Object.keys(en.messages).filter(mine))
        expect(catalog.messages, `${id}: ${key}`).toHaveProperty([key]);
  });
});

describe("what the Rust writes", () => {
  afterEach(() => setPref("uiLang", "en"));
  interface Fs {
    readFileSync(p: string, enc: string): string;
    readdirSync(p: string, o: { recursive: true }): string[];
  }
  const sources = async () => {
    const fs: Fs = await import(/* @vite-ignore */ "node:" + "fs");
    const root = decodeURIComponent(import.meta.url.replace(/^file:\/\//, "")).replace(/app\/src\/[^/]*$/, "");
    return fs
      .readdirSync(`${root}crates`, { recursive: true })
      .filter((p) => /^quire-(doc|service|smath)\/src\/.*\.rs$/.test(p) && !p.endsWith("tests.rs"))
      .map((p) => fs.readFileSync(`${root}crates/${p}`, "utf8").split(/#\[cfg\(test\)\]\s*(?:pub )?mod \w+ \{/)[0]);
  };
  /** The messages in the calls `re` finds, with something in each placeholder. */
  const messages = async (re: RegExp) =>
    (await sources())
      .flatMap((src) => [...src.matchAll(re)].map((m) => normalise(unescape(m[1] ?? m[2]))))
      .map((m) => m.replace(/\{(\w+)\}/g, (_, name) => (/^(from|to|LONGEST|\d+)$/.test(name) ? "7" : "x")));

  it("as a warning is one of those said here", async () => {
    const all = await messages(
      /(?:warnings|skipped)\s*\.push\(\s*(?:format!\(\s*)?"((?:[^"\\]|\\[\s\S])*)"|\.warn\(\s*(?:format!\(\s*)?"((?:[^"\\]|\\[\s\S])*)"/g,
    );
    expect(all.length).toBeGreaterThan(20);
    setPref("uiLang", "pt-BR");
    // the name of a part of the file and what it says went wrong: there are no words of ours in it
    expect(all.filter((m) => m !== "x: x" && describeWarning(m) === m)).toEqual([]);
  });

  it("as an error of a file is said in the reader's language", () => {
    setPref("uiLang", "pt-BR");
    expect(describeError("/a/b.quire: Permission denied (os error 13)", false)).toBe(
      "/a/b.quire: você não tem permissão para usar este arquivo ou pasta",
    );
    expect(describeError("Access is denied. (os error 5)", true)).toBe(
      "você não tem permissão para usar este arquivo ou pasta",
    );
    // number 5 is another thing outside Windows
    expect(describeError("Input/output error (os error 5)", false)).toBe("Input/output error (os error 5)");
    expect(describeError("x.quirez: no document.json inside")).toBe("isto não é um documento do Quire");
    expect(describeWarning("a.png could not be copied: No space left on device (os error 28)")).toBe(
      "a.png não pôde ser copiado: o disco está cheio",
    );
    expect(describeError("cannot read /a/b/document.json: No such file or directory (os error 2)")).toBe(
      "não foi possível ler /a/b/document.json: o arquivo ou a pasta não foi encontrado",
    );
    expect(describeError("something new")).toBe("something new");
  });
});
