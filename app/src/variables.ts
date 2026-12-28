// The document's variables, for the list in the sidebar (VariableList.tsx, #334): which there are, in
// reading order, and how the value of one is changed from there. A value given (`L := 6 m`) is
// written anew in its own line or cell, with the rules of a field on the page (setting.ts); one
// worked out only shows what it is worth.
import { createMemo, createRoot } from "solid-js";
import { definedIn, mathCell, readChoice, replaceMath, SHOWS } from "./cells";
import { controlOf, type Refused, type Setting, settingOf, typedIn } from "./setting";
import { defined } from "./rename";
import { isDefined, layout, state, updateRegion } from "./store";
import { fold } from "./fold";
import { spokenName } from "./speech";
import type { Expr, Region, RegionView } from "./types";

export interface Variable {
  /** Its view: the region's, or `<id>:m<n>` for math in a cell or a text, `<id>:f` for a solve block. */
  id: string;
  region: string;
  /** As written: `L`, `f.ck`, or `x, y` for what a solve block finds. */
  name: string;
  /** A value written there, or a choice; the others are worked out. */
  given: boolean;
  /** Which of the definitions of this name it is, when there is more than one. */
  nth?: number;
  of?: number;
}

const regionOf = (id: string): Region | undefined => layout().byId.get(id.split(":")[0])?.region;

/** Whether an expression is only written values: numbers, text and units, no variable of yours. */
function written(e: Expr, v: RegionView): boolean {
  switch (e.t) {
    case "Num":
    case "Str":
    case "Unit":
      return true;
    case "Ident":
      return v.units.includes(e.c);
    case "Paren":
      return written(e.c, v);
    case "Unary":
      return written(e.c[1], v);
    case "Binary":
      return written(e.c[1], v) && written(e.c[2], v);
    default:
      return false;
  }
}

/** Whether a view gives a value: as the engine says, or a value in a text, which it leaves to the text. */
function gives(id: string, v: RegionView | undefined): boolean {
  if (!v) return false;
  if (v.given || v.choice) return true;
  // a unit that doesn't exist is a mistake in the value: its row stays where it was, to be put right
  if (v.error) return !!valueOf(id);
  return id.includes(":m") && v.input?.t === "Define" && written(v.input.c.rhs, v);
}

/** What a line calls a variable besides its name: its note, or its row's words in a table. */
export function noteText(v: Variable): string {
  const label = state.views[v.id]?.rowLabel;
  if (label) return label;
  return v.id === v.region ? wordsOf(state.report?.html[`${v.region}:note`]) : "";
}

// a search reads every note at each letter typed
const read = new Map<string, string>();
function wordsOf(html: string | undefined): string {
  if (!html) return "";
  let words = read.get(html);
  if (words === undefined) {
    if (read.size > 2000) read.clear();
    words = new DOMParser().parseFromString(html, "text/html").body.textContent?.trim() ?? "";
    read.set(html, words);
  }
  return words;
}

const plain = (s: string) => fold(s).replace(/[\s._]+/g, "");

/** Whether a variable is one that `query` looks for: by its name (`fck`, `sigma`) or its note. */
export function matches(v: Variable, query: string): boolean {
  const q = plain(query);
  return !q || [v.name, spokenName(v.name), noteText(v)].some((s) => plain(s).includes(q));
}

// ---------------------------------------------------------------------------
// Changing a value given
// ---------------------------------------------------------------------------

/** `name :=`, and what it is given. */
const LINE = /^([^:≔≡]*(?::=|≔|≡)\s*)([^]*)$/u;

/** The line a variable is defined in: the formula of a region, or the math in a table's cell. */
function lineOf(id: string): string | null {
  const r = regionOf(id);
  if (!r || r.disabled || r.locked) return null;
  if (r.kind === "math") return id === r.id ? (r.expr ?? "") : null;
  if (r.kind !== "table" || !Array.isArray(r.rows)) return null;
  const rows = r.rows as string[][];
  const at = mathCell(rows, Number(id.split(":m")[1]));
  if (!at) return null;
  let line = "";
  replaceMath(rows[at.r][at.c], at.k, (math) => (line = math));
  return readChoice(line) ? null : line;
}

/** Write a variable's line anew: one undo step. */
function writeLine(id: string, line: string) {
  const r = regionOf(id);
  if (!r) return;
  if (r.kind === "math") return updateRegion(r.id, { expr: line });
  const rows = r.rows as string[][];
  const at = mathCell(rows, Number(id.split(":m")[1]));
  if (!at) return;
  const next = replaceMath(rows[at.r][at.c], at.k, () => line);
  updateRegion(r.id, (d) => {
    d.rows = rows.map((row, i) => (i === at.r ? row.map((cell, j) => (j === at.c ? next : cell)) : row));
  });
}

/**
 * What a field keeps when a unit is typed where the number was: `300 mm` over the 20 of `20 cm` leaves
 * `300 m| cm` at its first letter, and the unit there was goes. `rest`: that unit, as the field shows it.
 */
export function withoutOldUnit(typed: string, caret: number, rest: string): string {
  const before = typed.slice(0, caret);
  if (!rest || typed.slice(caret) !== rest) return typed;
  // `2e5` is still a number
  return /^\s*[-+−]?[\d.,]+(?:[eE][-+]?\d+)?(?:\s*[*·×]\s*10\s*\^\s*\(?[-−]?\d+\)?)?\s*(?![eE][-+\d]*$)['°%\p{L}]/u.test(
    before,
  )
    ? before
    : typed;
}

const POWER = /^([-+−]?(?:\d+(?:\.\d*)?|\.\d+))\s*[*·×]\s*10\s*\^\s*(?:\(\s*([-−]?\d+)\s*\)|([-−]?\d+))([^]*)$/u;
const TEXT = /^"((?:[^"\\]|\\.)*)"$/s;

/** A number and its unit, as `settingOf` reads them, or with a power of ten: `2.1*10^5 MPa`. */
function numberOf(value: string): Setting | null {
  const s = settingOf(`x := ${value}`);
  if (s) return s;
  const m = POWER.exec(value.trim());
  // the unit is read by the same rule as after any other number
  const unit = m && settingOf(`x := 1${m[4]}`);
  if (!m || !unit) return null;
  const [digits, power] = [m[1].replace("−", "-").replace("+", ""), (m[2] ?? m[3]).replace("−", "-")];
  return { name: "x", digits: `${digits}*10^${power}`, number: Number(`${digits}e${power}`), rest: unit.rest };
}

interface Value {
  /** `name := `, as the line has it. */
  head: string;
  /** What follows the value: the `=` of a cell that shows its result. */
  tail: string;
  number: Setting | null;
  text: string | null;
}

/** The value a line gives, when it is one a field can hold: a number with its unit, or a text. */
function valueOf(id: string): Value | null {
  const line = lineOf(id);
  const m = line === null ? null : LINE.exec(line);
  if (!m) return null;
  const tail = SHOWS.exec(m[2])?.[0] ?? "";
  const value = m[2].slice(0, m[2].length - tail.length).trim();
  const text = TEXT.exec(value);
  const number = text ? null : numberOf(value);
  if (!text && !number) return null;
  return { head: m[1], tail: tail && ` ${tail.trim()}`, number, text: text && text[1].replace(/\\(.)/g, "$1") };
}

const bare = (unit: string) =>
  unit
    .replace(/'/g, "")
    .replace(/^\s*\*?\s*/, "")
    .replace(/\s+/g, " ")
    .trim();

const same = (a: Variable[], b: Variable[]) =>
  a.length === b.length &&
  a.every((x, i) => {
    const y = b[i];
    return x.id === y.id && x.name === y.name && x.given === y.given && x.nth === y.nth && x.of === y.of;
  });

/** Every variable the document defines, in reading order, those in a collapsed area too; not functions. */
export const variables = createRoot(() =>
  createMemo(
    (): Variable[] => {
      const out: Variable[] = [];
      const add = (id: string, region: string, name: string) => {
        if (name) out.push({ id, region, name, given: gives(id, state.views[id]) });
      };
      for (const { region: r } of layout().list) {
        if (r.disabled) continue;
        if (r.kind === "math") {
          // from the line itself: a row doesn't come and go while its line is typed
          const d = defined(r.expr);
          if (d && d.params === null) add(r.id, r.id, d.name);
        } else if (r.kind === "choice") add(r.id, r.id, String(r.name ?? "").trim());
        else if (r.kind === "solve") {
          const found = state.views[`${r.id}:f`]?.defines ?? "";
          if (!/[([]/.test(found)) add(`${r.id}:f`, r.id, found);
        } else if (r.kind === "table" || r.kind === "text")
          for (let n = 0; state.views[`${r.id}:m${n}`]; n++)
            add(`${r.id}:m${n}`, r.id, definedIn(state.views[`${r.id}:m${n}`]));
      }
      const total = new Map<string, number>();
      for (const v of out) total.set(v.name, (total.get(v.name) ?? 0) + 1);
      const seen = new Map<string, number>();
      for (const v of out) {
        const of = total.get(v.name)!;
        if (of < 2) continue;
        const nth = (seen.get(v.name) ?? 0) + 1;
        seen.set(v.name, nth);
        Object.assign(v, { nth, of });
      }
      return out;
    },
    [],
    { equals: same },
  ),
);

/** What the field of a variable starts with, and how much of it is the number; null when it has no field. */
export function fieldOf(id: string): { shown: string; digits: number } | null {
  const v = valueOf(id);
  if (!v) return null;
  if (v.text !== null) return { shown: v.text, digits: v.text.length };
  const { digits, rest } = v.number!;
  return { shown: `${digits}${bare(rest) && ` ${bare(rest)}`}`, digits: digits.length };
}

/** Whether every unit is written `'m` in this document, as in one from SMath. */
const markedUnits = () => (state.doc.settings as { units?: { marked?: boolean } } | undefined)?.units?.marked === true;

/**
 * A unit typed in a field is a unit, whatever the document defines: where `m` is a mass, `8 m` in the
 * field of a length is written `8 'm`.
 */
const asUnit = (rest: string) =>
  rest.replace(/(?<!['\p{L}\p{N}_.])\p{L}[\p{L}\p{N}_.]*/gu, (n) => (markedUnits() || isDefined(n) ? `'${n}` : n));

/** Put what was typed in a variable's field in its line; what is wrong with it, or null when it went in. */
export function changeValue(id: string, typed: string): Refused | null {
  const v = valueOf(id);
  if (!v) return null;
  let value: string;
  if (v.text !== null) {
    if (typed === v.text) return null;
    // a backtick would end the math of a cell
    value = `"${typed.replace(/[`\n]/g, " ").replace(/[\\"]/g, "\\$&")}"`;
  } else {
    const was = v.number!;
    if (typed.trim() === fieldOf(id)!.shown) return null;
    const next = readNumber(typed, was, id);
    if ("why" in next) return next;
    value = next.value;
  }
  const line = `${v.head}${value}${v.tail}`;
  if (line !== lineOf(id)) writeLine(id, line);
  return null;
}

function readNumber(typed: string, was: Setting, id: string): { value: string } | Refused {
  let text = typed.trim().replace(/\s+/g, " ");
  // `1,234` could be two numbers; `6,5` is 6.5 (as in a field on the page: `typedIn`)
  if (/^[-+−]?[1-9]\d{0,2}(,\d{3})+(?!\d)/.test(text)) return { why: "number" };
  text = text.replace(/^([-+−]?\d*),(\d+)/, "$1.$2");
  const got = numberOf(text);
  if (!got) return { why: "number" };
  // the unit there was, as its line writes it, unless another is typed
  const kept = !bare(got.rest) || bare(got.rest) === bare(was.rest);
  const rest = kept ? was.rest : ` ${asUnit(got.rest.trim())}`;
  const r = regionOf(id);
  const read = typedIn(was, r && id === r.id ? controlOf(r) : null, `${got.number}${kept ? "" : rest}`);
  return "why" in read ? read : { value: `${got.digits}${rest}` };
}
