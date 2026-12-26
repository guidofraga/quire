// The engine's messages in other languages (#11): engine/en.ts lists every message the engine's
// source writes, each language translates all of them keeping their placeholders, and a message is
// read back into its template and worded in the chosen language.
import { describe, expect, test } from "vitest";
import { engineCatalogs, engineTemplate, engineTranslate, type EngineTranslation, raisedUnits } from "./engine";
import english from "./engine/en";
import { engineTemplates, isProse, normalise, stringLiterals } from "./engineSource";

interface Fs {
  readFileSync(p: string, enc: string): string;
  readdirSync(p: string, o: { recursive: true }): string[];
}
const fs: Fs = await import(/* @vite-ignore */ "node:" + "fs");
const ROOT = decodeURIComponent(import.meta.url.replace(/^file:\/\//, "")).replace(/app\/src\/i18n\/[^/]*$/, "");
const sources: [string, string][] = fs
  .readdirSync(`${ROOT}crates`, { recursive: true })
  .filter((p) => p.endsWith(".rs") && /^quire-(eval|ast)\/src\//.test(p))
  // the list `quire functions` prints: the app doesn't show it
  .filter((p) => p !== "quire-eval/src/functions.rs")
  .map((p) => [p, fs.readFileSync(`${ROOT}crates/${p}`, "utf8")]);

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
const keys = new Set<string>(english);

describe("engine messages", () => {
  test("writes the unit of a quantity as it is read", () => {
    expect(raisedUnits("cannot add a length (m) and an area (m^2)")).toBe("cannot add a length (m) and an area (m²)");
    expect(raisedUnits("a moment (kN*m) and a force per volume (N/m^3)")).toBe(
      "a moment (kN·m) and a force per volume (N/m³)",
    );
    expect(raisedUnits("a conductivity (W/(m*K))")).toBe("a conductivity (W/(m·K))");
    // what is to be typed stays as it is typed
    for (const same of ["write x^2", "write (a + b)^2", "sum(x^2)", "use f(x*y)"]) expect(raisedUnits(same)).toBe(same);
  });

  test("engine/en.ts lists what the engine writes, no more and no less", () => {
    const written = engineTemplates(sources);
    // run engine.test.ts again after changing a message in crates/, and add or remove it in engine/en.ts
    expect([...written].filter((k) => !keys.has(k)).sort()).toEqual([]);
    expect([...keys].filter((k) => !written.has(k)).sort()).toEqual([]);
  });

  for (const [id, catalog] of Object.entries(engineCatalogs()))
    test(`${id} translates every message, keeping its placeholders`, () => {
      const own = catalog as Record<string, string>;
      expect(english.filter((k) => !(k in own))).toEqual([]);
      expect(Object.keys(own).filter((k) => !keys.has(k))).toEqual([]);
      expect(english.filter((k) => k in own && placeholders(own[k]).join() !== placeholders(k).join())).toEqual([]);
    });
});

describe("reading the source", () => {
  test("placeholders are numbered, named or written out", () => {
    expect(normalise("cannot {verb} {} and {:.3}")).toBe("cannot {verb} {1} and {2}");
    expect(normalise("{name:?} is {{x}} up to {LIMIT}", { LIMIT: "1e308" })).toBe("{name} is {x} up to 1e308");
  });
  test("strings are found past char literals and comments", () => {
    expect(stringLiterals(`let q = '"'; // "not this"\nbail!("a \\"b\\" c"); r#"raw "x""#`)).toEqual([
      'a "b" c',
      'raw "x"',
    ]);
  });
  test("prose is words, not code", () => {
    expect(isProse("the lower limit")).toBe(true);
    expect(isProse("sin(x)^2 + cos(x)^2")).toBe(false);
    expect(isProse("{text}*10^{e}")).toBe(false);
  });
});

describe("wording a message", () => {
  const es: EngineTranslation = {
    "cannot {verb} {1} and {2}": "no se puede {verb} {1} y {2}",
    add: "sumar",
    "integrate between": "integrar entre",
    "a length": "una longitud",
    "a force": "una fuerza",
    "{name} ({unit})": "{name} ({unit})",
    "constraint {1}: {message}": "restricción {1}: {message}",
  };
  test("a message and the phrases in it", () => {
    expect(engineTranslate("cannot add a length (m) and a force (N)", es)).toBe(
      "no se puede sumar una longitud (m) y una fuerza (N)",
    );
  });
  test("a phrase of several words goes in whole", () => {
    expect(engineTranslate("cannot integrate between a length (m) and a force (N)", es)).toBe(
      "no se puede integrar entre una longitud (m) y una fuerza (N)",
    );
  });
  test("a message inside another", () => {
    expect(engineTranslate("constraint 2: cannot add a length (m) and a force (N)", es)).toBe(
      "restricción 2: no se puede sumar una longitud (m) y una fuerza (N)",
    );
  });
  test("names, numbers and untranslated messages stay as they are", () => {
    expect(engineTranslate("cannot add xy and 3", es)).toBe("no se puede sumar xy y 3");
    expect(engineTranslate("something the engine never says", es)).toBe("something the engine never says");
  });
  test("the engine's most common errors are found", () => {
    for (const message of [
      "cannot add a length (m) and a force (N)",
      "x is not defined",
      "z is not defined; did you mean f?",
      "sqr is not a known function; did you mean sqrt?",
      "sum is written sum(v); sum(e, i, a, b)",
      "x is defined further down; move that definition above this one, or make it global with ~ (≡)",
    ])
      expect(engineTemplate(message), message).toBeDefined();
  });
});
