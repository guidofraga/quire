// An apostrophe typed or pasted right after a name is a prime (`V'` is V′), unless a unit's name
// follows it: `V'm` is V in metres, as the engine reads it in a stored formula. In stored text
// `'` always marks a unit (docs/08-math-syntax.md §3.5), so this is settled before the text is kept.
import { isUnitChar } from "./mathLinear";

/** What can follow a unit's `'`: a unit's character, but no unit's name starts with a digit. */
export const startsUnit = (ch: string | null | undefined): boolean => isUnitChar(ch) && !/\p{N}/u.test(ch!);

const KEYWORDS = new Set(["and", "or", "not"]);

/** Whether `text` ends in a name: not in a number (`10`, `1e5`), `'kN`, `#g`, `and` or a string. */
export function endsInName(text: string): boolean {
  if ((text.replace(/\\./g, "").match(/"/g)?.length ?? 0) % 2) return false;
  const run = /[\p{L}\p{N}_∞…°′″‴.]*[\p{L}\p{N}_′″‴]$/u.exec(text);
  if (!run || /['#]/.test(text[run.index - 1] ?? "")) return false;
  // after a range's dots (`1..n`), and after a number in front (`2V`)
  const word = run[0]
    .slice(run[0].lastIndexOf("..") + 1)
    .replace(/^\.(?!\d)/, "")
    .replace(/^(?:\d+\.?\d*|\.\d+)(?:[eE]\d+)?/, "");
  return /^[\p{L}_∞…°]/u.test(word) && !KEYWORDS.has(word);
}

const MORE: Record<string, string> = { "′": "″", "″": "‴" };
const LESS: Record<string, string> = { "″": "′", "‴": "″" };

/** One more prime after `prev`: what goes in place of it when it is ′ or ″ (`″`, `‴`), else null. */
export const nextPrime = (prev: string | null | undefined): string | null => MORE[prev ?? ""] ?? null;
/** `prime` with the last apostrophe taken back: ″ is ′ again, and of ′ nothing is left. */
export const lessPrime = (prime: string): string => LESS[prime] ?? "";

/** `text` with one more prime at its end. */
export function withPrime(text: string): string {
  const more = nextPrime(text.at(-1));
  return more ? text.slice(0, -1) + more : `${text}′`;
}

/** Linear text from elsewhere, its apostrophes after names as primes (`V' = 5 kN`). */
export function primesIn(text: string): string {
  let out = "";
  const chars = [...text];
  chars.forEach((ch, k) => {
    out = ch === "'" && !startsUnit(chars[k + 1]) && endsInName(out) ? withPrime(out) : out + ch;
  });
  return out;
}
