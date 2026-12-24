import { afterEach, describe, expect, it } from "vitest";
import { cellLabel, cellNumbers, cellParts, cellPlain, fromTyped, hasMark, toTyped, withMark } from "./cells";
import { setState } from "./store";
import type { RegionView } from "./types";

const read = (src: string) =>
  cellParts(src)
    .map((p) =>
      p.t === "text"
        ? `${p.bold ? "b" : ""}${p.italic ? "i" : ""}[${p.text}]`
        : `${p.t === "math" ? "m" : "f"}[${p.src}]`,
    )
    .join("");

describe("what a table's text cells hold", () => {
  // the same cases are in crates/quire-service/src/cells.rs
  it.each([
    ["Dead load", "[Dead load]"],
    ["5*3*2 a_b_c $5", "[5*3*2 a_b_c $5]"],
    ["$`M.Sd =`", "m[M.Sd =]"],
    ["{*Load*} on $`L`, {_say_} {= M in kN*m}", "b[Load][ on ]m[L][, ]i[say][ ]f[{= M in kN*m}]"],
    ["{*a {_b_}*}", "b[a ]bi[b]"],
    ["{*open", "[{*open]"],
    ["shut*} {*x*}", "[shut*} ]b[x]"],
    ["$`` $`x", "[$`` $`x]"],
    ["{*ação $`σ` é*}", "b[ação ]m[σ]b[ é]"],
    ['=A1 & "{*x*}"', ""],
  ])("%s", (src, want) => expect(read(src)).toBe(want));

  it("numbers math and fields row by row, skipping formulas", () => {
    expect(
      cellNumbers([
        ["{= a} $`b`", "=A1", "x"],
        ["{= c}", "$`d`"],
      ]),
    ).toEqual([
      [
        { math: 0, field: 0 },
        { math: 1, field: 1 },
        { math: 1, field: 1 },
      ],
      [
        { math: 1, field: 1 },
        { math: 1, field: 2 },
      ],
    ]);
  });
});

describe("typing in a cell", () => {
  it.each([
    ["$M_Sd =$", "$`M.Sd =`"],
    ["Load $q$ and $w$", "Load $`q` and $`w`"],
    ["M_x_Sd := 5000 kN*cm", "$`M.x.Sd := 5000 kN*cm`"],
    ["f(x) := x^2", "$`f(x) := x^2`"],
    ["costs $5 and $6", "costs $5 and $6"],
    ["$5/$6", "$5/$6"],
    ["$ a $", "$ a $"],
    ["=$A$1+$B$2", "=$A$1+$B$2"],
    ["Note: ok", "Note: ok"],
    ["5 kN", "5 kN"],
  ])("%s", (typed, kept) => {
    expect(fromTyped(typed)).toBe(kept);
    // opened again, it is typed back the same
    expect(fromTyped(toTyped(kept))).toBe(kept);
  });

  it("keeps a name the document has with its underscore", () => {
    expect(fromTyped("$loads_2[1, 1] =$", (n) => n === "loads_2")).toBe("$`loads_2[1, 1] =`");
    expect(toTyped("$`q.d := 5 kN/m`")).toBe("q.d := 5 kN/m");
    // written by hand in a way typing can't give: shown as it is kept
    expect(toTyped("$` q `")).toBe("$` q `");
  });

  it("puts bold and italic on and takes them off", () => {
    expect(withMark("Total", "bold", true)).toBe("{*Total*}");
    expect(withMark("{*To*}tal", "bold", true)).toBe("{*Total*}");
    expect(withMark("{_{*Total*}_}", "bold", false)).toBe("{_Total_}");
    expect(withMark("=A1", "bold", true)).toBe("=A1");
    expect(withMark("", "bold", true)).toBe("");
    expect(withMark("{*=A1*}", "bold", false)).toBe("{*=A1*}");
    expect(hasMark("{*Total $`q`*}", "bold")).toBe(true);
    expect(hasMark("{*To*}tal", "bold")).toBe(false);
    expect(hasMark("$`q`", "bold")).toBe(false);
  });
});

describe("a cell as plain text", () => {
  afterEach(() => setState("views", {}));
  const view = (resultText: string | null, error: string | null = null) => ({ resultText, error }) as RegionView;

  it("gives math its value and leaves the marks out", () => {
    setState("views", { "t:m0": view("45 'kN*'m"), "t:v0": view("2 'm"), "t:m1": view(null, "no") });
    const text = (s: string) => cellPlain(cellParts(s), "t", { math: 0, field: 0 });
    expect(text("{*Moment*} $`M.Sd =`")).toMatch(/^Moment M\S*Sd = 45 kN·m$/);
    expect(text("{= L}")).toBe("2 m");
    expect(cellLabel("{*Moment*} x")).toBe("Moment x");
  });
});
