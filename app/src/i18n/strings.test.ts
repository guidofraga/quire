// Words written into the interface's code instead of looked up with t() (#11). Parses the UI's
// sources and lists, for each file, user-visible text that isn't in a catalog: JSX text, the
// attributes a person sees or hears (aria-label, title, placeholder…), `label:`/`title:` fields of
// menu and command entries, and toasts (`flash`, `announce`). A line marked `i18n-ignore` is skipped
// (a brand name, a symbol, a sample a user types); so is text with no lowercase word, such as "PDF",
// "A4" or "⌘K".
import { parse } from "@babel/parser";
import { describe, expect, test } from "vitest";

interface Fs {
  readFileSync(p: string, enc: string): string;
  readdirSync(p: string): string[];
}
const fs: Fs = await import(/* @vite-ignore */ "node:" + "fs");
const SRC = decodeURIComponent(import.meta.url.replace(/^file:\/\//, "")).replace(/i18n\/[^/]*$/, "");

/**
 * Not translated yet (phase 2 of #11): math read aloud (speech.ts, mathPlace.ts, describe.ts),
 * and the symbol catalogue's names. The rest of the chrome is checked.
 */
const LATER = new Set(["speech.ts", "mathPlace.ts", "describe.ts", "insert.ts"]);

/** Attributes whose text a person sees or hears. */
const ATTRS = new Set([
  "aria-label",
  "aria-description",
  "aria-roledescription",
  "aria-valuetext",
  "title",
  "placeholder",
  "alt",
  "label",
  "hint",
  "plain",
]);
/** Fields of menu entries, commands, options. */
const FIELDS = new Set(["label", "title", "hint", "placeholder", "detail", "description", "aria"]);
/** Calls that show or speak their first argument. */
const CALLS = new Set(["flash", "announce", "spoken", "spokenNow", "setStatus"]);

/** Text with a word in it; not a catalog key such as `menu.copy`. */
const words = (s: string) => /\p{Ll}{2,}/u.test(s) && !/^[a-z]\w*(\.\w+)+$/.test(s);

type Node = { type: string; loc?: { start: { line: number } }; [k: string]: unknown };

function literal(n: Node | undefined): string | undefined {
  if (!n) return undefined;
  if (n.type === "StringLiteral") return n.value as string;
  if (n.type === "TemplateLiteral")
    return (n.quasis as { value: { cooked: string } }[]).map((q) => q.value.cooked).join("{}");
  if (n.type === "JSXExpressionContainer") return literal(n.expression as Node);
  return undefined;
}

/** The untranslated text in one file, as `line: text`. */
export function untranslated(file: string, source: string): string[] {
  const ast = parse(source, { sourceType: "module", plugins: ["jsx", "typescript"] });
  const lines = source.split("\n");
  const found: string[] = [];
  const report = (n: Node, text: string) => {
    const line = n.loc?.start.line ?? 0;
    if (!words(text) || lines[line - 1]?.includes("i18n-ignore") || lines[line - 2]?.includes("i18n-ignore-next"))
      return;
    found.push(`${file}:${line}: ${text.trim().replace(/\s+/g, " ")}`);
  };
  const visit = (n: unknown): void => {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) return n.forEach(visit);
    const node = n as Node;
    switch (node.type) {
      case "JSXText":
        report(node, node.value as string);
        break;
      case "JSXAttribute": {
        const name = (node.name as Node).name as string;
        const text = literal(node.value as Node);
        if (ATTRS.has(name) && text !== undefined) report(node, text);
        break;
      }
      case "ObjectProperty": {
        const key = node.key as Node;
        const name = (key.name ?? key.value) as string;
        const text = literal(node.value as Node);
        if (FIELDS.has(name) && text !== undefined) report(node, text);
        break;
      }
      case "ArrayExpression": {
        // an option of a menu or select: `["dots", "Dots"]`
        const els = node.elements as Node[];
        const [value, text] = [literal(els[0]), literal(els[1])];
        if (els.length === 2 && value !== undefined && text !== undefined && /^\p{Lu}/u.test(text)) report(node, text);
        break;
      }
      case "CallExpression": {
        const callee = node.callee as Node;
        const args = node.arguments as Node[];
        if (callee.type === "Identifier" && CALLS.has(callee.name as string)) {
          const text = literal(args[0]);
          if (text !== undefined) report(node, text);
        }
        break;
      }
    }
    for (const [k, v] of Object.entries(node)) if (k !== "loc" && k !== "start" && k !== "end") visit(v);
  };
  visit(ast.program);
  return found;
}

const sources = fs
  .readdirSync(SRC)
  .filter((f) => /\.tsx?$/.test(f) && !/\.test\.ts$/.test(f) && !LATER.has(f) && !f.endsWith(".d.ts"));

describe("the interface's words go through t()", () => {
  test("the check finds text, attributes, entries and toasts", () => {
    const sample = `const m = [{ label: "Copy" }];
      flash("Saved");
      const A = () => <button title="Close" aria-label="Close dialog">Insert</button>;
      const B = () => <span title="PDF">⌘K</span>; // no words
      const C = () => <b>Quire</b>; // i18n-ignore`;
    expect(untranslated("x.tsx", sample).map((s) => s.replace(/^x\.tsx:\d+: /, ""))).toEqual([
      "Copy",
      "Saved",
      "Close",
      "Close dialog",
      "Insert",
    ]);
  });

  test.each(sources)("%s", (file) => {
    expect(untranslated(file, fs.readFileSync(SRC + file, "utf8"))).toEqual([]);
  });
});
