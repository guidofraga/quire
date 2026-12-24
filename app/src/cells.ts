// What the text cells of a spreadsheet table may hold besides plain text: live math
// (`` $`M.Sd =` ``, `` $`q := 5 kN/m` ``), result fields (`{= M}`), bold (`{*…*}`) and italic
// (`{_…_}`). The engine reads them alike (crates/quire-service/src/cells.rs).
import { esc, prettyValue } from "./math";
import { fieldSpans, resultFieldHtml } from "./fields";
import { textMathml } from "./mathDraw";
import { spokenMath } from "./speech";
import { state } from "./store";
import { engineText } from "./i18n/engine";

export type Part =
  | { t: "text"; text: string; bold: boolean; italic: boolean }
  /** `src`: the math, or the field with its braces. */
  | { t: "math" | "field"; src: string };

type Token = { t: "text" | "math" | "field"; src: string } | { t: "mark"; src: string; italic: boolean; open: boolean };

const MARKS: Record<string, { italic: boolean; open: boolean }> = {
  "{*": { italic: false, open: true },
  "*}": { italic: false, open: false },
  "{_": { italic: true, open: true },
  "_}": { italic: true, open: false },
};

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
  for (const italic of [false, true]) {
    let opened: Token | null = null;
    for (const t of tokens) {
      if (t.t !== "mark" || t.italic !== italic) continue;
      if (t.open) opened ??= t;
      else if (opened) {
        paired.add(opened).add(t);
        opened = null;
      }
    }
  }

  const out: Part[] = [];
  let [bold, italic] = [false, false];
  for (const t of tokens) {
    if (t.t === "math" || t.t === "field") {
      out.push({ t: t.t, src: t.src });
      continue;
    }
    if (t.t === "mark" && paired.has(t)) {
      if (t.italic) italic = t.open;
      else bold = t.open;
      continue;
    }
    const last = out.at(-1);
    if (last?.t === "text" && last.bold === bold && last.italic === italic) last.text += t.src;
    else out.push({ t: "text", text: t.src, bold, italic });
  }
  return out;
}

/** Whether a cell holds anything but plain text (or a formula). */
export const isMarkedUp = (parts: Part[]) => parts.some((p) => p.t !== "text" || p.bold || p.italic);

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

/** Live math in a cell, drawn as in text. */
function mathHtml(id: string, src: string): string {
  const v = state.views[id];
  if (!v?.input) {
    const said = engineText(v?.error);
    return `<code class="raw${said ? " cell-math-error" : ""}"${said ? ` title="${esc(said)}"` : ""}>${esc(src)}</code>`;
  }
  const message = engineText(v.error);
  const said = esc(spokenMath(v.input, v.result, v.units, v.constants, v.symbolic) + (message ? `: ${message}` : ""));
  return `<span class="qmath${message ? " inline-error" : ""}" role="img" aria-label="${said}"${message ? ` title="${esc(message)}"` : ""}>${textMathml({ ...v, input: v.input }, null)}</span>`;
}

/** The HTML of a cell with its marks, math and fields drawn; `plain` draws its text. */
export function cellPartsHtml(parts: Part[], table: string, first: First, plain: (s: string) => string): string {
  let { math, field } = first;
  return parts
    .map((p) => {
      if (p.t === "math") return mathHtml(`${table}:m${math++}`, p.src);
      if (p.t !== "text") return resultFieldHtml(`${table}:v${field++}`, p.src);
      const text = p.italic ? `<em>${plain(p.text)}</em>` : plain(p.text);
      return p.bold ? `<strong>${text}</strong>` : text;
    })
    .join("");
}

/** A cell as plain text, for other apps and CSV: its values worked out, its marks left out. */
export function cellPlain(parts: Part[], table: string, first: First, views = state.views): string {
  let { math, field } = first;
  return parts
    .map((p) => {
      if (p.t === "text") return p.text;
      const v = views[p.t === "math" ? `${table}:m${math++}` : `${table}:v${field++}`];
      const value = v?.resultText && !v.error ? prettyValue(v.resultText) : null;
      if (p.t === "field") return value ?? p.src;
      const core = p.src.replace(/\s*(?:→|->|(?<![=:<>!≠])=)\s*$/, "").trim();
      const shown = prettyValue(core);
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

/**
 * What is typed in a cell as it is kept: `$M_Sd =$` is math, and so is a whole cell that defines
 * something (`q := 5 kN/m`). Money and single dollars stay text: math has no space just inside its
 * dollars, and no digit after them.
 */
export function fromTyped(typed: string, kept: (name: string) => boolean = () => false): string {
  if (isFormula(typed) || typed.includes("`")) return typed;
  if (DEFINITION.test(typed) && !typed.includes("$")) return `$\`${subscripts(typed.trim(), kept)}\``;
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

/** A cell with bold or italic put on or taken off; formulas and empty cells stay as they are. */
export function withMark(raw: string, mark: "bold" | "italic", on: boolean): string {
  if (!raw.trim() || isFormula(raw)) return raw;
  const c = mark === "bold" ? "*" : "_";
  const bare = cellParts(raw).some((p) => p.t === "text" && p[mark])
    ? raw.replaceAll(`{${c}`, "").replaceAll(`${c}}`, "")
    : raw;
  // text that would become a formula without its marks keeps them
  if (!on) return isFormula(bare) ? raw : bare;
  return `{${c}${bare}${c}}`;
}

/** Whether all the text of a cell is bold, or italic. */
export const hasMark = (raw: string, mark: "bold" | "italic"): boolean => {
  const texts = cellParts(raw).filter((p) => p.t === "text" && p.text.trim());
  return texts.length > 0 && texts.every((p) => p.t === "text" && p[mark]);
};
