// An apostrophe typed or pasted right after a name is a prime (`V'` is V′), unless a unit's name
// follows it: `V'm` is V in metres, as the engine reads it in a stored formula. In stored text
// `'` always marks a unit (docs/08-math-syntax.md §3.5), so this is settled before the text is kept.
import { isUnitChar } from "./mathLinear";

/** What can follow a unit's `'`: a unit's character, but no unit's name starts with a digit. */
export const startsUnit = (ch: string | null | undefined): boolean => isUnitChar(ch) && !/\p{N}/u.test(ch!);

const KEYWORDS = new Set(["and", "or", "not"]);

/** The name `text` ends in, or null: not a number (`10`, `1e5`), `'kN`, `#g`, `and` or a string. */
export function nameAtEnd(text: string): string | null {
  if ((text.replace(/\\./g, "").match(/"/g)?.length ?? 0) % 2) return null;
  const run = /[\p{L}\p{N}_∞…°′″‴.]*[\p{L}\p{N}_′″‴]$/u.exec(text);
  if (!run || /['#]/.test(text[run.index - 1] ?? "")) return null;
  // after a range's dots (`1..n`), and after a number in front (`2V`)
  const word = run[0]
    .slice(run[0].lastIndexOf("..") + 1)
    .replace(/^\.(?!\d)/, "")
    .replace(/^(?:\d+\.?\d*|\.\d+)(?:[eE]\d+)?/, "");
  return /^[\p{L}_∞…°]/u.test(word) && !KEYWORDS.has(word) ? word : null;
}

export const endsInName = (text: string): boolean => nameAtEnd(text) !== null;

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

/** The name `f'c` stands for where a name must be, or is one that is defined: f′ with the subscript c. */
export const primedName = (name: string, sub: string): string => `${withPrime(name)}.${sub}`;

/** `f'c` in front of `:=`, where no unit can be, as the name it defines (`f′.c`); null for anything else. */
export function definedPrime(left: string): string | null {
  const m = /^(\s*)([\p{L}_][\p{L}\p{N}_.′″‴]*) ?['’]([\p{L}_][\p{L}\p{N}_]*)(\s*\([^()]*\))?\s*$/u.exec(left);
  return m && `${m[1]}${primedName(m[2], m[3])}${m[4] ?? ""}`;
}

/**
 * Linear text with `f'c` as f′.c where the document defines that name: `V'm` is V in metres only
 * while there is no V′.m. What `before`, the text as it was, already had is left as it is.
 */
export function knownPrimes(text: string, defined: (name: string) => boolean, before = ""): string {
  if (!text.includes("'")) return text;
  const parts = text.split("'");
  let out = parts[0];
  for (const part of parts.slice(1)) {
    const sub = /^[\p{L}_][\p{L}\p{N}_]*/u.exec(part)?.[0];
    const name = sub ? nameAtEnd(out) : null;
    const known = !!name && !!sub && !before.includes(`${name}'${sub}`) && defined(primedName(name, sub));
    out = known ? `${withPrime(out)}.${part}` : `${out}'${part}`;
  }
  return out;
}

/** Linear text from elsewhere, its apostrophes after names as primes (`V' = 5 kN`, `f’c = 30 MPa`). */
export function primesIn(text: string): string {
  let out = "";
  const def = /^([^:=≔≡←]*?)(\s*(?::=|≔|≡|=(?!=)|←)\s*\S.*)$/su.exec(text);
  const left = def && definedPrime(def[1]);
  if (left) text = left + def[2];
  // a word processor's apostrophe is one too
  const chars = [...text.replace(/(?<=[\p{L}\p{N}_′″‴'])’/gu, "'")];
  chars.forEach((ch, k) => {
    out = ch === "'" && !startsUnit(chars[k + 1]) && endsInName(out) ? withPrime(out) : out + ch;
  });
  return out;
}
