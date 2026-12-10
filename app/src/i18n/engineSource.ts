// The engine's messages as its Rust source writes them, for the tests that keep the engine catalogs
// (engine/*.ts) in step with the engine. Pure text processing: the caller reads the files.
//
// A template is a Rust format string with its placeholders normalised: `{}` and `{:.3}` become
// `{1}`, `{2}`… in order, `{name}` and `{name:?}` stay `{name}`, and a `const NAME: &str` the crate
// defines is written out in full. These are the keys of the engine catalogs.

/** The macros and functions whose first string is an error message. */
const MESSAGE_CALLS =
  /\b(?:bail!|EvalError::new|ParseError::new|internal)\(\s*(?:format!\(\s*)?"((?:[^"\\]|\\[\s\S])*)"/g;

/**
 * Functions given a phrase that goes into a message (`as_num(v, "the step")`, `same_dim(a, b, "add")`):
 * every string literal among their arguments is a phrase to translate.
 */
const PHRASE_FUNCTIONS = [
  "as_int",
  "as_num",
  "as_scalar",
  "check",
  "finite",
  "function_arg",
  "ident",
  "line_number",
  "numbers",
  "one_dim",
  "part",
  "quantities",
  "same_dim",
  "uniform",
  "var_name",
  "with_gaps",
];

/**
 * The single words that go into messages (`cannot {verb} …`, `the number of {noun}`). Any other lone
 * word given to a phrase function is a name (`findrows`, `x`) and stays as it is.
 */
const WORDS = ["add", "subtract", "compare", "mix", "row", "rows", "column", "columns", "cols"];

/** Files whose prose is never part of a message: the constants' and units' descriptions. */
const PROSE_SKIPPED = ["/constants.rs", "/unit_names.rs", "/tests.rs"];

/** Functions whose every string literal is a phrase: the names of kinds of value and of dimensions. */
const PHRASE_BODIES = ["kind", "describe_dim"];

/**
 * Messages made by wrapping another (`constraint 2: …`, `x axis: …`), and the parser's position,
 * with the file each is in. They are format strings like any other, but not in a call above.
 */
export const WRAPPERS: [file: string, rust: string][] = [
  ["quire-ast/src/parser.rs", "{} (at character {})"],
  ["quire-eval/src/format.rs", "{name} ({unit})"],
  ["quire-eval/src/worksheet.rs", "constraint {}: {message}"],
  ["quire-eval/src/worksheet.rs", "{at}: {e}"],
  ["quire-eval/src/worksheet.rs", "{at}: {e} (and {more})"],
  ["quire-eval/src/worksheet.rs", "series {}: {e}"],
  ["quire-eval/src/worksheet.rs", "x axis: {}"],
  ["quire-eval/src/plot3d.rs", "{name} axis: {}"],
  ["quire-eval/src/symbolic/limit.rs", "no series at {x} = {}: {e}"],
  ["quire-eval/src/symbolic/mod.rs", "the integral at {x} = {}: {e}"],
];

/** A Rust string literal's text: escapes undone, a `\` line continuation joined. */
export function unescape(lit: string): string {
  return lit.replace(/\\\n\s*/g, "").replace(/\\(.)/g, (_, c: string) => ({ n: "\n", t: "\t" })[c] ?? c);
}

/** A format string as a catalog key (see the top of this file); `consts` are the crate's `&str` constants. */
export function normalise(format: string, consts: Record<string, string> = {}): string {
  let n = 0;
  return format
    .replace(/\{\{|\}\}|\{(\w*)(?::[^}]*)?\}/g, (whole, name: string | undefined) => {
      if (whole === "{{") return "\u0000";
      if (whole === "}}") return "\u0001";
      if (!name) return `{${++n}}`;
      if (/^\d+$/.test(name)) return `{${Number(name) + 1}}`;
      return consts[name] !== undefined ? consts[name] : `{${name}}`;
    })
    .replace(/\u0000/g, "{")
    .replace(/\u0001/g, "}");
}

/** The text between the bracket at `open` and the one that closes it, skipping strings. */
function inside(src: string, open: number): string {
  const [o, c] = src[open] === "{" ? ["{", "}"] : ["(", ")"];
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    const ch = src[i];
    if (ch === '"') {
      for (i++; i < src.length && src[i] !== '"'; i++) if (src[i] === "\\") i++;
    } else if (ch === o) depth++;
    else if (ch === c && --depth === 0) return src.slice(open + 1, i);
  }
  return "";
}

const literals = (src: string) => [...src.matchAll(/"((?:[^"\\]|\\[\s\S])*)"/g)].map((m) => unescape(m[1]));

/**
 * The string literals of Rust source, in order: comments, char literals (`'"'`), lifetimes and raw
 * strings are read past so that none is taken for a string.
 */
export function stringLiterals(src: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === "/" && src[i + 1] === "/") i = src.indexOf("\n", i) < 0 ? src.length : src.indexOf("\n", i);
    else if (c === "/" && src[i + 1] === "*") i = src.indexOf("*/", i + 2) + 1 || src.length;
    else if (c === "'") {
      // a char literal ('a', '\'', '\u{2264}') or a lifetime ('a): skip a char literal whole
      const m = /^'(?:\\u\{[0-9a-fA-F]+\}|\\.|[^\\'])'/u.exec(src.slice(i, i + 12));
      if (m) i += m[0].length - 1;
    } else if (c === "r" && /^r#*"/.test(src.slice(i, i + 8)) && !/\w/.test(src[i - 1] ?? "")) {
      const hashes = /^r(#*)"/.exec(src.slice(i))![1];
      const end = src.indexOf(`"${hashes}`, i + hashes.length + 2);
      out.push(src.slice(i + hashes.length + 2, end));
      i = end + hashes.length;
    } else if (c === '"') {
      let j = i + 1;
      for (; j < src.length && src[j] !== '"'; j++) if (src[j] === "\\") j++;
      out.push(unescape(src.slice(i + 1, j)));
      i = j;
    }
  }
  return out;
}

/** Whether a literal reads as words (two or more, not counting placeholders and function names), not code. */
export function isProse(text: string): boolean {
  const words = text.replace(/\{[^}]*\}/g, " ").match(/(?<![\w'.\\])[A-Za-z]{2,}(?![\w(])/g) ?? [];
  return words.length >= 2 && text.includes(" ");
}

/** A file's code before its first `#[cfg(test)]` inline module, with its comments (and so its doc examples) gone. */
const withoutTests = (src: string) =>
  src.split(/#\[cfg\(test\)\]\s*(?:pub(?:\([\w ]+\))? )?mod \w+ \{/)[0].replace(/^\s*\/\/.*$/gm, "");

/**
 * Every message and phrase the engine writes, as catalog keys: `files` are the crates' sources
 * (path relative to `crates/`, text). A message that is nothing but a placeholder is left out.
 */
export function engineTemplates(files: [path: string, text: string][]): Set<string> {
  const out = new Set<string>();
  const consts: Record<string, Record<string, string>> = {};
  for (const [path, text] of files) {
    const crate = path.split("/")[0];
    consts[crate] ??= {};
    for (const m of text.matchAll(/const ([A-Z_][A-Z0-9_]*): &(?:'static )?str = "((?:[^"\\]|\\[\s\S])*)";/g))
      consts[crate][m[1]] = unescape(m[2]);
  }
  const add = (crate: string, format: string) => {
    const key = normalise(format, consts[crate]);
    if (/^[\w.]+$/.test(key) && !WORDS.includes(key)) return;
    if (!/^\{\w+\}$/.test(key) && /[a-z]/i.test(key.replace(/\{\w+\}/g, ""))) out.add(key);
  };
  for (const [path, text] of files) {
    const crate = path.split("/")[0];
    const src = withoutTests(text);
    for (const m of src.matchAll(MESSAGE_CALLS)) add(crate, unescape(m[1]));
    if (!PROSE_SKIPPED.some((f) => path.endsWith(f)))
      for (const lit of stringLiterals(src))
        if (isProse(lit) || /^\d+( or \d+)? arguments?\b/.test(lit)) add(crate, lit);
    for (const f of PHRASE_FUNCTIONS)
      for (const m of src.matchAll(new RegExp(`(?<![\\w:.])${f}\\(`, "g"))) {
        if (/fn\s+$/.test(src.slice(0, m.index))) continue;
        for (const lit of literals(inside(src, m.index! + f.length))) add(crate, lit);
      }
    for (const f of PHRASE_BODIES)
      for (const m of src.matchAll(new RegExp(`fn ${f}\\b[^{]*\\{`, "g"))) {
        for (const lit of literals(inside(src, m.index! + m[0].length - 1))) add(crate, lit);
      }
  }
  for (const [, rust] of WRAPPERS) out.add(normalise(rust));
  for (const w of WORDS) if (files.some(([, text]) => withoutTests(text).includes(`"${w}"`))) out.add(w);
  return out;
}
