// The words the app prints by itself are written twice: here for the page (labels.ts) and in Rust for
// Word (docx/mod.rs). This reads both, so that a document says the same in the two.
import { expect, it } from "vitest";
import { DOC_WORDS } from "./labels";

interface Fs {
  readFileSync(p: string, enc: string): string;
}

it("Word says what the page says", async () => {
  const fs: Fs = await import(/* @vite-ignore */ "node:" + "fs");
  const root = decodeURIComponent(import.meta.url.replace(/^file:\/\//, "")).replace(/app\/src\/[^/]*$/, "");
  const rust = fs.readFileSync(`${root}crates/quire-service/src/docx/mod.rs`, "utf8");
  const words = [...rust.matchAll(/\("(en|pt|es)", "(\w+)"\) => "((?:[^"\\]|\\.)*)"/g)];
  expect(words.length).toBeGreaterThan(60);
  const other = words
    .filter(
      ([, lang, key, text]) => (DOC_WORDS as unknown as Record<string, Record<string, string>>)[lang][key] !== text,
    )
    .map(([, lang, key, text]) => `${lang} ${key}: ${text}`);
  expect(other).toEqual([]);
});
