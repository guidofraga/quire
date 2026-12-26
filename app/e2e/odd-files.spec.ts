// Damaged on purpose: every field of every kind of region, and of the document, given values no
// version of Quire writes. The document opens, says what it can't draw in its place at worst, and
// what is beside it still works. A new kind of region, or a new field, goes in WHOLE.
import { expect, type Page, test } from "./test";

const WHOLE: Record<string, unknown>[] = [
  {
    kind: "math",
    expr: "M := 2 kN*3 m",
    show: "value",
    note: "a _note_",
    notePosition: "below",
    display: { unit: "kN*m", decimals: 2, notation: "fixed", mode: "formula-result" },
    style: { size: 12, color: "#0a6", font: "serif" },
    background: "#fff3bf",
    border: true,
    keep: true,
    hideInput: false,
    disabled: false,
  },
  { kind: "text", text: "Some *text*, $`1 + 1 =` and {= L}", width: 300, style: { size: 12, ref: "body" }, keep: true },
  {
    kind: "table",
    name: "T",
    rows: [
      ["a", "$`d := choice([1 mm; 2 mm])`"],
      ["2 m", "=A2*2"],
    ],
    header: { row: true, column: false },
    columns: [{ width: 90, align: "right", unit: "m", decimals: 1 }],
    formats: {
      A1: {
        bold: true,
        size: 12,
        align: "left",
        valign: "top",
        unit: "m",
        decimals: 1,
        top: "thin",
        display: "formula",
      },
    },
    merged: ["A1:B1"],
    lines: "grid",
    display: { decimals: 2 },
    caption: { text: "A table", position: "above" },
  },
  { kind: "image", src: "assets/0123456789abcdef.png", size: [120, 80], caption: { text: { en: "A picture" } } },
  {
    kind: "plot2d",
    size: [320, 200],
    series: [
      {
        y: "sin(x)",
        x: "x",
        range: "0..5",
        label: "sine",
        style: { color: "#0a6", width: 1.5, dash: "dashed", draw: "line" },
      },
    ],
    axes: { visible: true, x: { unit: "m", label: "x", min: 0, max: 5, log: false }, y: { min: -1 } },
    grid: true,
    legend: "top-right",
    aspect: "equal",
    extrema: true,
    animate: { var: "t", over: "[1; 2]", fps: 20 },
    palette: "smath",
    caption: { text: "A plot", position: "below", numbered: true },
  },
  {
    kind: "plot3d",
    size: [300, 200],
    series: [
      { surface: "x*y", xrange: "0..1", yrange: "0..1", label: "s" },
      { parametric: ["cos(t)", "sin(t)", "t"], range: "0..4" },
    ],
    axes: { x: { unit: "m" } },
    camera: { azimuth: -50, elevation: 25, distance: 3 },
  },
  { kind: "toc", of: "headings", title: "Contents" },
  { kind: "toc", of: "checks", title: "Checks" },
  { kind: "toc", of: "inputs", title: "Inputs" },
  { kind: "toc", of: "revisions", title: "Revisions" },
  { kind: "solve", guesses: ["x := 1"], given: ["x^2 == 4"], find: "x", method: "find" },
  { kind: "choice", name: "s", options: ["1 mm", "2 mm"], source: "T", column: 1, value: "1 mm", index: "i" },
  {
    kind: "area",
    title: "An area",
    height: 80,
    collapsed: false,
    regions: [{ id: "in", kind: "math", at: [10, 20], expr: "3 + 3" }],
  },
  { kind: "data", src: "data.csv", name: "D", sheet: "S", range: "A1:B2" },
  { kind: "pagebreak" },
  { kind: "legacy", text: "old" },
];

const DOCUMENT = {
  meta: {
    title: "T",
    authors: ["Ana"],
    company: "ACME",
    lang: "en",
    review: {
      prepared: { name: "Ana", date: "2026-12-20", mark: "00" },
      revisions: [{ rev: "A", date: "2026-12-20", description: "First", by: "Ana" }],
      comments: [{ id: "1", region: "ok", by: "Ana", date: "2026-12-20", text: "Why?" }],
    },
  },
  page: {
    paper: "A4",
    orientation: "portrait",
    margins: { top: "20mm", right: 60, bottom: "20mm", left: "25mm" },
    view: "pages",
    header: { left: "{title}", center: "x", right: "{page}", rule: true, even: { left: "y" } },
    footer: { left: "{date}", image: { src: "assets/0123456789abcdef.png", height: 20, at: "left" } },
    firstPage: { header: false },
    pageNumber: { start: 1, style: "roman" },
    backgrounds: [{ pages: "1", src: "assets/0123456789abcdef.png", fit: "page" }],
  },
  styles: {
    body: { size: 11, font: "serif" },
    math: { size: 11, color: "#000000" },
    typography: 2,
    numbering: { headings: "1.1", figures: "Figure {n} –" },
  },
  settings: {
    display: {
      decimals: 3,
      resultUnits: "si",
      notation: "auto",
      sigFigs: 4,
      mode: "formula-result",
      groupDigits: true,
    },
    calc: { angle: "rad", precision: "double" },
    units: { system: "SI", prefer: { force: "kN" }, quietNames: ["m"], marked: true },
  },
  units: { tf: "9.80665 kN" },
};

const ODD = [null, 7, -1, 1e9, "x", "", true, [], {}, [null], [[null]], [{}], { a: null }, ["x", 7]];

/** Every place in `v` that can be given another value. */
const places = (v: unknown, at: (string | number)[] = []): (string | number)[][] =>
  v && typeof v === "object"
    ? Object.entries(v).flatMap(([k, x]) => {
        const here = [...at, Array.isArray(v) ? Number(k) : k];
        return [here, ...places(x, here)];
      })
    : [];

function put(o: object, at: (string | number)[], v: unknown) {
  const copy = structuredClone(o) as any;
  let into = copy;
  for (const k of at.slice(0, -1)) into = into[k];
  into[at.at(-1)!] = v;
  return copy as Record<string, unknown>;
}

type Case = { what: string; doc: Record<string, unknown> };
const OK = { id: "ok", kind: "math", at: [36, 36], expr: "1 + 1", show: "value" };

/** Opens one document as a file is: what went wrong, one line each, or null when it is refused. */
const openOne = ({ what, doc }: Case) =>
  (async () => {
    const load = (name: string) => import(/* @vite-ignore */ `/src/${name}.ts`);
    const [store, { api }] = [await load("store"), await load("api")];
    const thrown = () => ((window as any).__errors ?? []) as string[];
    const frame = () => new Promise((r) => setTimeout(r, 0));
    const out: string[] = [];
    let read: any;
    try {
      read = await api.openJson(doc);
    } catch {
      return null;
    }
    const before = thrown().length;
    try {
      store.loadDoc(read, null);
      await frame();
      const report = await api.report(read);
      store.setState({ report, views: Object.fromEntries(report.regions.map((v: any) => [v.id, v])) });
      await frame();
    } catch (e) {
      return [`${what}: ${(e as Error).message}`];
    }
    for (const el of document.querySelectorAll(".draw-failed")) {
      const id = el.closest("[data-region]")?.getAttribute("data-region");
      out.push(`${what} ${(doc.regions as any[]).find((r) => r.id === id)?.what ?? id}: not drawn`);
    }
    if (!document.querySelector('[data-region="ok"]')) out.push(`${what}: the rest is gone`);
    const real = thrown()
      .slice(before)
      .find((e) => !e.includes("ResizeObserver"));
    if (real) out.push(`${what}: ${real.split("\n")[0]}`);
    return out;
  })();

async function open(page: Page, cases: Case[]): Promise<string[]> {
  await page.goto("/");
  await page.waitForFunction(() => "__quire" in window);
  const out: string[] = [];
  let opened = 0;
  const todo = [...cases];
  for (let one = todo.shift(); one; one = todo.shift()) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const slow = new Promise<"stuck">((r) => (timer = setTimeout(() => r("stuck"), 10_000)));
    const found = await Promise.race([page.evaluate(openOne, one), slow]);
    clearTimeout(timer);
    const regions = one.doc.regions as Record<string, unknown>[];
    // refused with a reason, as a file is; one field may have the others refused with it
    if (found === "stuck") {
      if (regions.length <= 2) return [...out, `${one.what} ${regions[1]?.what ?? ""}: stuck`];
      await page.goto("/");
      await page.waitForFunction(() => "__quire" in window);
    }
    if (found === null || found === "stuck") {
      const { what, doc } = one;
      if (regions.length > 2)
        todo.unshift(...regions.slice(1).map((r) => ({ what, doc: { ...doc, regions: [regions[0], r] } })));
      continue;
    }
    opened++;
    out.push(...found);
    // what failed may have taken the page with it, and would hide the next
    if (found.length) {
      await page.goto("/");
      await page.waitForFunction(() => "__quire" in window);
    }
  }
  expect(opened).toBeGreaterThan(0);
  return out;
}

const name = (r: Record<string, unknown>) => (r.of ? `${r.kind}/${r.of}` : String(r.kind));

for (const whole of WHOLE)
  test(`a damaged ${name(whole)} opens, whatever field is wrong`, async ({ page }) => {
    const fields = places(whole).filter((at) => at[0] !== "kind");
    // the wrong fields of one value side by side, each in a region of its own
    const cases = ODD.map((v) => ({
      what: JSON.stringify(v),
      doc: {
        format: "quire/1",
        regions: [
          OK,
          ...fields.map((at, i) => ({
            ...put(whole, at, v),
            id: `bad${i}`,
            at: [36, 90 + 300 * i],
            what: at.join("."),
          })),
        ],
      },
    }));
    expect((await open(page, cases)).slice(0, 20)).toEqual([]);
  });

test("a document with damaged settings opens, whatever is wrong", async ({ page }) => {
  const regions = [OK, { id: "s", kind: "toc", of: "revisions", at: [36, 90] }];
  const cases = places(DOCUMENT).flatMap((at) =>
    ODD.map((v) => ({
      what: `${at.join(".")} = ${JSON.stringify(v)}`,
      doc: { format: "quire/1", ...put(DOCUMENT, at, v), regions },
    })),
  );
  test.setTimeout(120_000);
  expect((await open(page, cases)).slice(0, 40)).toEqual([]);
});
