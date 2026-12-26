import { describe, expect, it } from "vitest";
import { functionsFor, nameTyped, refGoesAt, withClosed, withOwnNames } from "./sheetFunctions";

describe("typing a table's formula", () => {
  it("finds the name at the caret", () => {
    expect(nameTyped("=su")).toBe("su");
    expect(nameTyped("=2*MÉ")).toBe("MÉ");
    expect(nameTyped("=IF(B2>1, su")).toBe("su");
    for (const t of ["su", "=", "=12", "=SUM(", '="su', "=$B", "=loads!B"]) expect(nameTyped(t), t).toBeNull();
  });
  it("offers functions by their names in any of the languages", () => {
    const names = (p: string) => functionsFor(p).map((x) => x.name);
    expect(names("su")[0]).toBe("SUM");
    expect(names("som")).toContain("SUM");
    expect(names("med")).toContain("AVERAGE");
    expect(names("se")[0]).toBe("IF");
    expect(names("procv")).toEqual(["VLOOKUP"]);
    expect(names("zz")).toEqual([]);
  });
  it("writes other languages' names as its own", () => {
    const no = () => false;
    expect(withOwnNames("=SOMA(B2:B4)/média(C2:C4)", no)).toBe("=SUM(B2:B4)/AVERAGE(C2:C4)");
    expect(withOwnNames('=SE(A1="SOMA(x)"; 1; 2)', no)).toBe('=IF(A1="SOMA(x)"; 1; 2)');
    expect(withOwnNames("=sum(B2)+f(3)", no)).toBe("=sum(B2)+f(3)");
    expect(withOwnNames("=SOMA(B2)", (n) => n === "SOMA")).toBe("=SOMA(B2)");
    expect(withOwnNames("SOMA(B2)", no)).toBe("SOMA(B2)");
  });
  it("closes the brackets left open at the end", () => {
    expect(withClosed("=SUM(B2:B4")).toBe("=SUM(B2:B4)");
    expect(withClosed("=ROUND(SUM(B2:B4)/(2+1")).toBe("=ROUND(SUM(B2:B4)/(2+1))");
    expect(withClosed('=IF(A1=")"; 1; 2')).toBe('=IF(A1=")"; 1; 2)');
    for (const same of ["=SUM(", "=SUM(B2,", "=SUM(B2)", "=B2)", '=CONCAT("a', "(a", "=2*(3+"])
      expect(withClosed(same), same).toBe(same);
  });
  it("knows where a reference goes", () => {
    for (const t of ["=", "=SUM(", "=B2+", "=IF(B2>", "=SUM(B2, ", "=B2:"]) expect(refGoesAt(t), t).toBe(true);
    for (const t of ["", "a+", "=B2", "=SUM(B2)", "=2", '="a+', '="a"']) expect(refGoesAt(t), t).toBe(false);
  });
});
