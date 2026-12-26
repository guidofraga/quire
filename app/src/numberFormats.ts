// The ways to write a cell's number that are offered (`formats.number`): patterns as spreadsheets
// have them. The engine reads them (crates/quire-eval/src/sheet/pattern.rs); what a pattern shows
// doesn't depend on the language of whoever opens the document, so the language only chooses which
// are offered.
import { decimalComma } from "./csv";
import { type Key, t } from "./i18n";

export interface NumberFormat {
  pattern: string;
  /** An example, as the pattern writes it. */
  sample: string;
}
export interface NumberFormats {
  name: Key;
  formats: NumberFormat[];
}

/** The money of a language's countries first; then what others trade in. */
const HOME: Record<string, string> = { pt: "R$ ", "pt-PT": "€", en: "$", "en-GB": "£", es: "€", "es-MX": "$" };

export function numberFormats(lang: string | undefined): NumberFormats[] {
  const comma = decimalComma(lang);
  const tag = lang || (typeof navigator === "undefined" ? "en" : navigator.language);
  const n = (whole: string, places: string) =>
    comma ? `${whole.replace(",", ".")}${places && `,${places}`}` : `${whole}${places && `.${places}`}`;
  const number = (whole: string, places: string, sample: [string, string], before = "", after = "") => ({
    pattern: `${before}${n(whole, places)}${after}`,
    sample: `${before}${n(...sample)}${after}`,
  });
  const money = (sign: string) =>
    // the euro goes after the number in most of the languages that have it
    sign === "€" && comma
      ? number("#,##0", "00", ["1,234", "50"], "", " €")
      : number("#,##0", "00", ["1,234", "50"], sign);
  const home = HOME[tag] ?? HOME[tag.split("-")[0]] ?? "$";
  const signs = [home, ...["R$ ", "US$ ", "€", "£"].filter((s) => s !== home && !(home === "$" && s === "US$ "))];
  const dates = [
    ["dd/mm/yyyy", "25/12/2026"],
    ["mm/dd/yyyy", "12/25/2026"],
    ["dd.mm.yyyy", "25.12.2026"],
    ["yyyy-mm-dd", "2026-12-25"],
  ].map(([pattern, sample]) => ({ pattern, sample }));
  // the month comes first in the United States alone
  if (/^en(-US)?$/.test(tag)) dates.unshift(...dates.splice(1, 1));
  return [
    {
      name: "number.number",
      formats: [
        number("0", "00", ["1234", "50"]),
        number("#,##0", "", ["1,234", ""]),
        number("#,##0", "00", ["1,234", "50"]),
      ],
    },
    { name: "number.currency", formats: signs.map(money) },
    {
      name: "number.percent",
      formats: [number("0", "", ["12", ""], "", "%"), number("0", "0", ["12", "5"], "", "%")],
    },
    { name: "number.scientific", formats: [{ pattern: "0.00E+00", sample: "1.23·10⁴" }] },
    { name: "number.date", formats: dates },
  ];
}

/**
 * Whether a formula gives a day, which reads as a number (46381) until its cell shows dates. A day and
 * a number of days is a day (`=A2+30`); between two days (`=A3-A2`) there is a number of them.
 */
export function givesDate(formula: string, isDay: (cell: string) => boolean = () => false): boolean {
  if (/^=\s*(DATE|EDATE|EOMONTH)\s*\(/i.test(formula) && closesAtEnd(formula)) return true;
  const cell = (ref: string) => isDay(ref.replace(/\$/g, "").toUpperCase());
  const ends = /^=\s*(?:MIN|MAX)\s*\(\s*(\$?[A-Z]{1,3}\$?\d+)\s*:\s*(\$?[A-Z]{1,3}\$?\d+)\s*\)\s*$/i.exec(formula);
  if (ends) return cell(ends[1]) && cell(ends[2]);
  if (!/^=[^+-]+(?:[+-][^+-]+)*$/.test(formula)) return false;
  let days = 0;
  for (const [, sign, term] of formula.slice(1).matchAll(/([+-]?)\s*([^+-]+)/g)) {
    const t = term.trim();
    if (/^\$?[A-Z]{1,3}\$?\d+$/i.test(t)) days += cell(t) ? (sign === "-" ? -1 : 1) : 0;
    else if (!/^(?:\d+(?:\.\d+)?|\p{L}[\p{L}\p{N}_.]*)$/u.test(t)) return false;
  }
  return days === 1;
}

/** `=DATE(…)` and nothing after it: `=DATE(…)-A1` is a number of days. */
function closesAtEnd(formula: string): boolean {
  let depth = 0;
  let quoted = false;
  for (const [i, c] of [...formula.trimEnd()].entries()) {
    if (c === '"') quoted = !quoted;
    if (quoted) continue;
    if (c === "(") depth++;
    if (c === ")" && --depth === 0) return i === formula.trimEnd().length - 1;
  }
  return false;
}

/** `dd/mm/yyyy`, `yyyy-mm-dd`: days, months and years, and no digits. */
export const isDatePattern = (pattern: string) => /^[dmya./ -]*[dmya][dmya./ -]*$/i.test(pattern);

export const dateFormat = (lang: string | undefined) =>
  numberFormats(lang).find((g) => g.name === "number.date")!.formats[0].pattern;

/** The name of a format in a list, with its example. */
export const formatLabel = (group: NumberFormats, f: NumberFormat) => `${t(group.name)}: ${f.sample}`;
