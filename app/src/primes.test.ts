import { describe, expect, test } from "vitest";
import { latexToLinear, piecesFromText } from "./clipboard";
import { nameSpan } from "./names";
import { endsInName, primesIn } from "./primes";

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

  test("LaTeX primes", () => {
    expect(latexToLinear("V' = \\frac{q L}{2}")).toMatch(/^V′ := /);
    expect(latexToLinear("V_{Ed}'' + \\alpha^{\\prime}")).toBe("V.Ed″ + α′");
  });

  test("the name at the caret takes its primes", () => {
    expect(nameSpan("2*V′", 4)?.name).toBe("V′");
  });
});
