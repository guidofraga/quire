// A slider or a field on a definition (docs/02-file-format.md §4.2): the line stays `L := 6 m`,
// and its `control` says how the page lets a reader change the number. This file reads the line
// and works out the values; Control.tsx draws them. Nothing here is known to the engine.
import { editableDefinition } from "./phone";
import type { Control, Region } from "./types";

export interface Setting {
  name: string;
  /** The number as written, `6` or `-2.50`. */
  digits: string;
  number: number;
  /** What follows it as written, with the space: ` m`, ` kN/m^2`, or nothing. */
  rest: string;
}

const NUMBER = /^([-+−]?)\s*(\d+(?:\.\d*)?|\.\d+)([eE][-+]?\d+)?(.*)$/s;
/** A unit and nothing else: letters with powers, products and quotients, no sum and no second number. */
const UNIT = /^\s*(?:\*?\s*'?[\p{L}%°‰][\p{L}\p{N}%°.'_^*/() ·-]*)?$/u;

const splitValue = (value: string): Omit<Setting, "name"> | null => {
  const m = NUMBER.exec(value.trim());
  if (!m || !UNIT.test(m[4])) return null;
  // with its powers set aside, a unit has no sign and no number of its own
  const plain = m[4].replace(/\^\s*(?:\(\s*-?\s*\d+(?:\.\d+)?(?:\s*\/\s*\d+)?\s*\)|-?\s*\d+(?:\.\d+)?)/g, "");
  if (/[-^]|[*/\s(]\s*\d/.test(plain)) return null;
  // nor two units with nothing between them: `300 mm cm`
  if (/[\p{L}\p{N}%°‰_.)]\s+['(\p{L}%°‰]/u.test(plain)) return null;
  const digits = (m[1] === "−" ? "-" : m[1] === "+" ? "" : m[1]) + m[2] + (m[3] ?? "");
  const number = Number(digits);
  return Number.isFinite(number) ? { digits, number, rest: m[4].trimEnd() } : null;
};

/** `name := number unit`, the only line a control can be on. */
export function settingOf(expr: string | undefined): Setting | null {
  const d = editableDefinition(expr);
  const v = d && splitValue(d.value);
  return v ? { name: d!.name, ...v } : null;
}

const unitOf = (rest: string) => rest.replace(/^\s*\*?\s*/, "").replace(/\s+/g, " ");
export const settingUnit = (s: Setting) => unitOf(s.rest);

const finite = (x: unknown): number | undefined => (typeof x === "number" && Number.isFinite(x) ? x : undefined);

/** The control of a line with its limits read: `null` when it has none, or one this version doesn't know. */
export function controlOf(r: Region): Control | null {
  const c = r.kind === "math" && r.control && typeof r.control === "object" ? r.control : null;
  if (!c || (c.type !== "slider" && c.type !== "field")) return null;
  const unit = typeof c.unit === "string" ? c.unit : undefined;
  return { type: c.type, min: finite(c.min), max: finite(c.max), step: finite(c.step), unit };
}

/** The limits are numbers in the unit the line had when they were set; in another they say nothing. */
export const sameUnit = (c: Control, s: Setting) => (c.unit ?? "").replace(/\s+/g, " ") === unitOf(s.rest);

/** Decimals a number is written with: 2 for 0.25, 0 for 1e3. */
export function decimalsOf(x: number): number {
  const [m, e] = String(x).split("e");
  return Math.max(0, (m.split(".")[1]?.length ?? 0) - Number(e ?? 0));
}

/** Past these the steps are too many for a hand to tell apart. */
const MAX_STEPS = 100_000;

export interface Track {
  min: number;
  max: number;
  step: number;
  /** How many steps there are from `min` to `max`; the last one may be shorter. */
  count: number;
}

/** What a slider runs over; `null` when its limits make no sense. */
export function trackOf(c: Control): Track | null {
  const { min, max } = c;
  if (min === undefined || max === undefined || !(max > min)) return null;
  const step = c.step !== undefined && c.step > 0 ? c.step : niceStep(max - min);
  // steps too small to be written would all be the same value
  if (decimalsOf(step) > 15) return null;
  const count = Math.ceil((max - min) / step - 1e-9);
  return count >= 1 && count <= MAX_STEPS ? { min, max, step, count } : null;
}

/** The value `i` steps from the start, written with the decimals the steps need. */
export function valueAt(t: Track, i: number): string {
  const places = Math.min(15, Math.max(decimalsOf(t.min), decimalsOf(t.step), decimalsOf(t.max)));
  const x = i >= t.count ? t.max : t.min + Math.max(0, i) * t.step;
  const s = x.toFixed(places);
  return Number(s) === 0 ? s.replace("-", "") : s;
}

/** How many steps from the start a value is, between the two ends. */
export const stepOf = (t: Track, x: number) => {
  if (x >= t.max) return t.count;
  return Math.min(t.count, Math.max(0, Math.round((x - t.min) / t.step)));
};

const lineOf = (s: Setting, digits: string, rest = s.rest) => `${s.name} := ${digits}${rest}`;
export const setAt = (s: Setting, t: Track, i: number) => lineOf(s, valueAt(t, i));

export type Refused = { why: "number" | "unit" | "low" | "high"; limit?: string };

/**
 * The line with what was typed in its field: a number keeps the unit there is, and a unit typed
 * replaces it. `1,234` could be two numbers and is refused; `6,5` is 6.5.
 */
export function typedIn(s: Setting, c: Control | null, text: string): { expr: string } | Refused {
  let typed = text.trim().replace(/\s+/g, " ");
  if (/^[-+−]?[1-9]\d{0,2}(,\d{3})+(?!\d)/.test(typed)) return { why: "number" };
  typed = typed.replace(/^([-+−]?\d*),(\d+)/, "$1.$2");
  const v = splitValue(typed);
  if (!v) return { why: "number" };
  const rest = v.rest ? (/^\s/.test(v.rest) ? v.rest : ` ${v.rest}`) : s.rest;
  const limited = c && (c.min !== undefined || c.max !== undefined);
  if (limited && sameUnit(c, s)) {
    if (unitOf(rest) !== unitOf(s.rest)) return { why: "unit", limit: unitOf(s.rest) };
    if (c.min !== undefined && v.number < c.min) return { why: "low", limit: `${c.min}${s.rest}` };
    if (c.max !== undefined && v.number > c.max) return { why: "high", limit: `${c.max}${s.rest}` };
  }
  return { expr: lineOf(s, v.digits, rest) };
}

/** 1, 2 or 5 times a power of ten: the least one that isn't under `x`. */
const niceUp = (x: number) => {
  const p = 10 ** Math.floor(Math.log10(x));
  const m = [1, 2, 5, 10].find((k) => k * p >= x * (1 - 1e-9)) ?? 10;
  return Number((m * p).toPrecision(1));
};
const niceStep = (span: number) => niceUp(span / 100);

/** Limits to begin with, round and wide enough to move either way from the value there is. */
export function firstLimits(s: Setting): Control {
  const size = Math.abs(s.number);
  const max = size > 0 ? Math.min(niceUp(size * 1.5), Number.MAX_VALUE) : 10;
  let step = niceUp(max / 20);
  // the value there is stays one of the steps
  const own = decimalsOf(s.number);
  if (decimalsOf(step) < own || Math.abs(size / step - Math.round(size / step)) > 1e-9)
    step = Math.max(Number((10 ** -own).toPrecision(1)), max / MAX_STEPS);
  return { type: "slider", min: s.number < 0 ? -max : 0, max, step, unit: settingUnit(s) || undefined };
}
