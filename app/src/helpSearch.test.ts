import { describe, expect, it } from "vitest";
import { score } from "./commands";
import { fold } from "./fold";
import { helpRows } from "./HelpDialog";

const rows: [string, string][] = [
  ["sqrt, root(x, n)", "raízes e potências"],
  ["det, inverse", "matrizes"],
];

describe("searching without accents", () => {
  it("finds a command typed without its accents, and with them", () => {
    for (const q of ["configuracoes", "configurações", "CONFIGURAÇÕES"])
      expect(score("Configurações…", fold(q))).toBe(0);
    expect(score("Resolver uma equação", fold("equacao"))).toBe(1);
  });

  it("finds the help's rows by what is typed or what it says, words in any order", () => {
    expect(helpRows("Funções", rows, "raizes")).toEqual([rows[0]]);
    expect(helpRows("Funções", rows, "potencias SQRT")).toEqual([rows[0]]);
    expect(helpRows("Funções", rows, "funcoes")).toEqual(rows);
    expect(helpRows("Funções", rows, "funcoes matrizes")).toEqual([rows[1]]);
    expect(helpRows("Funções", rows, "")).toEqual(rows);
    expect(helpRows("Funções", rows, "nada disso")).toEqual([]);
  });
});
