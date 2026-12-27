// The interface's catalogs (#11): every language holds what English holds and nothing else, with
// the same placeholders and plural forms; the native menu's ids match the desktop shell's; and
// `t()` follows the language chosen in Settings, falling back to English.
import { describe, expect, test } from "vitest";
import { prefs, setPref } from "../settings";
import { catalogs, formatNumber, languages, locale, matchLocale, nativeLabels, render, setSystemLanguages, t } from ".";
import en from "./locales/en";
import type { Message } from "./types";

interface Fs {
  readFileSync(p: string, enc: string): string;
}
const fs: Fs = await import(/* @vite-ignore */ "node:" + "fs");
const ROOT = decodeURIComponent(import.meta.url.replace(/^file:\/\//, "")).replace(/app\/src\/i18n\/[^/]*$/, "");

const english = en.messages as Record<string, Message>;
const others = Object.entries(catalogs).filter(([id]) => id !== "en");
const placeholders = (m: Message) =>
  [
    ...new Set(
      (typeof m === "string" ? [m] : Object.values(m)).flatMap((s) =>
        [...(s ?? "").matchAll(/\{(\w+)\}/g)].map((x) => x[1]),
      ),
    ),
  ].sort();

describe("catalogs", () => {
  test("English and Portuguese (Brasil) are offered, English first", () => {
    expect(languages()[0]).toEqual({ id: "en", name: "English" });
    expect(languages().map((l) => l.id)).toContain("pt-BR");
  });

  test.each(others)("%s translates every English message", (_, c) => {
    const missing = Object.keys(english).filter((k) => !(k in c.messages));
    expect(missing).toEqual([]);
  });

  test.each(others)("%s has no message English doesn't", (_, c) => {
    const stale = Object.keys(c.messages).filter((k) => !(k in english));
    expect(stale).toEqual([]);
  });

  test.each(others)("%s keeps each message's placeholders and plural forms", (id, c) => {
    const problems: string[] = [];
    const rules = new Intl.PluralRules(id).resolvedOptions().pluralCategories;
    for (const [key, theirs] of Object.entries(c.messages as Record<string, Message>)) {
      const ours = english[key];
      if (!ours) continue;
      if (typeof ours !== typeof theirs) problems.push(`${key}: a plural in one language and not the other`);
      else if (JSON.stringify(placeholders(ours)) !== JSON.stringify(placeholders(theirs)))
        problems.push(`${key}: placeholders ${placeholders(theirs)} instead of ${placeholders(ours)}`);
      if (typeof theirs !== "string")
        for (const rule of rules)
          if (!theirs[rule] && rule !== "other" && rule !== "many") problems.push(`${key}: no "${rule}"`);
      for (const text of typeof theirs === "string" ? [theirs] : Object.values(theirs))
        if (!text?.trim()) problems.push(`${key}: empty`);
    }
    expect(problems).toEqual([]);
  });

  test("English plurals have one and other", () => {
    for (const [key, m] of Object.entries(english))
      if (typeof m !== "string") expect([key, Object.keys(m).sort()]).toEqual([key, ["one", "other"]]);
  });
});

describe("the Mac app", () => {
  test("declares every language, so macOS writes its own dialogs in it", () => {
    const plist = fs.readFileSync(`${ROOT}app/src-tauri/Info.plist`, "utf8");
    const list = plist.slice(plist.indexOf("CFBundleLocalizations"));
    const declared = [...list.slice(0, list.indexOf("</array>")).matchAll(/<string>(.+?)<\/string>/g)].map((m) => m[1]);
    expect(declared.sort()).toEqual(Object.keys(catalogs).sort());
  });
});

describe("the native menu", () => {
  const rust = fs.readFileSync(`${ROOT}app/src-tauri/src/labels.rs`, "utf8");
  const table = rust.slice(rust.indexOf("pub const ENGLISH"), rust.indexOf("];", rust.indexOf("pub const ENGLISH")));
  const ids = new Map([...table.matchAll(/\(\s*"([a-z_0-9]+)",\s*"([^"]*)",?\s*\)/g)].map((m) => [m[1], m[2]]));

  test("has the same ids and English words as the shell's table", () => {
    const ours = Object.fromEntries(
      Object.entries(english)
        .filter(([k]) => k.startsWith("native."))
        .map(([k, v]) => [k.slice("native.".length), v]),
    );
    expect(ours).toEqual(Object.fromEntries(ids));
  });

  test("is sent to the shell in the interface's language", () => {
    setPref("uiLang", "pt-BR");
    expect(nativeLabels().menu_file).toBe("Arquivo");
    expect(nativeLabels().export_pdf).toBe("Exportar como PDF…");
    setPref("uiLang", "system");
  });
});

describe("t", () => {
  test("follows Settings, then the system, and falls back to English", () => {
    setSystemLanguages(["en-US"]);
    setPref("uiLang", "system");
    expect(locale()).toBe("en");
    expect(t("native.menu_insert")).toBe("Insert");
    setSystemLanguages(["pt-BR", "en"]);
    expect(locale()).toBe("pt-BR");
    expect(t("native.menu_insert")).toBe("Inserir");
    setPref("uiLang", "en");
    expect(t("native.menu_insert")).toBe("Insert");
    setPref("uiLang", "pt-BR");
    expect(document.documentElement.lang).toBe("pt-BR");
    setPref("uiLang", "xx"); // a language this build doesn't have: the system's
    expect(locale()).toBe("pt-BR");
    setPref("uiLang", "system");
    setSystemLanguages(["en-US"]);
    expect(prefs.uiLang).toBe("system");
  });

  test("puts values in, plural by count, numbers in the language's style", () => {
    const errors = { one: "{count} error", other: "{count} errors" };
    expect(render(errors, { count: 1 }, "en")).toBe("1 error");
    expect(render(errors, { count: 3 }, "en")).toBe("3 errors");
    const erros = { one: "{count} erro", other: "{count} erros" };
    expect(render(erros, { count: 0 }, "pt-BR")).toBe("0 erro"); // Portuguese: 0 and 1 are singular
    expect(render(erros, { count: 2 }, "pt-BR")).toBe("2 erros");
    expect(render("{a} of {b}", { a: 1 }, "en")).toBe("1 of {b}"); // a missing value stays visible
    setPref("uiLang", "pt-BR");
    expect(formatNumber(1234.5)).toBe("1.234,5");
    expect(render("{n} itens", { n: 1234 }, "pt-BR")).toBe("1.234 itens");
    setPref("uiLang", "system");
  });

  test("a language is matched exactly, then by its base, else English", () => {
    expect(matchLocale(["pt-BR"])).toBe("pt-BR");
    expect(matchLocale(["pt-PT"])).toBe("pt-BR");
    expect(matchLocale(["pt"])).toBe("pt-BR");
    expect(matchLocale(["de-DE", "pt-BR"])).toBe("pt-BR");
    expect(matchLocale(["de-DE"])).toBe("en");
    expect(matchLocale([])).toBe("en");
  });
});
