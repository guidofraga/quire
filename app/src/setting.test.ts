import { describe, expect, it } from "vitest";
import {
  controlOf,
  decimalsOf,
  firstLimits,
  sameUnit,
  setAt,
  settingOf,
  settingUnit,
  stepOf,
  trackOf,
  typedIn,
  valueAt,
} from "./setting";
import type { Control, Region } from "./types";

const math = (expr: string, control?: unknown) => ({ id: "a", kind: "math", at: [0, 0], expr, control }) as Region;
const s = (expr: string) => settingOf(expr)!;

describe("the line a control is on", () => {
  it("is a name and a number, with or without a unit", () => {
    expect(settingOf("L := 6 m")).toEqual({ name: "L", digits: "6", number: 6, rest: " m" });
    expect(settingOf("q.d:=-2.50 kN/m^2")).toEqual({ name: "q.d", digits: "-2.50", number: -2.5, rest: " kN/m^2" });
    expect(settingOf("k := 1e-3")).toEqual({ name: "k", digits: "1e-3", number: 0.001, rest: "" });
    expect(settingOf("T := 20 °C")?.rest).toBe(" °C");
    expect(settingOf("a := 9.81*m/s^2")?.rest).toBe("*m/s^2");
    expect(settingOf("n := 3 s^(-1)")?.rest).toBe(" s^(-1)");
    expect(settingUnit(s("a := 9.81*m/s^2"))).toBe("m/s^2");
  });

  it("is no sum, formula, text, function or check", () => {
    for (const no of [
      "L := 6 m + 2 cm",
      "L := 6 m - 2 cm",
      "L := 6 - x",
      "L := 6*2 m",
      "L := 6 m*2",
      "L := a",
      "L := 2^3",
      "L := (6 m)",
      'L := "6"',
      "f(x) := 6",
      "L",
      "6 m",
      "L := [1; 2]",
      "L := 1..5",
      "L := 6; 7",
      "",
      undefined,
    ])
      expect(settingOf(no), no).toBeNull();
  });
});

describe("a slider", () => {
  const track = (c: Partial<Control>) => trackOf({ type: "slider", ...c });

  it("goes by whole steps and ends at its limits", () => {
    const t = track({ min: 2, max: 10, step: 0.5 })!;
    expect(t.count).toBe(16);
    expect([0, 1, 8, 16, 99, -3].map((i) => valueAt(t, i))).toEqual(["2.0", "2.5", "6.0", "10.0", "10.0", "2.0"]);
    expect(setAt(s("L := 6 m"), t, 9)).toBe("L := 6.5 m");
    expect([1, 2, 6.2, 9.9, 50].map((x) => stepOf(t, x))).toEqual([0, 0, 8, 16, 16]);
    // the last step is shorter when the limits aren't a whole number of steps apart
    const odd = track({ min: 0, max: 1, step: 0.3 })!;
    expect([0, 1, 2, 3, 4].map((i) => valueAt(odd, i))).toEqual(["0.0", "0.3", "0.6", "0.9", "1.0"]);
    expect(valueAt(track({ min: -1, max: 1, step: 0.1 })!, 10)).toBe("0.0");
    expect(valueAt(track({ min: 0, max: 0.3, step: 0.1 })!, 3)).toBe("0.3");
  });

  it("has none with limits that make no sense", () => {
    for (const bad of [{}, { min: 1 }, { min: 5, max: 5 }, { min: 5, max: 1 }, { min: 0, max: 1, step: 1e-9 }])
      expect(track(bad)).toBeNull();
    expect(track({ min: 0, max: 10, step: -1 })?.step).toBe(0.1);
  });

  it("every step is written and read back as itself", () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let n = 0; n < 3000; n++) {
      const places = Math.floor(rnd() * 5);
      const step = Number(((1 + Math.floor(rnd() * 40)) / 10 ** places).toFixed(places));
      const min = Number(((rnd() - 0.5) * 1000).toFixed(Math.floor(rnd() * 4)));
      const t = track({ min, max: Number((min + step * (1 + rnd() * 300)).toFixed(6)), step });
      if (!t) continue;
      const i = Math.floor(rnd() * (t.count + 1));
      const line = settingOf(setAt(s("L := 6 m"), t, i))!;
      expect(line.rest).toBe(" m");
      expect(line.number).toBeGreaterThanOrEqual(t.min);
      expect(line.number).toBeLessThanOrEqual(t.max);
      expect(stepOf(t, line.number), JSON.stringify([t, i])).toBe(i);
    }
  });

  it("begins with round limits the value is on", () => {
    expect(firstLimits(s("L := 6 m"))).toEqual({ type: "slider", min: 0, max: 10, step: 0.5, unit: "m" });
    expect(firstLimits(s("L := 0"))).toEqual({ type: "slider", min: 0, max: 10, step: 0.5, unit: undefined });
    expect(firstLimits(s("T := -5 °C"))).toMatchObject({ min: -10, max: 10, step: 0.5 });
    for (const v of ["0.25", "1234.5", "7850", "25", "3e8", "1.5e-7", "0.0333333333333"]) {
      const line = s(`x := ${v}`);
      const t = trackOf(firstLimits(line))!;
      expect(t, v).not.toBeNull();
      expect(t.max).toBeGreaterThan(line.number);
      if (decimalsOf(line.number) < 5) expect(Number(valueAt(t, stepOf(t, line.number))), v).toBe(line.number);
    }
  });
});

describe("a field", () => {
  const field = (c: Partial<Control> = {}): Control => ({ type: "field", ...c });
  const L = s("L := 6 m");

  it("keeps the unit there is, or takes the one typed", () => {
    expect(typedIn(L, field(), "8")).toEqual({ expr: "L := 8 m" });
    expect(typedIn(L, field(), " 8.50 ")).toEqual({ expr: "L := 8.50 m" });
    expect(typedIn(L, field(), "6,5")).toEqual({ expr: "L := 6.5 m" });
    expect(typedIn(L, field(), "0,125")).toEqual({ expr: "L := 0.125 m" });
    expect(typedIn(L, field(), "650cm")).toEqual({ expr: "L := 650 cm" });
    expect(typedIn(L, field(), "−3")).toEqual({ expr: "L := -3 m" });
  });

  it("refuses what isn't one number, and a comma that could group thousands", () => {
    for (const no of ["", "abc", "1,234", "1,234.5", "6 + 2", "6 m + 1", "2*3", "1 2", "--3", "1.2.3"])
      expect(typedIn(L, field(), no), no).toEqual({ why: "number" });
  });

  it("holds its limits, in the unit they are in", () => {
    const c = field({ min: 2, max: 10, unit: "m" });
    expect(typedIn(L, c, "10")).toEqual({ expr: "L := 10 m" });
    expect(typedIn(L, c, "10.1")).toEqual({ why: "high", limit: "10 m" });
    expect(typedIn(L, c, "1")).toEqual({ why: "low", limit: "2 m" });
    expect(typedIn(L, c, "600 cm")).toEqual({ why: "unit", limit: "m" });
  });
});

describe("a control as the file has it", () => {
  it("is read when it can be", () => {
    expect(controlOf(math("L := 6 m"))).toBeNull();
    for (const odd of [5, null, "slider", [], { type: "knob" }, {}])
      expect(controlOf(math("L := 6 m", odd))).toBeNull();
    expect(controlOf(math("L := 6 m", { type: "slider", min: "2", max: 10, step: {}, unit: 4 }))).toEqual({
      type: "slider",
      min: undefined,
      max: 10,
      step: undefined,
      unit: undefined,
    });
  });

  it("has limits only for the unit they were set in", () => {
    const c: Control = { type: "slider", min: 2, max: 10, unit: "m" };
    expect(sameUnit(c, s("L := 6 m"))).toBe(true);
    expect(sameUnit(c, s("L := 600 cm"))).toBe(false);
    expect(sameUnit({ type: "slider" }, s("n := 4"))).toBe(true);
  });
});

it("a slider whose steps can't be written is none, and limits stay numbers", () => {
  expect(trackOf({ type: "slider", min: 0, max: 1e-16, step: 1e-17 })).toBeNull();
  const s = settingOf("x := 1.5e308")!;
  expect(Number.isFinite(firstLimits(s).max)).toBe(true);
});
