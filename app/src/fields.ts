// The fields of a header or footer (`{page}`, `{date}`, `{title}` …) worked out for a page, and
// the same fields filled in where text is shown: in text regions and table cells. Also result
// fields (`{= M}`), the value a variable has at the end of the document, worked out by the engine.
import { esc, nameHtml, valueHtml } from "./math";
import { type FieldContext, fillFields } from "./pages";
import { spokenExpr } from "./speech";
import { layout, localized, sectionOn, state } from "./store";
import { engineText } from "./i18n/engine";

/** The number the first page carries (Document ▸ Page ▸ Page numbers). */
export const startNumber = () => (state.doc.page?.pageNumber as { start?: number } | undefined)?.start ?? 1;

function fileLabel(): string {
  return state.path?.replace(/\/+$/, "").split("/").pop() ?? "Untitled.quire";
}

/** A list of names or words as it reads; a file may hold one text, or anything else (nothing). */
export const joined = (v: unknown): string =>
  Array.isArray(v) ? v.map(String).join(", ") : typeof v === "string" ? v : "";

/** The values fields take on page `k` (0-based). */
export function fieldContext(k: number, pages: number): FieldContext {
  const meta = state.doc.meta ?? {};
  return {
    page: startNumber() + k,
    pages,
    file: fileLabel(),
    title: localized(meta.title, meta.lang),
    author: joined(meta.authors),
    company: String(meta.company ?? ""),
    lang: meta.lang,
    now: new Date(),
  };
}

/** `text` with its fields filled in as on page `k` (0-based), of `pages`. */
export function fill(text: string | undefined, k: number, pages: number): string {
  if (!text) return "";
  const c = fieldContext(k, pages);
  if (text.includes("{section}")) c.section = sectionOn(layout(), k, c.lang);
  return fillFields(text, c);
}

/** `text` with its fields filled in for a region on page `k`; the page count is the document's. */
export const fillOnPage = (text: string, k: number) =>
  text.includes("{") ? fill(text, k, layout().contentPages) : text;

/** Fill the fields in the text of an element's HTML, leaving code and math as written. */
export function fillTextFields(root: HTMLElement, k: number) {
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const t = n as Text;
    if (t.nodeValue?.includes("{") && !t.parentElement?.closest("code, pre, math, .raw")) nodes.push(t);
  }
  for (const t of nodes) {
    const filled = fillOnPage(t.nodeValue ?? "", k);
    if (filled !== t.nodeValue) t.nodeValue = filled;
  }
}

// ---------------------------------------------------------------------------
// Result fields: `{= M}`, `{= M in kN*m}`
// ---------------------------------------------------------------------------

/**
 * The result fields in plain text, as [start, end) offsets: `{=`, then anything but braces,
 * backticks, backslashes and line breaks, then `}`; not an escaped brace (`\{=`), nor Djot's
 * highlight (`{=text=}`). The engine reads them alike (`field_spans` in quire-service's text.rs).
 */
export function fieldSpans(s: string): [number, number][] {
  const out: [number, number][] = [];
  const re = /\{=([^{}`\\\r\n]+)\}/g;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    let slashes = 0;
    while (s[m.index - 1 - slashes] === "\\") slashes++;
    const inner = m[1].trim();
    if (slashes % 2 === 1 || !inner || inner.endsWith("=")) {
      // try again just after this `{=`, as the engine does
      re.lastIndex = m.index + 2;
      continue;
    }
    out.push([m.index, m.index + m[0].length]);
  }
  return out;
}

/** A result field: `{= M}` or `{= M in kN*m}` (the unit is converted to, as a result's is). */
export function resultField(name: string, unit = ""): string {
  return unit.trim() ? `{= ${name} in ${unit.trim()}}` : `{= ${name}}`;
}

/** The name a field asks for, as typed (`M_Ed` in `{= M_Ed in kN}`). */
function fieldName(src: string): string {
  return (
    src
      .replace(/^\{=\s*/, "")
      .replace(/\}$/, "")
      .trim()
      .split(/\s+/)[0] ?? ""
  );
}

/**
 * A result field drawn: the value (`<region>:v<n>` in the engine's report) as math, as the
 * variable's own result shows it; on an error, the name marked as an error in math is, with
 * the message as its tooltip.
 */
export function resultFieldHtml(id: string, src: string): string {
  const v = state.views[id];
  if (v?.result && !v.error) {
    const said = esc(spokenExpr(v.result, v.units));
    return `<span class="qfield" data-field="${esc(id)}" role="img" aria-label="${said}">${valueHtml(v.result, v.units)}</span>`;
  }
  // before the first report, nothing; an error is marked in the text, never thrown
  if (!v) return `<span class="qfield" data-field="${esc(id)}" data-src="${esc(src)}"></span>`;
  const name = fieldName(src);
  const message = engineText(v.error) ?? "no value";
  // `M_Ed` typed in text is drawn as the subscripted name it stands for, as the math draws it
  const shown = /^[\p{L}][\p{L}\p{N}_.]*$/u.test(name) ? nameHtml(name.replace("_", "."), "variable") : esc(src);
  return `<span class="qfield field-error" data-field="${esc(id)}" data-src="${esc(src)}" title="${esc(message)}" role="img" aria-label="${esc(`${name || src}: ${message}`)}">${shown}</span>`;
}

/** Fill the result-field placeholders (`<span data-field>`) of a text region's HTML. */
export function fillResultFields(root: HTMLElement) {
  for (const span of root.querySelectorAll<HTMLElement>("span.qfield[data-field]")) {
    const src = span.dataset.src ?? "";
    const tmp = root.ownerDocument.createElement("span");
    tmp.innerHTML = resultFieldHtml(span.dataset.field!, src);
    const drawn = tmp.firstElementChild as HTMLElement;
    span.className = drawn.className;
    for (const a of ["title", "role", "aria-label"]) {
      const value = drawn.getAttribute(a);
      if (value === null) span.removeAttribute(a);
      else span.setAttribute(a, value);
    }
    span.innerHTML = drawn.innerHTML;
  }
}

/**
 * The HTML of a table's text cell with its result fields drawn; `first` is the number of the
 * cell's first field in the table (`<table id>:v<n>`, counted row by row over text cells).
 */
export function cellWithFields(text: string, tableId: string, first: number, plain: (s: string) => string): string {
  let out = "";
  let at = 0;
  fieldSpans(text).forEach(([a, b], k) => {
    out += plain(text.slice(at, a)) + resultFieldHtml(`${tableId}:v${first + k}`, text.slice(a, b));
    at = b;
  });
  return out + plain(text.slice(at));
}

/** The number of each text cell's first result field in a table's rows (`=` formulas have none). */
export function fieldNumbers(rows: readonly (readonly unknown[])[]): number[][] {
  let n = 0;
  return rows.map((row) =>
    row.map((cell) => {
      const first = n;
      if (typeof cell === "string" && !cell.startsWith("=")) n += fieldSpans(cell).length;
      return first;
    }),
  );
}
