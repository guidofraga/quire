// Unit, constant and quantity names in the interface's language (#11). The engine names them in
// English: a unit by its table name (`newton`, crates/quire-units/src/db.rs), a prefixed unit by
// its prefix and that name (`kilo` + `newton`), a compound by its parts (`newton per square
// millimetre`, `metre per second squared`), a constant by its title (crates/quire-eval/src/
// constants.rs), and what a unit measures by a quantity (`force`, `energy, moment`). A name is read
// back into those parts and said again with the language's own grammar ("milímetro cuadrado",
// "polegada quadrada"); a name it cannot read stays as the engine wrote it.
import { locale } from ".";
import { catalogsVersion } from "./loaded";

export interface UnitNames {
  /** Unit and constant names by their English name (`inch` → `pulgada`). */
  names: Record<string, string>;
  /** Units whose name is feminine (`inch`), for `square` and `cubic`. */
  feminine: string[];
  /** The SI prefixes by their English word (`kilo` → `quilo`). */
  prefixes: Record<string, string>;
  /** Units whose prefixed name accents the prefix (`kilómetro`, `quilômetro`): their translated names. */
  accented: string[];
  /** The accent a prefix's last vowel takes before them (`o` → `ó`). */
  accents: Record<string, string>;
  /** What units measure (`force` → `fuerza`). */
  quantities: Record<string, string>;
  /** The words that join a compound's parts; `{0}` is the unit. */
  grammar: {
    per: string;
    product: string;
    square: [masculine: string, feminine: string];
    cubic: [masculine: string, feminine: string];
    squared: string;
    cubed: string;
    fourth: string;
  };
  /**
   * How a unit's name is made plural when it is read aloud (`54 kilonewtons metro`): its first word
   * (before a space or a hyphen) takes the first ending in `endings` that fits, and the words in
   * `agree` that follow it agree with it. A name in `same` stays as it is.
   */
  plural: {
    endings: [ending: string, plural: string][];
    agree: string[];
    same: string[];
  };
}

/** The SI prefixes' English words, longest first so `deca` is not read as `deci`… (db.rs `PREFIXES`). */
export const PREFIX_WORDS = [
  "quetta",
  "quecto",
  "hecto",
  "centi",
  "milli",
  "micro",
  "femto",
  "zepto",
  "yocto",
  "ronna",
  "ronto",
  "yotta",
  "zetta",
  "deca",
  "giga",
  "mega",
  "kilo",
  "deci",
  "nano",
  "pico",
  "atto",
  "peta",
  "tera",
  "exa",
];

const files = import.meta.glob<{ default: UnitNames }>("./units/*.ts");
const loaded: Record<string, UnitNames> = {};
/** The unit-name catalogs by language tag, of the languages that have arrived (English is the engine's own and has none). */
export function unitCatalogs(): Record<string, UnitNames> {
  catalogsVersion();
  return loaded;
}

/** Fetches a language's unit names (a language with none has nothing to fetch). */
export async function loadUnitCatalog(tag: string): Promise<void> {
  const load = files[`./units/${tag}.ts`];
  if (!load || loaded[tag]) return;
  loaded[tag] = (await load()).default;
}

const fill = (pattern: string, unit: string) => pattern.replace("{0}", unit);

/** One unit's name, maybe prefixed (`kilonewton`), with whether it is feminine. */
function single(en: string, c: UnitNames): { text: string; feminine: boolean } | null {
  const own = c.names[en];
  if (own !== undefined) return { text: own, feminine: c.feminine.includes(en) };
  for (const p of PREFIX_WORDS) {
    if (!en.startsWith(p)) continue;
    const base = en.slice(p.length);
    const name = c.names[base];
    const prefix = c.prefixes[p];
    if (name === undefined || prefix === undefined) continue;
    let head = prefix;
    if (c.accented.includes(name)) {
      const last = head.at(-1) ?? "";
      head = head.slice(0, -1) + (c.accents[last] ?? last);
    }
    return { text: head + name, feminine: c.feminine.includes(base) };
  }
  return null;
}

/** A unit raised to a power: `square millimetre`, `second squared`, or a plain unit. */
function part(en: string, c: UnitNames): string | null {
  const g = c.grammar;
  const powered = (re: RegExp, say: (u: { text: string; feminine: boolean }) => string): string | null | undefined => {
    const m = en.match(re);
    if (!m) return undefined;
    const u = single(m[1], c);
    return u ? say(u) : null;
  };
  const tries = [
    powered(/^square (.+)$/, (u) => fill(g.square[u.feminine ? 1 : 0], u.text)),
    powered(/^cubic (.+)$/, (u) => fill(g.cubic[u.feminine ? 1 : 0], u.text)),
    powered(/^(.+) squared$/, (u) => fill(g.squared, u.text)),
    powered(/^(.+) cubed$/, (u) => fill(g.cubed, u.text)),
    powered(/^(.+) to the fourth power$/, (u) => fill(g.fourth, u.text)),
  ];
  for (const t of tries) if (typeof t === "string") return t;
  return single(en, c)?.text ?? null;
}

/** Units multiplied: `kilonewton metre`, read as the fewest parts that are each a unit. */
function product(en: string, c: UnitNames): string | null {
  const words = en.split(" ");
  // best[i]: the parts that say words[0..i), or null
  const best: (string[] | null)[] = [[]];
  for (let i = 1; i <= words.length; i++) {
    best[i] = null;
    for (let j = 0; j < i; j++) {
      const before = best[j];
      if (!before) continue;
      const p = part(words.slice(j, i).join(" "), c);
      if (p !== null && (!best[i] || before.length + 1 < best[i]!.length)) best[i] = [...before, p];
    }
  }
  return best[words.length]?.join(c.grammar.product) ?? null;
}

/** A unit's or constant's English name said with `c`, or null when it cannot be read. */
export function unitNameWith(en: string, c: UnitNames): string | null {
  const whole = product(en, c);
  if (whole !== null) return whole;
  // a compound: the first " per " that splits it into two readable sides
  const pieces = en.split(" per ");
  for (let i = 1; i < pieces.length; i++) {
    const num = product(pieces.slice(0, i).join(" per "), c);
    const den = num === null ? null : product(pieces.slice(i).join(" per "), c);
    if (num !== null && den !== null) return `${num}${c.grammar.per}${den}`;
  }
  return null;
}

/** What a unit or constant is called (`newton per square millimetre`) in language `loc`. */
export function unitNameIn(en: string, loc: string): string {
  const c = unitCatalogs()[loc];
  return c ? (unitNameWith(en, c) ?? en) : en;
}

/** What a unit or constant is called, in the interface's language. */
export const unitName = (en: string): string => unitNameIn(en, locale());

/** What a unit measures (`energy, moment`) in language `loc`. */
export function quantityIn(en: string, loc: string): string {
  const c = unitCatalogs()[loc];
  if (!c) return en;
  return en
    .split(", ")
    .map((q) => c.quantities[q] ?? q)
    .join(", ");
}

/** What a unit measures, in the interface's language. */
export const quantityName = (en: string): string => quantityIn(en, locale());

/** A unit's name, as `unitNameWith` says it, made plural with `c`'s rules (`metro cuadrado` → `metros cuadrados`). */
export function pluralWith(name: string, c: UnitNames): string {
  const { endings, agree, same } = c.plural;
  if (same.some((w) => name === w || name.endsWith(w))) return name;
  const word = (w: string) => {
    const [ending, plural] = endings.find(([e]) => w.endsWith(e)) ?? ["", ""];
    return w.slice(0, w.length - ending.length) + plural;
  };
  const [first, ...rest] = name.split(/(?=[ -])/);
  return [word(first), ...rest.map((w) => (agree.includes(w.slice(1)) ? w[0] + word(w.slice(1)) : w))].join("");
}
