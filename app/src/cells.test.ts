import { afterEach, describe, expect, it } from "vitest";
import {
  askingResult,
  cellLabel,
  cellNumbers,
  cellParts,
  cellPlain,
  fromTyped,
  hasMark,
  mathCell,
  readChoice,
  replaceMath,
  splitTypedUnit,
  toTyped,
  withScript,
  withTypedUnit,
  withoutMark,
  writeChoice,
  mathBegun,
  meantAs,
  withColon,
} from "./cells";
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

  const known = (n: string) => ["N.ez", "N.tSd", "N.tRd", "L", "B2", "f_y"].includes(n);
  it.each([
    ["N.ez=", "$`N.ez=`"],
    ["N_ez =", "$`N.ez =`"],
    ["N.tSd ≤ N.tRd", "$`N.tSd ≤ N.tRd`"],
    ["N_tSd<=N_tRd", "$`N.tSd<=N.tRd`"],
    ["N.tSd/N.tRd < 1", "$`N.tSd/N.tRd < 1`"],
    ["0 < L <= 6 m", "$`0 < L <= 6 m`"],
    ["max(N.tSd, 5 kN) <= N.tRd", "$`max(N.tSd, 5 kN) <= N.tRd`"],
    ["2*(N.tSd + 3 kN/m*L) =", "$`2*(N.tSd + 3 kN/m*L) =`"],
    ["N.tSd ≤ N.tRd =", "$`N.tSd ≤ N.tRd =`"],
  ])("reads %s as math when the document has its names", (typed, kept) => {
    expect(fromTyped(typed, () => false, known)).toBe(kept);
    expect(fromTyped(toTyped(kept), () => false, known)).toBe(kept);
    // the same words in a document without those names are a label
    expect(fromTyped(typed)).toBe(typed);
  });

  it.each([
    "Total =",
    "L",
    "L = 6 m",
    "L > ",
    "> 5",
    "5 < 6",
    "2 + 3 =",
    "L of the beam =",
    "N.tSd ≤ N.xx",
    "Beams with L > 6 m",
    "L: 6 <= 7",
    "L -> 5",
    "L => 5",
    "=L<5",
    "<L>",
    "L <",
    "L (m) =",
    "xL =",
  ])("leaves %s as the text it is", (typed) => {
    expect(fromTyped(typed, () => false, known)).toBe(typed);
  });

  it("keeps a name the document has with its underscore", () => {
    expect(fromTyped("$loads_2[1, 1] =$", (n) => n === "loads_2")).toBe("$`loads_2[1, 1] =`");
    expect(toTyped("$`q.d := 5 kN/m`")).toBe("q.d := 5 kN/m");
    // written by hand in a way typing can't give: shown as it is kept
    expect(toTyped("$` q `")).toBe("$` q `");
  });

  it("takes bold and italic off", () => {
    expect(withoutMark("{_{*Total*}_}", "bold")).toBe("{_Total_}");
    expect(withoutMark("{*open", "bold")).toBe("{*open");
    expect(withoutMark("{*=A1*}", "bold")).toBe("{*=A1*}");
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

  it("says where a value is wrong, for other apps too", () => {
    setState("views", { "t:m0": view(null, "no"), "t:v0": view(null, "no") });
    const text = (s: string) => cellPlain(cellParts(s), "t", { math: 0, field: 0 });
    expect(text("$`q*L =`")).toMatch(/#ERROR$/);
    expect(text("{= L}")).toBe("#ERROR");
  });
});

describe("subscript, superscript, units and choices in cells", () => {
  it("reads raised and lowered text as the engine does", () => {
    const said = cellParts("H{~2~}O, {*m{^2^}*}").map((p) => p.t === "text" && [p.text, p.bold, p.sub, p.sup]);
    expect(said).toEqual([
      ["H", false, false, false],
      ["2", false, true, false],
      ["O, ", false, false, false],
      ["m", true, false, false],
      ["2", true, false, true],
    ]);
  });

  it("writes a power for other apps so that it never reads as more digits", () => {
    const plain = (s: string) => cellPlain(cellParts(s), "t", { math: 0, field: 0 }, {});
    expect(plain("10{^3^} mm{^-1^}")).toBe("10³ mm⁻¹");
    expect(plain("x{^n^} H{~2~}O")).toBe("x^n H₂O");
  });

  it("raises a whole cell, and lowers it instead", () => {
    expect(withScript("ab", "sup")).toBe("{^ab^}");
    expect(withScript("{^ab^}", "sub")).toBe("{~ab~}");
    expect(withoutMark("{~ab~}", "sub")).toBe("ab");
    expect(withScript("=A1", "sup")).toBe("=A1");
    expect(withScript("$`q`", "sup")).toBe("$`q`");
  });

  it("takes the unit typed after the =", () => {
    expect(splitTypedUnit("N := q*L = kN/m^2")).toEqual({ typed: "N := q*L =", unit: "kN/m^2" });
    expect(splitTypedUnit("$q*L = kN$")).toEqual({ typed: "$q*L =$", unit: "kN" });
    for (const same of ["N := q*L =", "N := q*L", "x = kN", "a $q = kN$ b", "$a == b$", "=A1", 's := "a = b"'])
      expect(splitTypedUnit(same)).toEqual({ typed: same });
    expect(withTypedUnit("N := q*L =", "$`N := q*L =`", "kN")).toBe("N := q*L = kN");
    expect(withTypedUnit("$q =$", "$`q =`", "kN")).toBe("$q = kN$");
    expect(withTypedUnit("N := 5 kN", "$`N := 5 kN`", "N")).toBe("N := 5 kN");
  });

  it("asks a definition for its result, and nothing else", () => {
    expect(askingResult("$`N := 5 kN`")).toBe("$`N := 5 kN =`");
    for (const same of ["$`N := 5 kN =`", "$`q`", "$`f(x) := x`", "$`d := choice([1; 2])`", "=A1", "N := 5"])
      expect(askingResult(same)).toBe(same);
  });

  it("reads and writes a choice", () => {
    const list = { name: "d", options: ["10 mm", "max(1, 2) mm", '"a; b"'], value: "10 mm" };
    expect(writeChoice(list)).toBe('d := choice([10 mm; max(1, 2) mm; "a; b"], "10 mm")');
    expect(readChoice(writeChoice(list))).toEqual(list);
    const table = { name: "sec", source: "W", value: 'the "big" \\ one', column: 2 };
    expect(readChoice(writeChoice(table))).toEqual(table);
    expect(writeChoice({ name: "s", source: "W", column: 2 })).toBe('s := choice(W, "", 2)');
    expect(readChoice("s := choices(W)")).toBeNull();
  });

  it("finds a piece of math by its number in the table", () => {
    const rows = [
      ["a", "$`x` and $`y`"],
      ["=B1", "$`z`"],
    ];
    expect([0, 1, 2, 3].map((n) => mathCell(rows, n))).toEqual([
      { r: 0, c: 1, k: 0 },
      { r: 0, c: 1, k: 1 },
      { r: 1, c: 1, k: 0 },
      null,
    ]);
    expect(replaceMath(rows[0][1], 1, (m) => `${m}2`)).toBe("$`x` and $`y2`");
  });
});

describe("math typed in a cell as on the page", () => {
  const known = (n: string) => ["q", "L", "M", "f.ck", "V", "H"].includes(n);

  it.each([
    ["L:6 m", "L := 6 m"],
    ["M:q*L^2/8", "M := q*L^2/8"],
    ["M:q*L^2/8 =", "M := q*L^2/8 ="],
    ["f_ck:25 MPa", "f_ck := 25 MPa"],
    ["f(x):x^2+q", "f(x) := x^2+q"],
    ["W:0.8*q*L", "W := 0.8*q*L"],
    ["x:-3", "x := -3"],
    ["Area:20 cm^2", "Area := 20 cm^2"],
  ])("%s defines", (typed, as) => expect(withColon(typed, known)).toBe(as));

  it.each([
    "Item:3",
    "Rev:01",
    "Total: 5 kN",
    "Fase:final",
    "Fase:1 inicial",
    "A1:B3",
    "C20:25",
    "8:30",
    "Obs:ver 3",
    "http://x.y",
    "x:y",
    "L:",
    "L:6 m comprido",
    "a:b:c",
    "L:6 m, 8 m",
    'n:"a"',
  ])("%s stays a label", (typed) => {
    expect(withColon(typed, known)).toBe(typed);
    expect(fromTyped(typed, () => false, known)).toBe(typed);
  });

  it("a formula goes on as one as soon as it is one", () => {
    expect(mathBegun("M:=", known)).toBe("M:=");
    expect(mathBegun("M", known)).toBeNull();
    expect(mathBegun("L:6", known)).toBe("L := 6");
    expect(mathBegun("M<=6", known)).toBe("M<=6");
    // these may go on as words
    for (const t of ["Item:3", "L > 6", "N<=6", "=M<=6", "$M<=6", "Total ="]) expect(mathBegun(t, known), t).toBeNull();
  });

  it("the unit of a result of names the document has", () => {
    expect(splitTypedUnit("M/2 = kN*m", known)).toEqual({ typed: "M/2 =", unit: "kN*m" });
    expect(splitTypedUnit("M = kN*m", known)).toEqual({ typed: "M =", unit: "kN*m" });
    // another value, words, or names it hasn't: as typed
    for (const t of ["M = V", "M = 5 kN", "N = kN", "M = alto", "=M/2", "M := 5 kN"])
      expect(splitTypedUnit(t, known), t).toEqual({ typed: t });
  });

  it("says how a formula left as text is written", () => {
    expect(meantAs("M = q*L^2/8")).toBe("M := q*L^2/8");
    expect(meantAs("L: 6 m")).toBe("L := 6 m");
    for (const t of ["Total", "Total =", "Nota: ver item 3", "=B2*2", "x := 3", "5 kN"])
      expect(meantAs(t), t).toBeNull();
  });
});
