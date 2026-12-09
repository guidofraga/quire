import { describe, expect, it } from "vitest";
import { editableDefinition } from "./phone";

describe("editableDefinition", () => {
  it("splits a definition into its name and value", () => {
    expect(editableDefinition("L:=6 m")).toEqual({ name: "L", value: "6 m" });
    expect(editableDefinition("L.p := 250 m")).toEqual({ name: "L.p", value: "250 m" });
    expect(editableDefinition("θ := 40 deg")).toEqual({ name: "θ", value: "40 deg" });
    expect(editableDefinition("T := -5 °C")).toEqual({ name: "T", value: "-5 °C" });
    expect(editableDefinition('grade := "S355"')).toEqual({ name: "grade", value: '"S355"' });
  });

  it("leaves formulas worked out from other values alone", () => {
    expect(editableDefinition("M.Ed:=q*L^2/8")).toBeNull();
    expect(editableDefinition("C := C.pick[1]")).toBeNull();
  });

  it("leaves functions, checks and plain expressions alone", () => {
    expect(editableDefinition("f(x) := x^2")).toBeNull();
    expect(editableDefinition("M <= 60 kN*m")).toBeNull();
    expect(editableDefinition("2 + 2")).toBeNull();
    expect(editableDefinition("x :=")).toBeNull();
    expect(editableDefinition("[a; b] := find(a, b)")).toBeNull();
    expect(editableDefinition(undefined)).toBeNull();
  });
});
