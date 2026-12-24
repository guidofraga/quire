import { beforeEach, describe, expect, it } from "vitest";
import {
  cellWithFields,
  fieldNumbers,
  fieldSpans,
  fillOnPage,
  fillResultFields,
  fillTextFields,
  resultField,
  resultFieldHtml,
  joined,
} from "./fields";
import { escapeText } from "./richtext";
import { loadDoc, setState } from "./store";
import type { Doc, Expr, RegionView } from "./types";

const doc: Doc = {
  format: "quire/1",
  meta: { title: "Beam report", authors: ["A. Engineer"], company: "Acme" },
  regions: [{ id: "t", kind: "text", at: [0, 0], text: "x" }],
};

describe("fields in text and table cells", () => {
  beforeEach(() => loadDoc(structuredClone(doc), "/tmp/Report.quire"));

  it("fills the header and footer fields as on the page the text is on", () => {
    expect(fillOnPage("{title} by {author}, {company}", 0)).toBe("Beam report by A. Engineer, Acme");
    expect(fillOnPage("Page {page} of {pages}", 2)).toBe("Page 3 of 1");
    expect(fillOnPage("{date}", 0)).toBe(new Date().toLocaleDateString(undefined));
    expect(fillOnPage("{file}", 0)).toBe("Report.quire");
  });

  it("leaves other braces and plain text as they are", () => {
    expect(fillOnPage("{nope} and {1+2}", 0)).toBe("{nope} and {1+2}");
    expect(fillOnPage("plain", 0)).toBe("plain");
  });

  it("fills the text of rendered Djot, but not code", () => {
    const el = document.createElement("div");
    el.innerHTML = "<p>Issued {date} for <em>{title}</em> <code>{title}</code></p>";
    fillTextFields(el, 0);
    expect(el.textContent).toBe(`Issued ${new Date().toLocaleDateString(undefined)} for Beam report {title}`);
  });
});

describe("result fields", () => {
  // 81 kN·m, as the engine reports `M =` (`81 'kN*'m`)
  const value: Expr = {
    t: "Binary",
    c: ["Juxt", { t: "Num", c: "81" }, { t: "Binary", c: ["Mul", { t: "Unit", c: "kN" }, { t: "Unit", c: "m" }] }],
  };
  const view = (id: string, more: Partial<RegionView>) => ({ id, error: null, result: null, units: [], ...more });
  beforeEach(() => {
    loadDoc(structuredClone(doc), "/tmp/Report.quire");
    setState("views", {
      "t:v0": view("t:v0", { result: value, resultText: "81 'kN*'m" }),
      "t:v1": view("t:v1", { input: { t: "Ident", c: "Mx" }, error: "Mx is not defined; did you mean M?" }),
    } as unknown as Record<string, RegionView>);
  });

  const spans = (s: string) => fieldSpans(s).map(([a, b]) => s.slice(a, b));

  it("finds fields as the engine does", () => {
    expect(spans("M = {= M_Ed} or {=M in kN*m}.")).toEqual(["{= M_Ed}", "{=M in kN*m}"]);
    // Djot's highlight, an escaped brace, an unclosed or empty one: not fields
    expect(spans("{=marked=} \\{= M} {= M {= } {=}")).toEqual([]);
    expect(spans("{={= α} \\\\{= β}")).toEqual(["{= α}", "{= β}"]);
    expect(resultField("M_Ed")).toBe("{= M_Ed}");
    expect(resultField("M_Ed", " kN*m ")).toBe("{= M_Ed in kN*m}");
  });

  it("draws the value as math, read as words", () => {
    const html = resultFieldHtml("t:v0", "{= M}");
    expect(html).toContain("<math>");
    expect(html).toContain(">81<");
    expect(html).toMatch(/aria-label="81 kilonewton/);
    expect(html).not.toContain("field-error");
  });

  it("marks an unknown name as an error with the message as its tooltip, never throws", () => {
    const html = resultFieldHtml("t:v1", "{= Mx}");
    expect(html).toContain('class="qfield field-error"');
    expect(html).toContain('title="Mx is not defined; did you mean M?"');
    expect(html).toContain("<mi>Mx</mi>");
    // not a name: shown as typed
    setState("views", "t:v2", view("t:v2", { error: "{= 1+} doesn't name a variable" }) as unknown as RegionView);
    expect(resultFieldHtml("t:v2", "{= 1+}")).toContain("{= 1+}");
    // no report yet: an empty placeholder
    expect(resultFieldHtml("t:v9", "{= M}")).toBe('<span class="qfield" data-field="t:v9" data-src="{= M}"></span>');
  });

  it("fills the placeholders of rendered text and keeps them live", () => {
    const el = document.createElement("div");
    el.innerHTML = `<p>Governing <span class="qfield" data-field="t:v0" data-src="{= M}"></span>, <span class="qfield" data-field="t:v1" data-src="{= Mx}"></span></p>`;
    fillResultFields(el);
    const [ok, bad] = el.querySelectorAll<HTMLElement>("span.qfield");
    expect(ok.querySelector("math")).not.toBeNull();
    expect(bad.className).toBe("qfield field-error");
    expect(bad.title).toContain("not defined");
    // the value changes: the same span is filled again
    setState("views", "t:v1", view("t:v1", { result: { t: "Num", c: "2" }, resultText: "2" }) as unknown as RegionView);
    fillResultFields(el);
    expect(bad.className).toBe("qfield");
    expect(bad.hasAttribute("title")).toBe(false);
    expect(bad.textContent).toBe("2");
  });

  it("numbers table cells' fields row by row, skipping formulas", () => {
    expect(
      fieldNumbers([
        ["{= a} {= b}", "=A1", "x"],
        ["{= c}", "{= d}"],
      ]),
    ).toEqual([
      [0, 2, 2],
      [2, 3],
    ]);
    const html = cellWithFields("M <{= M}> ok", "t", 0, (s) => s.replace(/</g, "&lt;"));
    expect(html.startsWith("M &lt;<span")).toBe(true);
    expect(html.endsWith("</span>> ok")).toBe(true);
  });

  it("are written to Djot as typed, everything else escaped", () => {
    expect(escapeText("{= M_Ed} is *max* {= V in kN*m} {date} \\{= x}")).toBe(
      // a backslash typed before a field makes it text: both are escaped, and it stays text
      "{= M_Ed} is \\*max\\* {= V in kN*m} \\{date\\} \\\\\\{= x\\}",
    );
  });
});

it("reads a list of names, a single one, and nothing from anything else", () => {
  expect(joined(["Ana", "Bruno"])).toBe("Ana, Bruno");
  expect(joined("Ana")).toBe("Ana");
  for (const odd of [undefined, null, 3, {}]) expect(joined(odd)).toBe("");
});
