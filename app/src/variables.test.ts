import { beforeEach, describe, expect, it, test } from "vitest";
import { call, haveEngine } from "./engine.testing";
import { typedIn, settingOf } from "./setting";
import { commitEditing, holdField, loadDoc, setState, state, undo } from "./store";
import type { Doc, Region, Report } from "./types";
import { changeValue, fieldOf, matches, noteText, variables, withoutOldUnit } from "./variables";

const evaluate = () => {
  const report = call<Report>("report", { doc: state.doc });
  // as api.ts takes them in
  for (const v of report.regions) v.units ??= [];
  setState({ report, views: Object.fromEntries(report.regions.map((v) => [v.id, v])) });
};
const open = (regions: Region[], settings?: object) => {
  loadDoc({ format: "quire/1", regions, ...(settings ? { settings } : {}) } as Doc, null);
  if (haveEngine) evaluate();
};
const math = (id: string, y: number, expr: string, more: Partial<Region> = {}): Region =>
  ({ id, kind: "math", at: [0, y], expr, ...more }) as Region;
const line = (id: string) => state.doc.regions.find((r) => r.id === id)!.expr;
const cell = (id: string, r: number, c: number) =>
  (state.doc.regions.find((x) => x.id === id)!.rows as string[][])[r][c];

describe("typing in the field of a value", () => {
  it("a unit typed where the number was takes the place of the unit there was", () => {
    const typed = (s: string, rest: string) => withoutOldUnit(s + rest, s.length, rest);
    expect(typed("300 m", " cm")).toBe("300 m");
    expect(typed("6,5 k", " m")).toBe("6,5 k");
    expect(typed("2.1*10^5 M", " Pa")).toBe("2.1*10^5 M");
    expect(typed("2*10^(-3) m", " Pa")).toBe("2*10^(-3) m");
    expect(typed("8 '", " m")).toBe("8 '");
    // a number is not finished by these
    for (const s of ["300", "300 ", "2e", "2e-", "2E5", "2*10^", "2.1*10^-3", "-"])
      expect(typed(s, " cm")).toBe(`${s} cm`);
    // a unit being typed in the middle of the one there is, or at its end
    expect(withoutOldUnit("300 km", 5, " m")).toBe("300 km");
    expect(withoutOldUnit("300 m", 5, "")).toBe("300 m");
  });

  it("takes no two units side by side, here or in a field on the page", () => {
    expect(typedIn(settingOf("L := 20 cm")!, null, "300 mm cm")).toEqual({ why: "number" });
    expect(typedIn(settingOf("L := 20 cm")!, null, "3 kN*m")).toEqual({ expr: "L := 3 kN*m" });
    expect(typedIn(settingOf("L := 20 cm")!, null, "3 kN / m^2")).toEqual({ expr: "L := 3 kN / m^2" });
    expect(settingOf("L := 3 kN 'm")).toBeNull();
  });

  it("what is typed goes in before a save, and only while its field is open", () => {
    let written = 0;
    const stop = holdField(() => written++);
    commitEditing();
    stop();
    commitEditing();
    expect(written).toBe(1);
  });
});

describe.skipIf(!haveEngine)("the document's variables", () => {
  beforeEach(() =>
    open([
      math("l", 0, "L := 6 m", { note: "free *span*" }),
      math("q", 30, "q := 12 kN/m"),
      math("e", 60, "E := 2.1*10^5 MPa"),
      math("s", 90, 'steel := "S355"'),
      math("m", 120, "M := q*L^2/8"),
      math("v", 150, "V := q*L/2", { show: "value" }),
      math("f", 180, "f(x) := x^2"),
      math("u", 210, "2*L", { show: "value" }),
      math("l2", 240, "L := 8 m"),
      math("p", 270, "f.ck′ := 30 MPa"),
      math("i", 300, "v[1] := 2"),
      math("bad", 330, "R := zz + 1"),
      math("off", 360, "Off := 3", { disabled: true }),
      math("k", 390, "k := 5", { control: { type: "slider", min: 0, max: 10, step: 1 } }),
      { id: "c", kind: "choice", at: [0, 420], name: "side", options: ["1 m", "2 m"], value: "1 m" } as Region,
      {
        id: "t",
        kind: "table",
        at: [0, 450],
        rows: [
          ["Width", "$`b.w := 20 cm`"],
          ["Area", "$`A.c := b.w*L =`"],
          ["Height", "$`h := 50 cm =`"],
        ],
      } as Region,
      { id: "x", kind: "text", at: [0, 540], text: "with $`w := 2 m`" } as Region,
      {
        id: "z",
        kind: "solve",
        at: [0, 570],
        guesses: ["x := 1 m"],
        given: ["x^2 == 4 m^2"],
        find: "r := find(x)",
      } as Region,
    ]),
  );
  const list = (given: boolean) =>
    variables()
      .filter((v) => v.given === given)
      .map((v) => (v.of ? `${v.name} ${v.nth}/${v.of}` : v.name));

  it("are those given and those worked out, in the order of the page", () => {
    expect(list(true)).toEqual(["L 1/2", "q", "E", "steel", "L 2/2", "f.ck′", "k", "side", "b.w", "h", "w"]);
    expect(list(false)).toEqual(["M", "V", "R", "A.c", "r"]);
  });

  it("have the words of their line, and are found by them or by how they are said", () => {
    const of = (id: string) => variables().find((v) => v.id === id)!;
    expect(noteText(of("l"))).toBe("free span");
    expect(noteText(of("t:m0"))).toBe("Width");
    expect(matches(of("l"), "SPAN")).toBe(true);
    expect(matches(of("p"), "fck")).toBe(true);
    expect(matches(of("p"), "span")).toBe(false);
    expect(matches(of("p"), "  ")).toBe(true);
  });

  it("have a field when it is one value", () => {
    expect(fieldOf("l")).toEqual({ shown: "6 m", digits: 1 });
    expect(fieldOf("e")).toEqual({ shown: "2.1*10^5 MPa", digits: 8 });
    expect(fieldOf("s")).toEqual({ shown: "S355", digits: 4 });
    expect(fieldOf("t:m2")).toEqual({ shown: "50 cm", digits: 2 });
    for (const id of ["m", "v", "bad", "c", "x:m0", "z:f", "none"]) expect(fieldOf(id)).toBeNull();
  });

  it("change in their own line, as one step to undo", () => {
    expect(changeValue("l", "6,5")).toBeNull();
    expect(line("l")).toBe("L := 6.5 m");
    expect(changeValue("l", "650 cm")).toBeNull();
    expect(line("l")).toBe("L := 650 cm");
    undo();
    expect(line("l")).toBe("L := 6.5 m");
    changeValue("e", "2.05*10^5");
    expect(line("e")).toBe("E := 2.05*10^5 MPa");
    changeValue("p", "35");
    expect(line("p")).toBe("f.ck′ := 35 MPa");
    changeValue("s", 'S "460"');
    expect(line("s")).toBe('steel := "S \\"460\\""');
    expect(fieldOf("s")!.shown).toBe('S "460"');
    changeValue("t:m2", "60");
    expect([cell("t", 2, 1), cell("t", 0, 1)]).toEqual(["$`h := 60 cm =`", "$`b.w := 20 cm`"]);
  });

  it("refuse what is not a value, and what their control doesn't allow", () => {
    for (const bad of ["", "abc", "1,234", "2*3", "6 mm cm", "6 m := 2", "=", "1 2"])
      expect([bad, changeValue("l", bad)]).toEqual([bad, { why: "number" }]);
    expect(line("l")).toBe("L := 6 m");
    expect(changeValue("k", "11")).toMatchObject({ why: "high" });
    expect(changeValue("k", "-1")).toMatchObject({ why: "low" });
    expect(changeValue("k", "7")).toBeNull();
    expect(line("k")).toBe("k := 7");
  });

  it("a locked line has none", () => {
    open([math("l", 0, "L := 6 m", { locked: true })]);
    expect(fieldOf("l")).toBeNull();
    expect(variables()).toHaveLength(1);
  });

  // The same numbers every time (mulberry32), so a failure comes back.
  const random = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };

  test("whatever the document defines, a value typed is worth what was typed", () => {
    const units = ["m", "cm", "mm", "kN", "N", "MPa", "kN/m", "kN*m", "kN/m^2", "kg", "s", "g", ""];
    for (let seed = 1; seed <= 150; seed++) {
      const next = random(seed);
      const pick = <T>(of: readonly T[]) => of[Math.floor(next() * of.length)];
      const number = () => pick(["3", "0.25", "1.5e3", "2.1*10^5", "4*10^-2", "-7", ".5"]);
      const [was, now] = [pick(units), pick(units)];
      const marked = next() < 0.3;
      const mark = (u: string) => u.replace(/[a-zA-Z]+/g, "'$&");
      // names that are also units, before the line
      const names = ["m", "N", "kg", "g", "s"].filter(() => next() < 0.4);
      const own = marked || names.length ? mark(was) : was;
      const inCell = next() < 0.4;
      const expr = `a := ${number()}${own && ` ${own}`}`;
      open(
        [
          ...names.map((n, i) => math(`n${i}`, i * 30, `${n} := ${i + 2}`)),
          inCell
            ? ({ id: "a", kind: "table", at: [0, 300], rows: [["x", `$\`${expr}\``]] } as Region)
            : math("a", 300, expr),
          math("r", 400, "r := a", { show: "value" }),
        ],
        marked ? { units: { marked: true } } : undefined,
      );
      const id = inCell ? "a:m0" : "a";
      const typed = number();
      expect([seed, changeValue(id, `${typed.replace(".", next() < 0.5 ? "." : ",")}${now && ` ${now}`}`)]).toEqual([
        seed,
        null,
      ]);
      evaluate();
      const unit = mark(now || was);
      const right = call<Report>("report", {
        doc: { format: "quire/1", regions: [math("r", 0, `r := ${typed}${unit && ` ${unit}`}`, { show: "value" })] },
      }).regions[0];
      const said = `${seed}: ${expr} -> ${typed} ${now}, with ${names}${marked ? ", marked" : ""}`;
      expect([said, state.views.r.error, state.views.r.resultText]).toEqual([said, right.error, right.resultText]);
      expect([said, right.error ?? null]).toEqual([said, null]);
    }
  });
});
