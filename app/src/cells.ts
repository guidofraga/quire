// What the text cells of a spreadsheet table may hold besides plain text: live math
// (`` $`M.Sd =` ``, `` $`q := 5 kN/m` ``), result fields (`{= M}`), bold (`{*…*}`) and italic
// (`{_…_}`), subscript (`{~…~}`) and superscript (`{^…^}`). The engine reads them alike
// (crates/quire-service/src/cells.rs).
import { esc, mathml, nameHtml, prettyValue, superscript, valueHtml } from "./math";
import { fieldSpans, resultFieldHtml } from "./fields";
import { spokenMath } from "./speech";
import { state } from "./store";
import type { ResultDisplay } from "./resultDisplay";
import type { ChoiceOptionView, RegionView } from "./types";
import { t as tr } from "./i18n";
import { engineText } from "./i18n/engine";

/** How a piece of a cell's text is set. */
interface Style {
  bold: boolean;
  italic: boolean;
  sub: boolean;
  sup: boolean;
}
export type Mark = keyof Style;

export type Part =
  | ({ t: "text"; text: string } & Style)
  /** `src`: the math, or the field with its braces. */
  | { t: "math" | "field"; src: string };

type Token = { t: "text" | "math" | "field"; src: string } | { t: "mark"; src: string; mark: Mark; open: boolean };

/** The character of each mark: `{*` opens bold and `*}` shuts it. */
export const MARK_CHARS: Record<Mark, string> = { bold: "*", italic: "_", sub: "~", sup: "^" };
const MARK_NAMES = Object.keys(MARK_CHARS) as Mark[];
const MARKS: Record<string, { mark: Mark; open: boolean }> = Object.fromEntries(
  MARK_NAMES.flatMap((mark) => [
    [`{${MARK_CHARS[mark]}`, { mark, open: true }],
    [`${MARK_CHARS[mark]}}`, { mark, open: false }],
  ]),
);

const isFormula = (cell: string) => cell.trimStart().startsWith("=");

/** The parts of a text cell; none for a formula. */
export function cellParts(src: string): Part[] {
  if (isFormula(src)) return [];
  const tokens: Token[] = [];
  const fields = new Map(fieldSpans(src));
  let plain = 0;
  for (let at = 0; at < src.length;) {
    const math = /^\$`([^`]*)`/.exec(src.slice(at));
    const mark = MARKS[src.slice(at, at + 2)];
    const end = fields.get(at);
    let token: Token;
    let len: number;
    if (end !== undefined) {
      token = { t: "field", src: src.slice(at, end) };
      len = end - at;
    } else if (math?.[1].trim()) {
      token = { t: "math", src: math[1] };
      len = math[0].length;
    } else if (mark) {
      token = { t: "mark", src: src.slice(at, at + 2), ...mark };
      len = 2;
    } else {
      at++;
      continue;
    }
    if (plain < at) tokens.push({ t: "text", src: src.slice(plain, at) });
    tokens.push(token);
    at += len;
    plain = at;
  }
  if (plain < src.length) tokens.push({ t: "text", src: src.slice(plain) });

  // a mark counts only with its other half
  const paired = new Set<Token>();
  for (const mark of MARK_NAMES) {
    let opened: Token | null = null;
    for (const t of tokens) {
      if (t.t !== "mark" || t.mark !== mark) continue;
      if (t.open) opened ??= t;
      else if (opened) {
        paired.add(opened).add(t);
        opened = null;
      }
    }
  }

  const out: Part[] = [];
  let style: Style = { bold: false, italic: false, sub: false, sup: false };
  for (const t of tokens) {
    if (t.t === "math" || t.t === "field") {
      out.push({ t: t.t, src: t.src });
      continue;
    }
    if (t.t === "mark" && paired.has(t)) {
      style = { ...style, [t.mark]: t.open };
      // raised or lowered, not both
      if (t.open && (t.mark === "sub" || t.mark === "sup")) style[t.mark === "sub" ? "sup" : "sub"] = false;
      continue;
    }
    const last = out.at(-1);
    if (last?.t === "text" && MARK_NAMES.every((m) => last[m] === style[m])) last.text += t.src;
    else out.push({ t: "text", text: t.src, ...style });
  }
  return out;
}

/** Whether a cell holds anything but plain text (or a formula). */
export const isMarkedUp = (parts: Part[]) => parts.some((p) => p.t !== "text" || MARK_NAMES.some((m) => p[m]));

/** Where a cell's math and result fields are numbered from in its table (`<table>:m<n>`, `:v<n>`). */
export interface First {
  math: number;
  field: number;
}

/** The number of each cell's first math and first field, counted row by row. */
export function cellNumbers(rows: readonly (readonly unknown[])[]): First[][] {
  let [math, field] = [0, 0];
  return rows.map((row) =>
    row.map((cell) => {
      const first = { math, field };
      if (typeof cell === "string" && /\$`|\{=/.test(cell))
        for (const p of cellParts(cell)) {
          if (p.t === "math") math++;
          else if (p.t === "field") field++;
        }
      return first;
    }),
  );
}

/** An option of a choice drawn: math, or a string as text. */
export const optionHtml = (o: ChoiceOptionView | undefined, units: readonly string[]) =>
  o?.label ? valueHtml(o.label, units) : esc(o?.key ?? "");

/** The option picked in a choice. */
export const pickedOption = (v: RegionView | undefined): ChoiceOptionView | undefined =>
  v?.choice?.selected != null ? v.choice.options[v.choice.selected] : undefined;

/** The name the choice in a cell defines. */
export const definedIn = (v: RegionView | undefined): string =>
  v?.input?.t === "Define" && v.input.c.lhs.t === "Ident" ? v.input.c.lhs.c : "";

/** A choice in a cell: `sec ≔` and its field, as a choice on the page; only the field for `result`. */
function choiceCellHtml(id: string, v: RegionView, display: ResultDisplay): string {
  const name = definedIn(v);
  const picked = pickedOption(v);
  const message = engineText(v.error);
  const head =
    display === "result"
      ? ""
      : `<span class="m">${nameHtml(name, "variable").replace(/<\/math>$/, "<mo>≔</mo></math>")}</span>`;
  const label = `${name}: ${picked?.key ?? tr("choice.nothingChosen")}${message ? `. ${message}` : ""}`;
  return `<span class="choice-line${message ? " inline-error" : ""}">${head}<button type="button" tabindex="-1" class="choice-field${picked ? "" : " empty"}" data-choice="${esc(id)}" role="combobox" aria-haspopup="listbox" aria-expanded="false" aria-label="${esc(label)}" title="${esc(message ?? tr("choice.choose"))}"><span class="choice-value">${picked ? optionHtml(picked, v.units) : "—"}</span><svg class="choice-caret" viewBox="0 0 10 6" aria-hidden="true"><path d="M1 1l4 4 4-4"/></svg></button></span>`;
}

/** Live math in a cell, drawn as in text, or as its cell says (`display`). */
function mathHtml(id: string, src: string, display: ResultDisplay, badge?: string): string {
  const v = state.views[id];
  if (!v?.input) {
    const said = engineText(v?.error);
    return `<code class="raw${said ? " cell-math-error" : ""}"${said ? ` title="${esc(said)}"` : ""}>${esc(src)}</code>`;
  }
  if (v.choice) return choiceCellHtml(id, v, display);
  const message = engineText(v.error);
  // a check says ✓ or ✗ for its result
  const result = badge ? null : v.result;
  const said = esc(spokenMath(v.input, result, v.units, v.constants, v.symbolic) + (message ? `: ${message}` : ""));
  return `<span class="qmath${message ? " inline-error" : ""}" role="img" aria-label="${said}"${message ? ` title="${esc(message)}"` : ""}>${mathml(v.input, result, v.units, v.constants, v.symbolic, {}, undefined, undefined, { mode: display, substituted: v.substituted })}</span>${badge ?? ""}`;
}

/** The HTML of a cell with its marks, math and fields drawn; `plain` draws its text. */
export function cellPartsHtml(
  parts: Part[],
  table: string,
  first: First,
  plain: (s: string) => string,
  display: ResultDisplay = "formula-result",
  badge?: string,
): string {
  let { math, field } = first;
  return parts
    .map((p) => {
      if (p.t === "math") return mathHtml(`${table}:m${math++}`, p.src, display, badge);
      if (p.t !== "text") return resultFieldHtml(`${table}:v${field++}`, p.src);
      const set = p.sup ? `<sup>${plain(p.text)}</sup>` : p.sub ? `<sub>${plain(p.text)}</sub>` : plain(p.text);
      const text = p.italic ? `<em>${set}</em>` : set;
      return p.bold ? `<strong>${text}</strong>` : text;
    })
    .join("");
}

const LOWERED = "₀₁₂₃₄₅₆₇₈₉";

/** Raised or lowered text without its mark: digits have characters of their own, and `10³` never reads as 103. */
function scriptText(text: string, sup: boolean, after: boolean): string {
  if (sup) return /^[-\d]+$/.test(text) ? superscript(text) : after && text.trim() ? `^${text}` : text;
  return text.replace(/\d/g, (d) => LOWERED[Number(d)]);
}

/** A cell as plain text, for other apps and CSV: its values worked out, its marks left out. */
export function cellPlain(parts: Part[], table: string, first: First, views = state.views, pass?: boolean): string {
  let { math, field } = first;
  return parts
    .map((p, i) => {
      if (p.t === "text") return p.sup || p.sub ? scriptText(p.text, p.sup, i > 0) : p.text;
      const v = views[p.t === "math" ? `${table}:m${math++}` : `${table}:v${field++}`];
      const value = v?.resultText && !v.error ? prettyValue(v.resultText) : null;
      if (p.t === "field") return value ?? (v?.error ? "#ERROR" : p.src);
      if (v?.choice) return `${definedIn(v)} := ${pickedOption(v)?.key ?? "?"}`;
      const core = p.src.replace(/\s*(?:→|->|(?<![=:<>!≠])=)\s*$/, "").trim();
      const shown = prettyValue(core);
      if (v?.error) return `${shown} #ERROR`;
      if (pass !== undefined) return `${shown} ${pass ? "✓" : "✗"}`;
      return value && core !== p.src.trim() ? `${shown} = ${value}` : shown;
    })
    .join("");
}

/** A cell's text without its marks, as a name for its row. */
export const cellLabel = (src: string) =>
  isFormula(src)
    ? src
    : cellParts(src)
        .map((p) => (p.t === "text" ? p.text : p.src))
        .join("");

// ---------------------------------------------------------------------------
// Typing
// ---------------------------------------------------------------------------

/** `M_Sd` typed is the subscripted `M.Sd` of the math, unless `kept` knows the name as it is. */
const subscripts = (math: string, kept: (name: string) => boolean) =>
  math
    .split(/("[^"]*")/)
    .map((s, i) =>
      i % 2 ? s : s.replace(/\p{L}[\p{L}\p{N}_.]*/gu, (n) => (kept(n) ? n : n.replace(/_(?=[\p{L}\p{N}])/gu, "."))),
    )
    .join("");

const DEFINITION = /^\s*\p{L}[\p{L}\p{N}_.]*\s*(?:\([^()]*\)\s*)?:=\s*\S/u;

/** `L:6 m`, as a definition is typed on the page: the name with nothing between it, the `:` and what follows. */
const COLON = /^\s*(\p{L}[\p{L}\p{N}_.]*(?:\([^():]*\))?):(?=[^\s:=/\\])([^:"'`$]+)$/u;

const SYMBOL = /^(?:\p{L}{1,2}|\p{L}+[._][\p{L}\p{N}_.]+)(?:\(|$)/u;

/** The units people write in tables; the document's own come with what it knows. */
export const UNITS = new Set(
  `m cm mm km um nm in ft yd mi N kN MN daN kgf tf tonf lbf kip Pa kPa MPa GPa bar psi ksi atm g kg mg t lb
   s ms min h d Hz kHz rpm A mA V kV W kW MW J kJ MJ kWh Wh ohm F C K L mL l ml ha deg rad mol %`.split(/\s+/),
);
const onlyUnits = (text: string, known: (name: string) => boolean) =>
  /^[^=<>:;,!?"$]+$/.test(text) &&
  !/[\p{L}\p{N})]\s+[\p{L}\p{N}(]/u.test(text.trim()) &&
  (text.match(/[\p{L}°%]+/gu) ?? []).every((u) => UNITS.has(u) && !known(u)) &&
  /[\p{L}°%]/u.test(text);

/** Whether an expression is all numbers with units and names the document defines. */
function allKnown(math: string, known: (name: string) => boolean): boolean {
  const bare = math.replace(AMOUNT, (a) =>
    onlyUnits(a.replace(/^\d\s*'?/, ""), () => false) ? "0" : a.replace(/^\d/, "0 "),
  );
  if (/[\p{L}\p{N})]\s+[\p{L}\p{N}(]/u.test(bare) || /[=<>≤≥;,]\s*$|^\s*[*/^)]/.test(bare)) return false;
  return [...bare.matchAll(/(?<name>\p{L}[\p{L}\p{N}_.]*)\s*(?<call>\()?/gu)].every(
    ({ groups }) => groups!.call || known(groups!.name) || known(groups!.name.replace(/_(?=[\p{L}\p{N}])/gu, ".")),
  );
}

/** `L:6 m` as `L := 6 m`, when what follows is math; labels (`Fase:final`, `Escala 1:50`) stay as typed. */
export function withColon(typed: string, known: (name: string) => boolean): string {
  const m = COLON.exec(typed);
  // C20:25 and A1:B3 name a class or a range
  if (!m || /^[A-Z]{1,3}\d+$/.test(m[1])) return typed;
  const [head, tail] = [m[1], m[2].replace(SHOWS, "")];
  // `Item:3` numbers something; `L:3` and `f.ck:25` have a symbol's name
  if (!SYMBOL.test(head) && /^[\s\d.,]+$/.test(m[2])) return typed;
  const params = /\(([^)]*)\)$/.exec(head)?.[1].split(/[,;]/) ?? [];
  const has = (n: string) => known(n) || params.some((p) => p.trim() === n);
  return tail.trim() &&
    !/[,;]/.test(tail.replace(/\([^()]*\)|\[[^\]]*\]/g, "").replace(/\d,\d/g, "")) &&
    allKnown(tail, has)
    ? `${head} := ${m[2]}`
    : typed;
}

/** Whether what is typed so far is math already, for the cell to go on as a formula: a definition begun, or a check. */
export function mathBegun(typed: string, known: (name: string) => boolean): string | null {
  if (typed.includes("$") || isFormula(typed)) return null;
  if (/^\s*\p{L}[\p{L}\p{N}_.]*(?:\([^():]*\))?\s*:=/u.test(typed)) return typed.trim();
  // `\\alpha`, `f_\\alpha`: a symbol asked for by its name
  if (/^\s*(?:\p{L}[\p{L}\p{N}]*[._])?\\$/u.test(typed)) return typed.trim();
  // `L:`, as on the page: the `:` of a symbol, or of a name the document has, is `:=`
  const name = /^\s*(\p{L}[\p{L}\p{N}_.]*(?:\([^():]*\))?):$/u.exec(typed)?.[1];
  if (name && !/^[A-Z]{1,3}\d+$/.test(name) && (SYMBOL.test(name) || known(name))) return `${name} :=`;
  // `L:6`: a symbol of a letter or two, or one with a subscript; `Item:3` waits for the whole cell
  if (/^\s*(?:\p{L}{1,2}|\p{L}+[._][\p{L}\p{N}]+):/u.test(typed)) {
    const as = withColon(typed, known);
    if (as !== typed) return as.trim();
  }
  // `<=` is math's; `L > 6 m` may go on as a label, and waits for the whole cell
  return /<=|>=|[≤≥]/.test(typed) && asks(typed, known) ? typed.trim() : null;
}

/** A cell that stays text and may have been meant as math: how it would be written. */
export function meantAs(typed: string): string | null {
  const m = /^\s*(\p{L}[\p{L}\p{N}_.]*)\s*(?::\s*|=\s*)(?=.*\d|.*[*/^+])([^=:<>"$?!]+)$/u.exec(typed);
  // two words side by side are a sentence
  if (!m || /\p{L}\s+\p{L}|[\d)]\s+\d/u.test(m[2])) return null;
  return `${m[1]} := ${m[2].trim()}`;
}

const COMPARES = /<=|>=|[<>≤≥]/;
/** A number with its unit, `4.5 kN/m^2`. */
const AMOUNT = /\d\s*'?[\p{L}°%‰]+(?:\^-?\d+)?(?:\s*[*·/]\s*'?[\p{L}°]+(?:\^-?\d+)?)*/gu;

/**
 * Whether a whole cell asks for a result (`N.ez =`) or compares (`N.Sd <= N.Rd`). A table is full of
 * labels (`Total =`, `L > 6 m`), so only when the document defines (`known`) every name in it.
 */
function asks(typed: string, known: (name: string) => boolean): boolean {
  if (/["'`$@{}[\]:;!?→]|->|=>/.test(typed.replace(/\d\s*'/g, "0"))) return false;
  const math = typed.replace(SHOWS, "").trim();
  const sides = math.split(COMPARES).map((s) => s.trim());
  if ((sides.length === 1 && math === typed.trim()) || sides.some((s) => !s || s.includes("="))) return false;
  const bare = math.replace(AMOUNT, "0");
  // two words side by side are a sentence
  if (/[\p{L}\p{N})]\s+[\p{L}\p{N}(]/u.test(bare)) return false;
  const names = [...bare.matchAll(/\p{L}[\p{L}\p{N}_.]*(?!\()/gu)]
    .filter((m) => bare[m.index + m[0].length] !== "(" && !/[\p{L}\p{N}_.]/u.test(bare[m.index - 1] ?? ""))
    .filter((m) => !/^\p{L}[\p{L}\p{N}_.]*\(/u.test(bare.slice(m.index)))
    .map((m) => m[0]);
  return names.length > 0 && names.every((n) => known(n) || known(n.replace(/_(?=[\p{L}\p{N}])/gu, ".")));
}

/**
 * What is typed in a cell as it is kept: `$M_Sd =$` is math, and so is a whole cell that defines
 * something (`q := 5 kN/m`), or that asks for a result or compares, by names the document has. Money and single dollars stay text: math has no space just inside its
 * dollars, and no digit after them.
 */
export function fromTyped(
  typed: string,
  kept: (name: string) => boolean = () => false,
  known: (name: string) => boolean = () => false,
): string {
  if (isFormula(typed) || typed.includes("`")) return typed;
  typed = withColon(typed, known);
  if ((DEFINITION.test(typed) && !typed.includes("$")) || asks(typed, known))
    return `$\`${subscripts(typed.trim(), kept)}\``;
  return typed.replace(/\$(?=[^\s$])([^$]*[^\s$])\$(?!\d)/g, (_, math: string) => `$\`${subscripts(math, kept)}\``);
}

/** A cell as it is typed: `fromTyped` gives the same cell back. */
export function toTyped(raw: string): string {
  const parts = cellParts(raw);
  if (!parts.some((p) => p.t === "math")) return raw;
  const only = parts.length === 1 && parts[0].t === "math" ? parts[0].src : null;
  const typed = only && DEFINITION.test(only) ? only : raw.replace(/\$`([^`]*)`/g, "$$$1$$");
  return fromTyped(typed, () => true) === raw ? typed : raw;
}

/** A cell's text without its bold (or italic, raised, lowered) words marked. */
export function withoutMark(raw: string, mark: Mark): string {
  const c = MARK_CHARS[mark];
  if (!cellParts(raw).some((p) => p.t === "text" && p[mark])) return raw;
  const bare = raw.replaceAll(`{${c}`, "").replaceAll(`${c}}`, "");
  // text that would become a formula without its marks keeps them
  return isFormula(bare) ? raw : bare;
}

/** A cell's whole text raised or lowered; a formula, or a cell without text, as it is. */
export function withScript(raw: string, mark: "sub" | "sup"): string {
  if (isFormula(raw)) return raw;
  const bare = withoutMark(withoutMark(raw, "sub"), "sup");
  if (!cellParts(bare).some((p) => p.t === "text" && p.text.trim())) return raw;
  const c = MARK_CHARS[mark];
  return `{${c}${bare}${c}}`;
}

/** Whether all the text of a cell is bold, italic, raised or lowered. */
export const hasMark = (raw: string, mark: Mark): boolean => {
  const texts = cellParts(raw).filter((p) => p.t === "text" && p.text.trim());
  return texts.length > 0 && texts.every((p) => p.t === "text" && p[mark]);
};

// ---------------------------------------------------------------------------
// The unit after `=`, and choices
// ---------------------------------------------------------------------------

/** The math of a cell that holds one piece of it and nothing else. */
export function onlyMath(raw: string): string | null {
  const parts = cellParts(raw).filter((p) => p.t !== "text" || p.text.trim());
  return parts.length === 1 && parts[0].t === "math" ? parts[0].src : null;
}

export const SHOWS = /(?<![=:<>!≠])=\s*$/;

/** A cell as typed with the unit its result is shown in: `N := q*L = kN`. */
export function withTypedUnit(typed: string, raw: string, unit: string | undefined): string {
  const math = unit && onlyMath(raw);
  if (!math || !SHOWS.test(math)) return typed;
  return typed.endsWith("$") ? `${typed.slice(0, -1)} ${unit}$` : `${typed} ${unit}`;
}

/** The unit typed after the `=` of a cell that is only math, and the cell without it. */
export function splitTypedUnit(
  typed: string,
  known: (name: string) => boolean = () => false,
): { typed: string; unit?: string } {
  // `M/2 = kN*m`, of names the document has
  const shown = /^([^=$`]*[^=$`:<>!≠]=)\s*([^=$`]+)$/u.exec(typed);
  if (shown && !isFormula(typed) && asks(shown[1], known) && onlyUnits(shown[2], known))
    return { typed: shown[1], unit: shown[2].trim() };
  typed = withColon(typed, known);
  const whole = /^\s*\$([^$]+)\$\s*$/.exec(typed);
  const math = whole ? whole[1] : DEFINITION.test(typed) && !typed.includes("$") ? typed : null;
  const m = math && /^([^"]*(?<![=:<>!≠])=)(?!=)\s*('?[\p{L}°%‰][\p{L}\p{N}°%‰'.*·/^()\s-]*)$/u.exec(math);
  if (!m) return { typed };
  return { typed: whole ? `$${m[1]}$` : m[1], unit: m[2].trim() };
}

/** A cell whose definitions ask for their result too, for a unit or a display to act on. */
export const askingResult = (raw: string): string =>
  isFormula(raw)
    ? raw
    : raw.replace(/\$`([^`]*)`/g, (all, math: string) =>
        /^\s*\p{L}[\p{L}\p{N}_.]*\s*:=\s*\S/u.test(math) &&
        !SHOWS.test(math) &&
        !/(→|->)\s*$/.test(math) &&
        !readChoice(math)
          ? `$\`${math.trimEnd()} =\``
          : all,
      );

/** The cell and the piece of math in it that `<table>:m<n>` is. */
export function mathCell(rows: readonly (readonly string[])[], n: number): { r: number; c: number; k: number } | null {
  let at = 0;
  for (const [r, row] of rows.entries())
    for (const [c, cell] of row.entries()) {
      const count = cellParts(String(cell)).filter((p) => p.t === "math").length;
      if (n < at + count) return { r, c, k: n - at };
      at += count;
    }
  return null;
}

/** A cell with its math number `k` written anew. */
export function replaceMath(raw: string, k: number, write: (math: string) => string): string {
  let at = 0;
  return raw.replace(/\$`([^`]*)`/g, (all, math: string) => (math.trim() && at++ === k ? `$\`${write(math)}\`` : all));
}

/** A choice in a cell: `sec := choice(W, "W310×52", 2)`, or `d := choice([10 mm; 12 mm], "12 mm")`. */
export interface CellChoice {
  name: string;
  /** The table it picks from, or else the options written out. */
  source?: string;
  options?: string[];
  value?: string;
  column?: number;
}

/** Cut at the commas and semicolons outside brackets and quotes. */
function splitArgs(text: string): string[] {
  const out: string[] = [];
  let [depth, from] = [0, 0];
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      for (i++; i < text.length && text[i] !== '"'; i++) if (text[i] === "\\") i++;
    } else if ("([{".includes(ch)) depth++;
    else if (")]}".includes(ch)) depth--;
    else if ((ch === "," || ch === ";") && !depth) {
      out.push(text.slice(from, i));
      from = i + 1;
    }
  }
  out.push(text.slice(from));
  return out.map((s) => s.trim());
}

export function readChoice(math: string): CellChoice | null {
  const m = /^\s*(\p{L}[\p{L}\p{N}_.]*)\s*:=\s*choice\s*\(([^]*)\)\s*$/u.exec(math);
  if (!m) return null;
  const [from = "", value, column] = splitArgs(m[2]);
  const list = /^\[([^]*)\]$/.exec(from);
  const text = value && /^"([^]*)"$/.exec(value);
  const picked = text ? text[1].replace(/\\(.)/g, "$1") : value?.replaceAll("'", "");
  return {
    name: m[1],
    ...(list || !from ? { options: splitArgs(list?.[1] ?? "").filter(Boolean) } : { source: from }),
    ...(picked && { value: picked }),
    ...(Number(column) > 1 && { column: Number(column) }),
  };
}

export function writeChoice(c: CellChoice): string {
  // a backtick would end the math it is in
  const quoted = (s: string) => `"${s.replace(/[`\n]/g, " ").replace(/[\\"]/g, "\\$&")}"`;
  const from = c.options ? `[${c.options.map((o) => o.replaceAll("`", "")).join("; ")}]` : (c.source ?? "");
  const args = [from, ...(c.value || c.column ? [quoted(c.value ?? "")] : []), ...(c.column ? [String(c.column)] : [])];
  return `${c.name} := choice(${args.join(", ")})`;
}
