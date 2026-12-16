// Math in words, for screen readers: `M := q*L^2/8 =` reads "M is defined as q times
// L squared over 8, equals 54 kilonewton metres". The rendered MathML is hidden from
// assistive technology and this is read instead, so every engine reads it the same way.
//
// The words are the interface's language (#11): each phrase is a message (`speech.*` in
// i18n/locales) with the parts put in, so a language orders them its own way ("x al cuadrado",
// "integral de f d x desde 0 hasta 1"). Unit names come from i18n/units.ts.
import { type Key, locale, t } from "./i18n";
import { pluralWith, unitCatalogs, unitNameWith } from "./i18n/units";
import type { BinaryOp, CmpOp, Expr } from "./types";

const GREEK: Record<string, string> = {
  α: "alpha",
  β: "beta",
  γ: "gamma",
  δ: "delta",
  ε: "epsilon",
  ϵ: "epsilon",
  ζ: "zeta",
  η: "eta",
  θ: "theta",
  ϑ: "theta",
  ι: "iota",
  κ: "kappa",
  λ: "lambda",
  μ: "mu",
  ν: "nu",
  ξ: "xi",
  ο: "omicron",
  π: "pi",
  ρ: "rho",
  σ: "sigma",
  ς: "sigma",
  τ: "tau",
  υ: "upsilon",
  φ: "phi",
  ϕ: "phi",
  χ: "chi",
  ψ: "psi",
  ω: "omega",
};

const greek = (ch: string) => t(`speech.greek.${GREEK[ch]}` as Key);

/** `σ.max` → "sigma max", `Δ` → "capital delta", `ħ` → "h bar". */
export function spokenName(name: string): string {
  const word = (s: string) =>
    [...s]
      .map((ch) => {
        if (GREEK[ch]) return ` ${greek(ch)} `;
        const lower = ch.toLowerCase();
        if (lower !== ch && GREEK[lower]) return ` ${t("speech.capital", { letter: greek(lower) })} `;
        if (ch === "ħ") return ` ${t("speech.hBar")} `;
        if (ch === "_" || ch === ".") return " ";
        return ch;
      })
      .join("")
      .replace(/\s+/g, " ")
      .trim();
  return word(name);
}

// ---------------------------------------------------------------------------
// Units
// ---------------------------------------------------------------------------

/** Whole unit names in English: symbol → [singular, plural]. */
const UNIT_WORDS: Record<string, [string, string]> = {
  in: ["inch", "inches"],
  ft: ["foot", "feet"],
  yd: ["yard", "yards"],
  mi: ["mile", "miles"],
  lb: ["pound", "pounds"],
  lbf: ["pound-force", "pounds-force"],
  kip: ["kip", "kips"],
  ksi: ["ksi", "ksi"],
  psi: ["psi", "psi"],
  kgf: ["kilogram-force", "kilograms-force"],
  tf: ["tonne-force", "tonnes-force"],
  tonnef: ["tonne-force", "tonnes-force"],
  min: ["minute", "minutes"],
  h: ["hour", "hours"],
  d: ["day", "days"],
  deg: ["degree", "degrees"],
  "°": ["degree", "degrees"],
  "°C": ["degree Celsius", "degrees Celsius"],
  "°F": ["degree Fahrenheit", "degrees Fahrenheit"],
  "Δ°C": ["degree Celsius difference", "degrees Celsius difference"],
  rad: ["radian", "radians"],
  mol: ["mole", "moles"],
  bar: ["bar", "bar"],
  atm: ["atmosphere", "atmospheres"],
  ha: ["hectare", "hectares"],
  "%": ["percent", "percent"],
};

/** Units that take SI prefixes: symbol → [singular, plural]. */
const SI_BASE: Record<string, [string, string]> = {
  m: ["metre", "metres"],
  g: ["gram", "grams"],
  s: ["second", "seconds"],
  t: ["tonne", "tonnes"],
  N: ["newton", "newtons"],
  Pa: ["pascal", "pascals"],
  J: ["joule", "joules"],
  W: ["watt", "watts"],
  Hz: ["hertz", "hertz"],
  V: ["volt", "volts"],
  A: ["ampere", "amperes"],
  Ω: ["ohm", "ohms"],
  K: ["kelvin", "kelvin"],
  L: ["litre", "litres"],
  l: ["litre", "litres"],
  C: ["coulomb", "coulombs"],
  F: ["farad", "farads"],
  Wh: ["watt hour", "watt hours"],
  cd: ["candela", "candelas"],
};

const PREFIX: Record<string, string> = {
  G: "giga",
  M: "mega",
  k: "kilo",
  h: "hecto",
  da: "deca",
  d: "deci",
  c: "centi",
  m: "milli",
  μ: "micro",
  µ: "micro",
  u: "micro",
  n: "nano",
  p: "pico",
  T: "tera",
};

/** `kN` → "kilonewton(s)" in English; an unknown symbol is read as it is. */
function englishWord(symbol: string, plural = false): string {
  const pick = (w: [string, string]) => w[plural ? 1 : 0];
  if (UNIT_WORDS[symbol]) return pick(UNIT_WORDS[symbol]);
  if (SI_BASE[symbol]) return pick(SI_BASE[symbol]);
  for (const [p, word] of Object.entries(PREFIX)) {
    if (symbol.length > p.length && symbol.startsWith(p) && SI_BASE[symbol.slice(p.length)]) {
      return word + pick(SI_BASE[symbol.slice(p.length)]);
    }
  }
  return symbol;
}

/** The engine's names (i18n/units.ts reads those) where they differ from the words above. */
const ENGINE_NAME: Record<string, string> = {
  "Δ°C": "degree Celsius (difference)",
  atm: "standard atmosphere",
};

/**
 * `kN` → "kilonewton(s)" in the interface's language; an unknown symbol is read as it is. Another
 * language says the engine's English name with its own grammar and makes it plural by its own
 * rules: "kilonewtons", "pulgadas cuadradas".
 */
export function unitWord(symbol: string, plural = false): string {
  const c = unitCatalogs()[locale()];
  if (!c) return englishWord(symbol, plural);
  const en = ENGINE_NAME[symbol] ?? englishWord(symbol);
  const name = unitNameWith(en, c);
  if (name === null) return symbol;
  return plural ? pluralWith(name, c) : name;
}

/**
 * Which unit of `kN·m` is plural: English says the last (54 kilonewton metres), Spanish and
 * Portuguese the first, the head of the name (54 kilonewtons metro).
 */
const pluralFirst = () => !!unitCatalogs()[locale()];

// ---------------------------------------------------------------------------
// Expressions
// ---------------------------------------------------------------------------

const CMP: Record<CmpOp, Key> = {
  Eq: "speech.eq",
  Ne: "speech.ne",
  Lt: "speech.lt",
  Le: "speech.le",
  Gt: "speech.gt",
  Ge: "speech.ge",
};

const BIN: Partial<Record<BinaryOp, Key>> = {
  Add: "speech.plus",
  Sub: "speech.minus",
  PlusMinus: "speech.plusMinus",
  Mod: "speech.mod",
  And: "speech.and",
  Or: "speech.or",
};

const UNARY: Record<string, Key> = {
  Neg: "speech.minus",
  Pos: "speech.plus",
  PlusMinus: "speech.plusMinus",
  Not: "speech.not",
};

interface Ctx {
  units: ReadonlySet<string>;
  constants: ReadonlySet<string>;
}

const unparen = (e: Expr): Expr => (e.t === "Paren" ? e.c : e);

function isUnit(e: Expr, cx: Ctx): boolean {
  return e.t === "Unit" || (e.t === "Ident" && cx.units.has(e.c));
}

/** Units alone: `kN*m`, `m/s^2`. */
function unitsOnly(e: Expr, cx: Ctx): boolean {
  if (isUnit(e, cx)) return true;
  if (e.t === "Paren") return unitsOnly(e.c, cx);
  if (e.t !== "Binary") return false;
  const [op, a, b] = e.c;
  if (op === "Pow") return unitsOnly(a, cx) && (b.t === "Num" || (b.t === "Unary" && b.c[1].t === "Num"));
  return (op === "Mul" || op === "Juxt" || op === "Div") && unitsOnly(a, cx) && unitsOnly(b, cx);
}

/** A number, maybe with units: `5`, `12 kN`. */
function quantity(e: Expr, cx: Ctx): boolean {
  if (e.t === "Num") return true;
  return e.t === "Binary" && (e.c[0] === "Mul" || e.c[0] === "Juxt") && e.c[1].t === "Num" && unitsOnly(e.c[2], cx);
}

/** `x` raised to `b`: "x squared", "x to the power n". */
function power(x: string, b: Expr, cx: Ctx): string {
  const n = unparen(b);
  if (n.t === "Num" && n.c === "2") return t("speech.squared", { x });
  if (n.t === "Num" && n.c === "3") return t("speech.cubed", { x });
  return t("speech.power", { x, n: say(n, cx) });
}

/** Units in words; `plural` makes a unit of the numerator plural (54 kilonewton metres). */
function sayUnits(e: Expr, cx: Ctx, plural: boolean): string {
  switch (e.t) {
    case "Unit":
    case "Ident":
      return unitWord(e.c, plural);
    case "Paren":
      return sayUnits(e.c, cx, plural);
    case "Binary": {
      const [op, a, b] = e.c;
      if (op === "Pow") {
        const n = unparen(b);
        if (n.t === "Unary" && n.c[0] === "Neg") {
          const unit = sayUnits(a, cx, false);
          return t("speech.perUnit", {
            unit: n.c[1].t === "Num" && n.c[1].c === "1" ? unit : power(unit, n.c[1], cx),
          });
        }
        return power(sayUnits(a, cx, plural), b, cx);
      }
      if (op === "Div") return t("speech.per", { a: sayUnits(a, cx, plural), b: sayUnits(b, cx, false) });
      const first = pluralFirst();
      return `${sayUnits(a, cx, first && plural)} ${sayUnits(b, cx, !first && plural)}`;
    }
    default:
      return say(e, cx);
  }
}

const isOne = (s: string) => /^[+-]?1(\.0*)?$/.test(s);

function sayNum(n: string): string {
  // 1.5*10^3 and 1.5e3 read as numbers, not letters
  const abs = n.replace(/^-/, "");
  const m = abs.match(/^(.*)e([+-]?\d+)$/i);
  const said = m ? t("speech.scientific", { x: m[1], n: m[2] }) : abs;
  return abs === n ? said : `${t("speech.minus")} ${said}`;
}

function binary(op: BinaryOp, a: Expr, b: Expr, cx: Ctx): string {
  switch (op) {
    case "Mul":
    case "Juxt":
      // a quantity: 54 kilonewton metres, also when written (54 kN)·m
      if (
        unitsOnly(b, cx) &&
        a.t === "Binary" &&
        (a.c[0] === "Mul" || a.c[0] === "Juxt") &&
        a.c[1].t === "Num" &&
        unitsOnly(a.c[2], cx)
      )
        return binary("Juxt", a.c[1], { t: "Binary", c: ["Mul", a.c[2], b] }, cx);
      if (unitsOnly(b, cx) && !unitsOnly(a, cx))
        return `${say(a, cx)} ${sayUnits(b, cx, !(a.t === "Num" && isOne(a.c)))}`;
      if (op === "Juxt") return `${say(a, cx)} ${say(b, cx)}`;
      return t("speech.times", { a: say(a, cx), b: say(b, cx) });
    case "Div":
      if (unitsOnly(a, cx) && unitsOnly(b, cx)) return sayUnits({ t: "Binary", c: [op, a, b] }, cx, true);
      // 12 kN/m, 9.81 m/s^2: "per", not a fraction
      if (unitsOnly(b, cx) && quantity(a, cx)) return t("speech.per", { a: say(a, cx), b: sayUnits(b, cx, false) });
      return t("speech.over", { a: say(a, cx), b: say(b, cx) });
    case "Pow":
      return power(say(a, cx), b, cx);
    default:
      return `${say(a, cx)} ${BIN[op] ? t(BIN[op]) : op} ${say(b, cx)}`;
  }
}

function call(name: string, args: Expr[], cx: Ctx): string {
  // SMath's program constructs, read as the steps they are
  if (name === "block")
    return t("speech.block", {
      steps: args.map((e, i) => t(i === 0 ? "speech.first" : "speech.then", { x: say(e, cx) })).join("; "),
    });
  if (name === "if" && (args.length === 2 || args.length === 3)) {
    const [cond, then] = [say(args[0], cx), say(args[1], cx)];
    return args.length === 3
      ? t("speech.ifElse", { cond, then, else: say(args[2], cx) })
      : t("speech.if", { cond, then });
  }
  if (name === "for" && args.length === 3)
    return t("speech.forEach", { var: say(args[0], cx), range: say(args[1], cx), body: say(args[2], cx) });
  if (name === "for" && args.length === 4) {
    const [start, cond, step, body] = args.map((e) => say(e, cx));
    return t("speech.for", { start, cond, step, body });
  }
  if (name === "while" && args.length === 2)
    return t("speech.while", { cond: say(args[0], cx), body: say(args[1], cx) });
  if (name === "sys" && args.length >= 3)
    return t("speech.system", {
      equations: args
        .slice(0, -2)
        .map((e) => say(e, cx))
        .join(", "),
    });
  const [x, y, z, w] = args.map((e) => say(unparen(e), cx));
  switch (`${name}/${args.length}`) {
    case "sqrt/1":
      return t("speech.sqrt", { x });
    case "root/2":
      return t("speech.root", { x, n: y });
    case "abs/1":
      return t("speech.abs", { x });
    case "sum/4":
      return t("speech.sum", { x, i: y, from: z, to: w });
    case "prod/4":
    case "product/4":
      return t("speech.product", { x, i: y, from: z, to: w });
    case "int/4":
      return t("speech.integral", { x, v: y, from: z, to: w });
    case "int/2":
      return t("speech.antiderivative", { x, v: y });
    case "diff/2":
      return t("speech.derivative", { x, v: y });
    case "diff/3":
      return t("speech.derivativeN", { x, v: y, n: z });
    case "lim/3":
      return t("speech.limit", { x, v: y, to: z });
  }
  return t("speech.call", { f: spokenName(name), args: args.map((e) => say(e, cx)).join(", ") });
}

function say(e: Expr, cx: Ctx): string {
  switch (e.t) {
    case "Num":
      return sayNum(e.c);
    case "Ident":
      return cx.units.has(e.c) ? unitWord(e.c) : spokenName(e.c);
    case "Unit":
      return unitWord(e.c);
    case "Const":
      return spokenName(e.c);
    case "Str":
      return `"${e.c}"`;
    case "Placeholder":
      return t("speech.blank");
    case "Paren":
      return `(${say(e.c, cx)})`;
    case "Unary": {
      const [op, x] = e.c;
      return `${t(UNARY[op])} ${say(x, cx)}`;
    }
    case "Factorial":
      return t("speech.factorial", { x: say(e.c, cx) });
    case "Binary":
      return binary(e.c[0], e.c[1], e.c[2], cx);
    case "Compare":
      return [say(e.c[0], cx), ...e.c[1].map(([op, x]) => `${t(CMP[op])} ${say(x, cx)}`)].join(" ");
    case "Call":
      return call(e.c[0], e.c[1], cx);
    case "Index":
      return t("speech.sub", { x: say(e.c[0], cx), i: e.c[1].map((x) => say(x, cx)).join(", ") });
    case "Matrix": {
      const rows = e.c;
      const cols = rows[0]?.length ?? 0;
      const body = rows.map((r) => r.map((x) => say(x, cx)).join(", ")).join("; ");
      return t("speech.matrix", { rows: String(rows.length), cols: String(cols), body });
    }
    case "Range":
      return t("speech.range", { from: say(e.c[0], cx), to: say(e.c[1], cx) });
    case "Define":
      return t(e.c.global ? "speech.defineGlobal" : "speech.define", {
        name: say(e.c.lhs, cx),
        value: say(e.c.rhs, cx),
      });
  }
}

/** An expression in words, as `spokenMath` reads it: `a/b` → "a over b". */
export function spokenExpr(e: Expr, units: readonly string[] = [], constants: readonly string[] = []): string {
  return say(e, { units: new Set(units), constants: new Set(constants) });
}

/** A math line in words, with its result: "M is defined as q times L squared over 8, equals 54 kilonewton metres". */
export function spokenMath(
  input: Expr,
  result?: Expr | null,
  units: readonly string[] = [],
  constants: readonly string[] = [],
  symbolic = false,
): string {
  const cx: Ctx = { units: new Set(units), constants: new Set(constants) };
  const text = say(input, cx);
  if (!result) return text;
  // the result's own unit names are units even where the input had none
  const rcx: Ctx = { units: new Set([...units, ...unitNames(result)]), constants: cx.constants };
  return t(symbolic ? "speech.gives" : "speech.equals", { text, result: say(result, rcx) });
}

/**
 * A math line in words as its result display draws it (resultDisplay.ts, #188): "C is defined as
 * A times B, equals 20 millimetres times 20 millimetres, equals 400 square millimetres" with the
 * values substituted; only the result, or the name and the result, or only the formula.
 */
export function spokenLine(
  input: Expr,
  result: Expr | null | undefined,
  units: readonly string[],
  constants: readonly string[],
  symbolic: boolean,
  mode: string,
  substituted?: Expr | null,
): string {
  const cx: Ctx = { units: new Set(units), constants: new Set(constants) };
  const said = (e: Expr) => say(e, { units: new Set([...units, ...unitNames(e)]), constants: cx.constants });
  if (mode === "formula") return say(input, cx);
  if (result && mode === "result") return said(result);
  if (result && mode === "name-result")
    return input.t === "Define"
      ? t("speech.nameEquals", { name: say(input.c.lhs, cx), result: said(result) })
      : said(result);
  if (result && substituted && mode === "substituted" && !symbolic) {
    const text = t("speech.equals", { text: say(input, cx), result: said(substituted) });
    return t("speech.equals", { text, result: said(result) });
  }
  return spokenMath(input, result, units, constants, symbolic);
}

/** Plain names in a result that are units (results print units as plain names). */
function unitNames(e: Expr): string[] {
  const out: string[] = [];
  const walk = (x: Expr) => {
    if (x.t === "Unit") out.push(x.c);
    else if (x.t === "Paren" || x.t === "Factorial") walk(x.c);
    else if (x.t === "Unary") walk(x.c[1]);
    else if (x.t === "Binary") {
      walk(x.c[1]);
      walk(x.c[2]);
    }
  };
  walk(e);
  return out;
}
