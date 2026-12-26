// The engine's messages in the interface's language (#11). The engine (crates/) writes its errors
// in English, from format strings such as "cannot {verb} {1} and {2}"; engine/en.ts lists those
// templates, and engine/<tag>.ts translates them. A message is read back against the templates,
// the template that fits with the most fixed words wins, and the values it took in are translated
// the same way when they are themselves phrases ("add", "a length (m)") or messages ("constraint 2:
// …" wraps one); names, numbers and units stay as they are. A message no template fits stays English.
import { locale } from ".";
import { catalogsVersion } from "./loaded";
import english from "./engine/en";

export type EngineKey = (typeof english)[number];
/** A language's engine messages, by English template: a template left out stays English. */
export type EngineTranslation = Partial<Record<EngineKey, string>>;

const files = import.meta.glob<{ default: EngineTranslation }>(["./engine/*.ts", "!./engine/en.ts"]);
const loaded: Record<string, EngineTranslation> = {};
/** The engine catalogs by language tag, of the languages that have arrived (English, the templates themselves, is not among them). */
export function engineCatalogs(): Record<string, EngineTranslation> {
  catalogsVersion();
  return loaded;
}

/** Fetches a language's engine messages (a language with none has nothing to fetch). */
export async function loadEngineCatalog(tag: string): Promise<void> {
  const load = files[`./engine/${tag}.ts`];
  if (tag === "en" || !load || loaded[tag]) return;
  loaded[tag] = (await load()).default;
}

interface Template {
  key: EngineKey;
  /** A quick test: does the message have the template's fixed words, in order? */
  re: RegExp;
  /** The fixed words between the placeholders: one more than `slots`. */
  words: string[];
  /** The placeholders, in order (a name may come twice: `{name}(…) … {name}(…)`). */
  slots: string[];
  /** How many characters of the template are fixed words, for choosing the best fit. */
  fixed: number;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function compile(key: EngineKey): Template {
  const pieces = key.split(/\{(\w+)\}/);
  const words = pieces.filter((_, i) => i % 2 === 0);
  const slots = pieces.filter((_, i) => i % 2 === 1);
  const re = new RegExp(`^${words.map(escape).join("(.*?)")}$`, "s");
  return { key, re, words, slots, fixed: words.join("").length };
}

const exact = new Set<string>(english.filter((k) => !/\{\w+\}/.test(k)));
const templates: Template[] = english
  .filter((k) => /\{\w+\}/.test(k))
  .map(compile)
  .sort((a, b) => b.fixed - a.fixed);

/**
 * The ways `text` splits into `t`'s fixed words and the values between them, each as the values by
 * placeholder; at most `limit` of them. "cannot {verb} {1} and {2}" splits "cannot integrate between
 * a and b" both after "integrate" and after "between".
 */
function splits(text: string, t: Template, limit = 64): Record<string, string>[] {
  const out: Record<string, string>[] = [];
  if (!t.re.test(text)) return out;
  const walk = (k: number, at: number, values: Record<string, string>) => {
    if (out.length >= limit) return;
    const next = t.words[k + 1];
    const last = k === t.slots.length - 1;
    for (let end = at; end <= text.length; end++) {
      if (last ? end + next.length !== text.length || !text.endsWith(next) : !text.startsWith(next, end)) continue;
      const name = t.slots[k];
      const value = text.slice(at, end);
      if (name in values && values[name] !== value) continue;
      const v = { ...values, [name]: value };
      if (last) out.push(v);
      else walk(k + 1, end + next.length, v);
      if (last) break;
    }
  };
  walk(0, t.words[0].length, {});
  return out;
}

const knownMemo = new Map<string, number>();

/** How many characters of `text` are the catalogs' own words, counting the phrases inside it too. */
function known(text: string, depth: number): number {
  if (exact.has(text)) return text.length;
  let n = knownMemo.get(text);
  if (n !== undefined) return n;
  n = 0;
  if (depth < 8)
    for (const t of templates) {
      const [first] = splits(text, t, 1);
      if (!first) continue;
      n = t.fixed + Object.values(first).reduce((sum, v) => sum + known(v, depth + 1), 0);
      break;
    }
  if (knownMemo.size > 5000) knownMemo.clear();
  knownMemo.set(text, n);
  return n;
}

/** `text` in `catalog`'s words; as it is when no template fits it. */
function translate(text: string, catalog: EngineTranslation, memo: Map<string, string>, depth: number): string {
  const cached = memo.get(text);
  if (cached !== undefined) return cached;
  let out = text;
  if (exact.has(text)) out = catalog[text as EngineKey] ?? text;
  else if (depth < 8) {
    for (const t of templates) {
      const ways = splits(text, t);
      if (!ways.length) continue;
      // the split whose values the catalogs know most of: "integrate between" | "a time (s)", not
      // "integrate" | "between a time (s)"
      const score = (v: Record<string, string>) => Object.values(v).reduce((n, x) => n + known(x, depth), 0);
      const best = ways.reduce((a, b) => (score(b) > score(a) ? b : a));
      const values = Object.fromEntries(
        Object.entries(best).map(([name, v]) => [name, translate(v, catalog, memo, depth + 1)]),
      );
      out = (catalog[t.key] ?? t.key).replace(/\{(\w+)\}/g, (whole, name: string) => values[name] ?? whole);
      break;
    }
  }
  memo.set(text, out);
  return out;
}

const memos = new Map<string, Map<string, string>>();

/**
 * An engine message (an error the engine gave, as in a view's `error`) in the interface's
 * language. Reactive like `t()`: read where it is shown, it follows the language.
 */
export function engineText(message: string): string;
export function engineText(message: string | undefined | null): string | undefined;
export function engineText(message: string | undefined | null): string | undefined {
  if (!message) return message ?? undefined;
  return engineTextIn(message, locale());
}

/** `an area (m^2)` as `an area (m²)`: the unit of a quantity as it is read; what is to be typed stays as it is. */
export const raisedUnits = (message: string) =>
  message.replace(
    /([a-z] )\(((?:[\p{L}°%'·*/^\d-]|\([\p{L}°%'·*/^\d-]+\))+)\)/gu,
    (all, before: string, unit: string) =>
      /[*^]/.test(unit) && /^['\p{L}°%]/u.test(unit) ? `${before}(${prettyUnit(unit)})` : all,
  );
const prettyUnit = (unit: string) =>
  unit
    .replace(/'/g, "")
    .replace(/\^\(?(-?\d+)\)?/g, (_, e: string) => [...e].map((c) => "⁰¹²³⁴⁵⁶⁷⁸⁹"[Number(c)] ?? "⁻").join(""))
    .replace(/\*/g, "·");

/** `message` in the language `loc`, whatever the interface's language is. */
export function engineTextIn(message: string, loc: string): string {
  message = raisedUnits(message);
  const catalog = engineCatalogs()[loc];
  if (!catalog) return message;
  let memo = memos.get(loc);
  if (!memo) memos.set(loc, (memo = new Map()));
  if (memo.size > 5000) memo.clear();
  return translate(message, catalog, memo, 0);
}

/** `message` in `catalog`'s words (for tests); `null` for English, to see which template fits. */
export function engineTranslate(message: string, catalog: EngineTranslation): string {
  return translate(message, catalog, new Map(), 0);
}

/** The English template `message` was written from, or `undefined` when none fits. */
export function engineTemplate(message: string): EngineKey | undefined {
  if (exact.has(message)) return message as EngineKey;
  return templates.find((t) => splits(message, t, 1).length)?.key;
}
