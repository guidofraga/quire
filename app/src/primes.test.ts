import { describe, expect, test } from "vitest";
import { latexToLinear, piecesFromText } from "./clipboard";
import { nameSpan } from "./names";
import { definedPrime, endsInName, knownPrimes, primesIn } from "./primes";

describe("apostrophes as primes", () => {
  test("a name is told from a number, a unit, a constant, a keyword and a string", () => {
    for (const yes of ["V", "2V", "V.Ed", "V.2", "x2", "q*L", "V′", "1..n", "1.5 a", "sin(x)*b", '"s" & a'])
      expect(endsInName(yes), yes).toBe(true);
    for (const no of ["", "10", "1.5", "1.5e3", "1e5", "2..10", "V ", "10 'm", "V.", "#g", "a and", "(a)", '"it'])
      expect(endsInName(no), no).toBe(false);
  });

  test("in text from elsewhere, units keep their mark", () => {
    expect(primesIn("V' = 5 kN")).toBe("V′ = 5 kN");
    expect(primesIn("M := V''*2 'm + F'm")).toBe("M := V″*2 'm + F'm");
    expect(primesIn("V' 'm")).toBe("V′ 'm");
    expect(primesIn("9.81 'm/'s^2")).toBe("9.81 'm/'s^2");
    expect(primesIn('s := "V\' = 5"')).toBe('s := "V\' = 5"');
    expect(piecesFromText("V' := 5 kN", () => false)).toEqual([{ kind: "math", text: "V′ := 5 kN" }]);
  });

  test("f'c is f′.c in front of :=, and where that is defined", () => {
    expect(definedPrime("f'c")).toBe("f′.c");
    expect(definedPrime("f'c(x) ")).toBe("f′.c(x)");
    for (const no of ["f", "10'm", "a*f'c", "'c", "f'"]) expect(definedPrime(no), no).toBe(null);
    const known = (text: string, before = "") => knownPrimes(text, (n) => n === "f′.c", before);
    expect(known("0.85*f'c*b")).toBe("0.85*f′.c*b");
    expect(known("f'cm + f 'c + 2 'c + g'c")).toBe("f'cm + f 'c + 2 'c + g'c");
    expect(known('"f\'c"')).toBe('"f\'c"');
    // a formula that was there already keeps its meaning
    expect(known("2*f'c + 1", "f'c + 1")).toBe("2*f'c + 1");
  });

  test("text from elsewhere, a word processor's apostrophe too", () => {
    expect(primesIn("f'c = 30 MPa")).toBe("f′.c = 30 MPa");
    expect(primesIn("f’c := 30 MPa")).toBe("f′.c := 30 MPa");
    expect(primesIn("M’ = V’*2 m")).toBe("M′ = V′*2 m");
    // asks for V in metres
    expect(primesIn("V'm =")).toBe("V'm =");
    expect(primesIn("V'm == 3")).toBe("V'm == 3");
    expect(piecesFromText("V’ = 5 kN", () => false)).toEqual([{ kind: "math", text: "V′ = 5 kN" }]);
  });

  test("LaTeX primes", () => {
    expect(latexToLinear("f'_c = 30")).toBe("f′.c := 30");
    expect(latexToLinear("V' = \\frac{q L}{2}")).toMatch(/^V′ := /);
    expect(latexToLinear("V_{Ed}'' + \\alpha^{\\prime}")).toBe("V.Ed″ + α′");
  });

  test("the name at the caret takes its primes", () => {
    expect(nameSpan("2*V′", 4)?.name).toBe("V′");
  });
});
