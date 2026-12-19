import { describe, expect, it } from "vitest";
import { describeWarning } from "./warnings";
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
