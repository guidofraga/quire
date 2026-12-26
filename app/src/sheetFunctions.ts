// What is offered while a table's formula is typed (`=SU` → SUM): the functions people write most,
// also by the names a spreadsheet in Portuguese or Spanish gives them, and where a reference goes.
// The engine has more of them (crates/quire-eval/src/sheet/functions.rs).
import type { Key } from "./i18n";

export interface SheetFunction {
  name: string;
  about: Key;
  /** Its names in other languages' spreadsheets. */
  also: string[];
}

const f = (name: string, also = "") => ({
  name,
  about: `sheetFn.${name}` as Key,
  also: also.split(" ").filter(Boolean),
});

export const SHEET_FUNCTIONS: SheetFunction[] = [
  f("SUM", "SOMA SUMA"),
  f("AVERAGE", "MÉDIA PROMEDIO"),
  f("MIN", "MÍNIMO"),
  f("MAX", "MÁXIMO"),
  f("COUNT", "CONT.NÚM CONTAR"),
  f("COUNTA", "CONT.VALORES CONTARA"),
  f("IF", "SE SI"),
  f("IFS", "SES"),
  f("IFERROR", "SEERRO SI.ERROR"),
  f("AND", "E Y"),
  f("OR", "OU O"),
  f("NOT", "NÃO NO"),
  f("SUMIF", "SOMASE SUMAR.SI"),
  f("SUMIFS", "SOMASES SUMAR.SI.CONJUNTO"),
  f("COUNTIF", "CONT.SE CONTAR.SI"),
  f("COUNTIFS", "CONT.SES CONTAR.SI.CONJUNTO"),
  f("AVERAGEIF", "MÉDIASE PROMEDIO.SI"),
  f("SUMPRODUCT", "SOMARPRODUTO SUMAPRODUCTO"),
  f("PRODUCT", "PRODUTO PRODUCTO"),
  f("MEDIAN", "MED MEDIANA"),
  f("STDEV", "DESVPAD DESVEST"),
  f("VAR"),
  f("LARGE", "MAIOR K.ESIMO.MAYOR"),
  f("SMALL", "MENOR K.ESIMO.MENOR"),
  f("RANK", "ORDEM JERARQUIA"),
  f("ROUND", "ARRED REDONDEAR"),
  f("ROUNDUP", "ARREDONDAR.PARA.CIMA REDONDEAR.MAS"),
  f("ROUNDDOWN", "ARREDONDAR.PARA.BAIXO REDONDEAR.MENOS"),
  f("CEILING", "TETO MULTIPLO.SUPERIOR"),
  f("ABS"),
  f("SQRT", "RAIZ"),
  f("MOD", "RESIDUO"),
  f("VLOOKUP", "PROCV BUSCARV"),
  f("HLOOKUP", "PROCH BUSCARH"),
  f("XLOOKUP", "PROCX BUSCARX"),
  f("INDEX", "ÍNDICE INDICE"),
  f("MATCH", "CORRESP COINCIDIR"),
  f("DATE", "DATA FECHA"),
  f("YEAR", "ANO AÑO"),
  f("MONTH", "MÊS MES"),
  f("DAY", "DIA"),
  f("EDATE", "DATAM FECHA.MES"),
  f("TEXT", "TEXTO"),
  f("CONCAT", "CONCATENAR"),
];

const bare = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toUpperCase();
const NAME = String.raw`[\p{L}][\p{L}\p{N}_.]*`;

/** Cut out what is in quotes, keeping the length: `"a(b"` holds no name and no place for one. */
const unquoted = (text: string) => text.replace(/"(?:[^"]|"")*("|$)/g, (s) => '"'.repeat(s.length));

/** The name being typed at the end of `before`, a formula up to the caret; null where there is none. */
export function nameTyped(before: string): string | null {
  if (!before.trimStart().startsWith("=")) return null;
  const m = new RegExp(String.raw`(?:^|[^\p{L}\p{N}_.$!'"])(${NAME})$`, "u").exec(unquoted(before));
  return m ? m[1] : null;
}

/** The functions a prefix may be the start of: by their own name first, then by another language's. */
export function functionsFor(prefix: string): SheetFunction[] {
  const p = bare(prefix);
  if (!p) return [];
  const own = SHEET_FUNCTIONS.filter((x) => x.name.startsWith(p));
  const also = SHEET_FUNCTIONS.filter((x) => !own.includes(x) && x.also.some((a) => bare(a).startsWith(p)));
  // `SE(` is IF: a name written whole comes first
  const whole = (x: SheetFunction) => x.name === p || x.also.some((a) => bare(a) === p);
  return [...own, ...also].sort((a, b) => Number(whole(b)) - Number(whole(a)));
}

/** `=SOMA(B2:B4)` as `=SUM(B2:B4)`; a function the document defines (`known`) keeps its name. */
export function withOwnNames(formula: string, known: (name: string) => boolean): string {
  if (!formula.trimStart().startsWith("=")) return formula;
  return formula
    .split(/("(?:[^"]|"")*")/)
    .map((part, i) =>
      i % 2
        ? part
        : part.replace(new RegExp(String.raw`${NAME}(?=\s*\()`, "gu"), (name, at: number) => {
            if (known(name) || (at > 0 && /[\p{L}\p{N}_.!]/u.test(part[at - 1]))) return name;
            const p = bare(name);
            if (SHEET_FUNCTIONS.some((x) => x.name === p)) return name;
            return SHEET_FUNCTIONS.find((x) => x.also.some((a) => bare(a) === p))?.name ?? name;
          }),
    )
    .join("");
}

/** `=SUM(B2:B4` as `=SUM(B2:B4)`: the brackets left open at the end are closed, as spreadsheets do. */
export function withClosed(formula: string): string {
  if (!formula.trimStart().startsWith("=")) return formula;
  const bare = unquoted(formula);
  // a text left open would take the brackets in
  if ((formula.match(/"/g)?.length ?? 0) % 2) return formula;
  const open: string[] = [];
  for (const ch of bare) {
    if (ch === "(") open.push(")");
    else if (ch === "[") open.push("]");
    else if ((ch === ")" || ch === "]") && open.pop() !== ch) return formula;
  }
  // `=SUM(` and `=2*(3+` still miss something: the error says so
  if (!open.length || /[(,;:+\-*/^<>&=[]\s*$/.test(bare)) return formula;
  return formula.trimEnd() + open.reverse().join("");
}

/** Whether a cell's reference goes next, at the end of `before`: after `=`, an operator, `(` or a comma. */
export const refGoesAt = (before: string) =>
  before.trimStart().startsWith("=") && /[=(,;:+\-*/^<>&]\s*$/.test(before) && !/"/.test(unquoted(before).slice(-1));
