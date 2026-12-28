import { expect, test } from "vitest";
import { readLine, readOptions } from "./ChoiceSource";

test("a line gives the name, and what was already typed for it", () => {
  expect(readLine("")).toEqual({ name: "", given: "" });
  expect(readLine("k")).toEqual({ name: "k", given: "" });
  expect(readLine("k := ?")).toEqual({ name: "k", given: "" });
  expect(readLine("f_y := 235 MPa")).toEqual({ name: "f_y", given: "235 MPa" });
});

test("a line that is not a definition of one name can't be a choice", () => {
  expect(readLine("f(x) := x^2")).toBeNull();
  expect(readLine("a + b")).toBeNull();
});

test("options are split at ; and lines, and keep their units", () => {
  expect(readOptions(" 10 mm; 12 mm ;;\n16 mm")).toEqual(["10 mm", "12 mm", "16 mm"]);
  expect(readOptions("12,5 mm; −2,5 kN; 12.5 mm")).toEqual(["12.5 mm", "−2.5 kN", "12.5 mm"]);
});

test("a word is a text; a name defined above, a text in quotes and a vector stay as typed", () => {
  expect(readOptions('S235; "S355"; d', new Set(["d"]))).toEqual(['"S235"', '"S355"', "d"]);
  expect(readOptions("pi; [1,5; 2]")[0]).toBe("pi");
});

test("a comma that may part thousands is not guessed at", () => {
  expect(readOptions("1,500 mm; 0,125 mm; 1,25 m; 1234,567 mm")).toEqual([
    "1,500 mm",
    "0.125 mm",
    "1.25 m",
    "1234.567 mm",
  ]);
});
