import { describe, expect, test } from "vitest";
import { BUILTIN_NAMES } from "./templateNames";
import en from "./i18n/locales/en";

// the English names are the server's, word for word (crates/quire-service/src/templates.rs)
const fs: { readFileSync(p: string, enc: string): string } = await import(/* @vite-ignore */ "node:" + "fs");
const ROOT = decodeURIComponent(import.meta.url.replace(/^file:\/\//, "")).replace(/app\/src\/[^/]*$/, "");
const rust = fs.readFileSync(`${ROOT}crates/quire-service/src/templates.rs`, "utf8");
const listed = [...rust.matchAll(/id: "(builtin:[^"]+)",[\s\S]*?name: "([^"]+)",\s*description: "([^"]+)"/g)].map(
  (m) => [m[1], m[2], m[3]],
);

describe("built-in template names", () => {
  test("every built-in template has a name and a description to translate", () => {
    expect(listed.length).toBeGreaterThan(5);
    expect(Object.keys(BUILTIN_NAMES).sort()).toEqual(listed.map(([id]) => id).sort());
  });
  test("in English, as the server lists them", () => {
    const words = en.messages as unknown as Record<string, string>;
    for (const [id, name, description] of listed) {
      const [n, d] = BUILTIN_NAMES[id];
      expect([words[n], words[d]]).toEqual([name, description]);
    }
  });
});
