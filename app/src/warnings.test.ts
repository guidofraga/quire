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
