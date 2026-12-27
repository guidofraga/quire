// Text regions are stored as Djot. The editor loads the HTML the backend renders from it
// (`djot_html`) and writes Djot back with `toDjot`; a round trip must give back the source.
import { history, undo } from "prosemirror-history";
import { AllSelection, EditorState, TextSelection } from "prosemirror-state";
import { describe, expect, it } from "vitest";
import cases from "./richtext.cases.json?raw";
import { escapeText, literalText } from "./djotText";
import { commands, fromHtml, isLiteral, linkAt, normalizeHref, parseEditable, toDjot } from "./richtext";

// [Djot, what `quire_service::render_djot_editable` returns for it, what the editor writes
// when it rewrites it]. The Rust tests in `text.rs` check the HTML, and that the rewrite reads
// the same, for every construct the renderer handles.
const CASES = JSON.parse(cases) as { djot: string; html: string; written: string }[];

describe("Djot → editor → Djot", () => {
  it.each(CASES.map((c) => [c.djot, c] as const))("%j comes back byte for byte", (_, c) => {
    const { doc, loaded } = parseEditable(c.html);
    expect(toDjot(doc, loaded)).toBe(c.djot);
  });

  it.each(CASES.map((c) => [c.djot, c] as const))("%j is rewritten as Djot that reads the same", (_, c) => {
    expect(toDjot(fromHtml(c.html))).toBe(c.written);
  });

  it("keeps what it can't edit as uneditable blocks", () => {
    const kept = CASES.filter((c) => c.html.split("data-keep").length === c.html.split("<div data-djot").length);
    expect(kept.length).toBeGreaterThan(10);
    for (const c of kept) expect(fromHtml(c.html).firstChild?.type.name).toBe("djot_block");
  });
});

/** The whole-document case: a heading, a paragraph with a link, a table, a list. */
const DOC = CASES[CASES.length - 1];

function edited(at: (s: EditorState) => EditorState) {
  const { doc, loaded } = parseEditable(DOC.html);
  return toDjot(at(EditorState.create({ doc })).doc, loaded);
}

/** The position just after the first occurrence of `text`. */
function after(state: EditorState, text: string): number {
  let pos = -1;
  state.doc.descendants((n, p) => {
    if (pos < 0 && n.isText && n.text!.includes(text)) pos = p + n.text!.indexOf(text) + text.length;
  });
  return pos;
}

describe("editing one block", () => {
  it("rewrites only that block", () => {
    const out = edited((s) => s.apply(s.tr.insertText("all ", after(s, "for "))));
    // the heading, the table and the list (with its `*` bullets) are as they were
    expect(out).toBe("# Loads\n\nSee [the docs](https://example.com) for all *q*.\n\n| a |\n|---|\n\n* one\n* two\n");
  });

  it("keeps the link when typing inside it", () => {
    const out = edited((s) => s.apply(s.tr.insertText("se", after(s, "the doc"))));
    expect(out).toBe(DOC.djot.replace("the docs", "the docses").replace(".\n\n\n|", ".\n\n|"));
  });

  it("writes a block typed in and undone as it was", () => {
    const out = edited((s) => {
      const pos = after(s, "two");
      const typed = s.apply(s.tr.insertText("!", pos));
      return typed.apply(typed.tr.delete(pos, pos + 1));
    });
    expect(out).toBe(DOC.djot);
  });

  it("keeps a table that is moved", () => {
    const out = edited((s) => {
      const table = s.doc.child(2);
      const start = s.doc.child(0).nodeSize + s.doc.child(1).nodeSize;
      return s.apply(s.tr.delete(start, start + table.nodeSize).insert(0, table));
    });
    expect(out).toBe("| a |\n|---|\n\n# Loads\n\nSee [the docs](https://example.com) for *q*.\n\n* one\n* two\n");
  });
});

describe("links", () => {
  const state = () => EditorState.create({ doc: fromHtml(DOC.html) });

  it("finds the whole link around the caret", () => {
    const s = state();
    const at = s.apply(s.tr.setSelection(TextSelection.create(s.doc, after(s, "the d"))));
    expect(linkAt(at)).toEqual({ from: after(s, "See "), to: after(s, "the docs"), href: "https://example.com" });
  });

  it("changes and removes a link", () => {
    let s = state();
    s = s.apply(s.tr.setSelection(TextSelection.create(s.doc, after(s, "the d"))));
    commands.link("https://quire.example")(s, (tr) => (s = s.apply(tr)));
    expect(toDjot(s.doc)).toContain("[the docs](https://quire.example) for");
    commands.link(null)(s, (tr) => (s = s.apply(tr)));
    expect(toDjot(s.doc)).toContain("See the docs for");
  });

  it("links the selection", () => {
    let s = state();
    s = s.apply(s.tr.setSelection(TextSelection.create(s.doc, after(s, "for "), after(s, "for ") + 1)));
    commands.link("#Loads")(s, (tr) => (s = s.apply(tr)));
    expect(toDjot(s.doc)).toContain("for [*q*](#Loads).");
  });

  it("reads a typed address as a web address unless it says otherwise", () => {
    expect(normalizeHref("example.com/a")).toBe("https://example.com/a");
    expect(normalizeHref("me@example.com")).toBe("mailto:me@example.com");
    expect(normalizeHref("#Loads")).toBe("#Loads");
    expect(normalizeHref("http://x.y")).toBe("http://x.y");
  });

  it("encodes parentheses so Djot doesn't end the address early", () => {
    let s = state();
    s = s.apply(s.tr.setSelection(TextSelection.create(s.doc, after(s, "the d"))));
    commands.link("https://en.wikipedia.org/wiki/Beam_(structure)")(s, (tr) => (s = s.apply(tr)));
    expect(toDjot(s.doc)).toContain("(https://en.wikipedia.org/wiki/Beam_%28structure%29)");
  });
});

describe("fonts from the format bar", () => {
  const para = () => EditorState.create({ doc: fromHtml("<p>The beam carries a load</p>") });
  const select = (s: EditorState, from: number, to = from) =>
    s.apply(s.tr.setSelection(TextSelection.create(s.doc, from, to)));
  const run = (s: EditorState, font: string | null) => {
    let out = s;
    commands.font(font)(s, (tr) => (out = s.apply(tr)));
    return out;
  };

  it("sets the selected words in a family as a span, and back in the document's", () => {
    let s = para();
    s = select(s, after(s, "The "), after(s, "beam"));
    s = run(s, "Quire Sans");
    expect(toDjot(s.doc)).toBe('The [beam]{font="Quire Sans"} carries a load');
    s = run(s, "Arial");
    expect(toDjot(s.doc)).toBe('The [beam]{font="Arial"} carries a load');
    s = run(s, null);
    expect(toDjot(s.doc)).toBe("The beam carries a load");
  });

  it("sets the paragraph's font with only a caret, keeping a span inside it", () => {
    let s = para();
    s = run(select(s, after(s, "The "), after(s, "beam")), "Times New Roman");
    s = run(select(s, after(s, "carr")), "Quire Sans");
    expect(toDjot(s.doc)).toBe('{font="Quire Sans"}\nThe [beam]{font="Times New Roman"} carries a load');
  });

  it("puts the whole paragraph back in the document font with only a caret, spans and all", () => {
    let s = EditorState.create({
      doc: fromHtml(
        '<p font="Quire Sans">The <span font="Arial">beam</span> carries</p><p>a <span font="Arial">load</span></p>',
      ),
    });
    s = run(select(s, after(s, "carr")), null);
    // the other paragraph keeps its span
    expect(toDjot(s.doc)).toBe('The beam carries\n\na [load]{font="Arial"}');
  });

  it("sets everything selected as its paragraphs, clearing the spans in them", () => {
    let s = EditorState.create({ doc: fromHtml('<p>a <span font="Arial">b</span></p><p>c</p>') });
    s = s.apply(s.tr.setSelection(new AllSelection(s.doc)));
    s = run(s, "Quire Sans");
    expect(toDjot(s.doc)).toBe('{font="Quire Sans"}\na b\n\n{font="Quire Sans"}\nc');
  });

  it("is one step to undo", () => {
    let s = EditorState.create({ doc: fromHtml("<p>The beam</p>"), plugins: [history()] });
    s = select(s, after(s, "The "), after(s, "beam"));
    s = run(s, "Quire Sans");
    undo(s, (tr) => (s = s.apply(tr)));
    expect(toDjot(s.doc)).toBe("The beam");
  });

  it("reads a span's font back from the editor's HTML, quotes and all", () => {
    expect(toDjot(fromHtml('<p>x <span font="Quire Sans">y</span></p>'))).toBe('x [y]{font="Quire Sans"}');
    expect(toDjot(fromHtml('<p><span font="">y</span></p>'))).toBe("y");
  });
});

// Earlier HTML, without the source of each block: everything is rewritten
const LEGACY: [string, string][] = [
  ["{.title}\n# Report", '<section class="title" id="Report">\n<h1>Report</h1>\n</section>'],
  ["#### Four", '<section id="Four">\n<h4>Four</h4>\n</section>'],
  ["Use ``a`b`` here", "<p>Use <code>a`b</code> here</p>"],
  ["> quoted\n>\n> two", "<blockquote>\n<p>quoted</p>\n<p>two</p>\n</blockquote>"],
];

describe("toDjot", () => {
  it.each(LEGACY)("%j", (djot, html) => {
    expect(toDjot(fromHtml(html))).toBe(djot);
  });

  it("drops empty paragraphs", () => {
    expect(toDjot(fromHtml("<p>a</p><p></p><p>b</p>"))).toBe("a\n\nb");
  });

  it("ignores colours and sizes that are not plain values", () => {
    expect(toDjot(fromHtml('<p><span color="red;x:y" size="9pt">t</span></p>'))).toBe("t");
  });

  it("keeps text that looks like the start of a list, a div or a rule literal", () => {
    const para = (t: string) => toDjot(fromHtml(`<p>${t}</p>`));
    expect(para("a) first")).toBe("a\\) first");
    expect(para("(iv) fourth")).toBe("\\(iv\\) fourth");
    expect(para("+ plus")).toBe("\\+ plus");
    expect(para("::: note")).toBe("\\::: note");
    expect(para("---")).toBe("\\---");
  });
});

describe("isLiteral", () => {
  it("is true only when writing the text back changes nothing", () => {
    expect(isLiteral("Plain words, numbers 1.5 and don't")).toBe(true);
    expect(isLiteral('Say "hi"')).toBe(false);
    expect(isLiteral("a. first")).toBe(false);
    // paragraphs go through the parser, or they would open run together
    expect(isLiteral("One paragraph.\n\nAnother one.")).toBe(false);
  });
});

describe("escapeText", () => {
  it("escapes everything Djot would read as markup", () => {
    expect(escapeText('a*b_c [d] {e} `f` ~g^ $h <i> #j |k "l" \\')).toBe(
      'a\\*b\\_c \\[d\\] \\{e\\} \\`f\\` \\~g\\^ \\$h \\<i\\> \\#j \\|k \\"l\\" \\\\',
    );
  });
});

describe("heading styles", () => {
  const styled = (html: string, word: string, style: "h1" | "h2" | "title" | "body") => {
    let s = EditorState.create({ doc: fromHtml(html) });
    s = s.apply(s.tr.setSelection(word ? TextSelection.create(s.doc, after(s, word)) : new AllSelection(s.doc)));
    let steps = 0;
    commands.style(style)(s, (tr) => ((s = s.apply(tr)), steps++));
    expect(steps).toBeLessThan(2); // one undo
    return toDjot(s.doc);
  };
  const LIST = "<ol><li><p>Loads</p></li><li><p>Beam</p></li><li><p>Checks</p></li></ol>";

  it("takes a list item out of its list", () => {
    expect(styled("<ol><li><p>Loads</p></li></ol>", "Loads", "h1")).toBe("# Loads");
    expect(styled("<ol><li><p>Loads</p></li></ol>", "", "h2")).toBe("## Loads");
    expect(styled("<ul><li><p>a</p><ul><li><p>deep</p></li></ul></li></ul>", "deep", "h1")).toMatch(/^# deep$/m);
  });

  it("leaves the other items in the list", () => {
    const out = styled(LIST, "Beam", "h1");
    expect(out).toMatch(/^1\. Loads$/m);
    expect(out).toMatch(/^# Beam$/m);
    expect(out).toMatch(/^\d\. Checks$/m);
  });

  it("makes every item a heading when the whole box is selected", () => {
    expect(styled(LIST, "", "h1")).toBe("# Loads\n\n# Beam\n\n# Checks");
    expect(styled(`<p>Before</p>${LIST}`, "", "h1").match(/^# /gm)).toHaveLength(4);
  });

  it("drops a number typed by hand, which the document writes itself", () => {
    expect(styled("<p>1. Loads</p>", "Loads", "h1")).toBe("# Loads");
    expect(styled("<p>2.1. Loads</p>", "Loads", "h2")).toBe("## Loads");
    // a quantity or a year is not a number of the heading
    expect(styled("<p>3 beams</p>", "beams", "h1")).toBe("# 3 beams");
    expect(styled("<p>2024. A year</p>", "year", "h1")).toBe("# 2024\\. A year");
    expect(styled("<p>1. Loads</p>", "Loads", "title")).toContain("1\\. Loads");
  });

  it("keeps a list as it is in the body style", () => {
    expect(styled(LIST, "Beam", "body")).toMatch(/^2\. Beam$/m);
  });
});

describe("literalText", () => {
  it("reads as the same words", () => {
    expect(literalText("1. Introdução")).toBe("1\\. Introdução");
    expect(literalText("- a_b")).toBe("\\- a\\_b");
    expect(literalText("The span ")).toBe("The span ");
  });
});
