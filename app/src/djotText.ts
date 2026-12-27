// Text written as Djot that reads as the same text: what Djot would take for markup is escaped.
import { fieldSpans } from "./fields";

const DJOT_SPECIAL = /[\\*_[\]{}`~^$<>#|"]/g;

export function escapeText(t: string): string {
  // result fields (`{= M_Ed}`) are kept as typed: the engine finds them before Djot reads the text
  let out = "";
  let at = 0;
  for (const [a, b] of fieldSpans(t)) {
    out += t.slice(at, a).replace(DJOT_SPECIAL, "\\$&") + t.slice(a, b);
    at = b;
  }
  return out + t.slice(at).replace(DJOT_SPECIAL, "\\$&");
}

/** Marks where a line of a paragraph starts, for `literalStart`. */
export const LINE = "\u0001";

/**
 * Make literal what Djot would read as the start of another block (a list, a div, a rule) at
 * the start of each line: `text` is `LINE`-marked where a line begins, outside any link. Spaces
 * before the marker don't matter to Djot, so they are skipped. (`#`, `>`, `|`, `[`, `{`, `` ` ``,
 * `~`, `^` and `*` are always escaped, which covers headings, quotes, tables, footnotes and
 * fences.)
 */
export function literalStart(text: string): string {
  return text
    .split(LINE)
    .map((line) =>
      line
        .replace(
          /^(\s*)(\(?)(\d+|[a-zA-Z]|[ivxlcdmIVXLCDM]+)([.)])(?=\s|$)/,
          (_, sp, open, n, delim) => `${sp}${open ? "\\(" : ""}${n}\\${delim}`,
        )
        .replace(/^(\s*)([-+])(?=\s|$)/, "$1\\$2")
        .replace(/^(\s*):(?=:*(\s|$))/, "$1\\:")
        .replace(/^(\s*)-(?=(\s*-){2,}\s*(\n|$))/, "$1\\-"),
    )
    .join("");
}

/** One line of plain text as Djot: `1. Loads` stays those words, not a list with one item. */
export function literalText(line: string): string {
  return literalStart(LINE + escapeText(line));
}

/** A number that starts a title or a list as people type them (`1.`, `2.1.`), never math. */
export const TYPED_NUMBER = /^\d+(?:\.\d+)*\.$/;
