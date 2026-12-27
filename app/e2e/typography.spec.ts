// End to end: document typography. New documents are typeset (styles.typography 2: Quire Text,
// math at the text's size, a heading scale); a document saved before keeps the look it had.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "./test";
import { choose } from "./select";
import { pane } from "./pane";

const REGIONS = [
  { id: "ttl", kind: "text", at: [0, 0], text: "{.title}\n# Beam design" },
  { id: "par", kind: "text", at: [0, 60], text: "The beam is simply supported." },
  { id: "hda", kind: "text", at: [0, 100], text: "# Data" },
  { id: "mth", kind: "math", at: [0, 150], expr: "L := 7 m" },
];

/** Computed font of a region's text, its heading, and its math, in px. */
async function fonts(page: Page) {
  await page.evaluate(() => document.fonts.ready);
  return page.evaluate(() => {
    // by what they say: a paste gives regions new ids
    const css = (words: string, sel: string) => {
      const region = [...document.querySelectorAll(`.region.${sel === "math" ? "math" : "text"}`)].find((r) =>
        r.textContent?.includes(words),
      );
      const el = region?.querySelector(sel);
      if (!el) throw new Error(`no ${sel} in "${words}"`);
      const s = getComputedStyle(el);
      return { family: s.fontFamily, size: parseFloat(s.fontSize) };
    };
    return {
      text: css("simply supported", ".text-body p"),
      title: css("Beam design", ".text-body h1"),
      heading: css("Data", ".text-body h1"),
      math: css("7", "math"),
      quireText: document.fonts.check('10pt "Quire Text"'),
    };
  });
}

test("a new document is typeset: Quire Text, math at the text's size, a heading scale", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Blank document/ }).click();
  await page.mouse.click(700, 250);
  // the regions as another Quire window puts them on the clipboard
  const b64 = Buffer.from(JSON.stringify({ quire: 1, regions: REGIONS })).toString("base64");
  await page.evaluate((html) => {
    const dt = new DataTransfer();
    dt.setData("text/html", html);
    const e = new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true });
    (document.activeElement ?? document.body).dispatchEvent(e);
  }, `<div data-quire-clip="${b64}"><p>text</p></div>`);
  await expect(page.locator(".region.math math")).toBeVisible();

  const f = await fonts(page);
  expect(f.quireText).toBe(true);
  expect(f.text.family).toMatch(/^"?Quire Text"?,/);
  expect(f.math.family).toMatch(/^"?Quire Math"?,/);
  // 10.5 pt = 14 px; math at the same size, so the x-heights of the two STIX faces match
  expect(f.text.size).toBeCloseTo(14, 1);
  expect(f.math.size).toBeCloseTo(14, 1);
  // title 20 pt, first-level heading 14 pt
  expect(f.title.size).toBeCloseTo((20 * 96) / 72, 0);
  expect(f.heading.size).toBeCloseTo((14 * 96) / 72, 0);
});

test("a document saved before typeset defaults keeps its look", async ({ page }) => {
  const dir = join(mkdtempSync(join(tmpdir(), "quire-typography-")), "Old.quire");
  mkdirSync(dir);
  // no styles.typography: written before it existed
  const doc = { format: "quire/1", meta: { title: "Old" }, page: { view: "pages", paper: "A4" }, regions: REGIONS };
  writeFileSync(join(dir, "document.json"), JSON.stringify(doc));
  await page.goto(`/?open=${encodeURIComponent(dir)}`);
  await expect(page.locator(".region.math math")).toBeVisible();

  const f = await fonts(page);
  // the system's sans-serif at 10 pt, as every document had it
  expect(f.text.family).not.toContain("Quire Text");
  expect(f.text.family).toMatch(/apple-system|system-ui|BlinkMacSystemFont/);
  expect(f.text.size).toBeCloseTo((10 * 96) / 72, 1);
  // math drawn at 1.2 times its 10 pt size, headings at the text's size, the title 1.8 times it
  expect(f.math.size).toBeCloseTo((12 * 96) / 72, 1);
  expect(f.heading.size).toBeCloseTo(f.text.size, 1);
  expect(f.title.size).toBeCloseTo(f.text.size * 1.8, 1);
});

// capitals: Quire Sans sets them 14 % narrower than Quire Text (lower case only 1 %), so the two
// faces wrap this in clearly different numbers of lines
const LONG =
  "SIMPLY SUPPORTED STEEL BEAM UNDER A UNIFORM LOAD, CHECKED TO EN 1993-1-1 WITH THE RECOMMENDED " +
  "NATIONAL VALUES. THE COMPRESSION FLANGE IS RESTRAINED BY THE FLOOR, SO LATERAL-TORSIONAL " +
  "BUCKLING DOES NOT GOVERN THE DESIGN OF THE MEMBER.";

/** A typeset report with one of each part the document's face reaches, in the page view. */
function report(styles: Record<string, unknown> = {}) {
  const dir = join(mkdtempSync(join(tmpdir(), "quire-fonts-")), "Fonts.quire");
  mkdirSync(dir);
  const doc = {
    format: "quire/1",
    meta: { title: "Fonts" },
    styles: { typography: 2, ...styles },
    page: { view: "pages", paper: "A4", header: { left: "{title}", right: "Page {page}" } },
    regions: [
      // narrow, so the faces wrap it in clearly different numbers of lines; the text under it
      // starts just below it, where a taller paragraph pushes it down
      { id: "par", kind: "text", at: [0, 0], width: 200, text: `${LONG} ${LONG}` },
      { id: "nxt", kind: "text", at: [0, 420], text: "Below the paragraph." },
      { id: "mth", kind: "math", at: [300, 0], expr: "L := 7 m", note: "span" },
      {
        id: "tbl",
        kind: "table",
        at: [300, 60],
        header: { row: true },
        rows: [
          ["Load", "Value"],
          ["Dead", "4.5 kN/m"],
        ],
        caption: { text: "Design loads", position: "above" },
      },
    ],
  };
  writeFileSync(join(dir, "document.json"), JSON.stringify(doc));
  return dir;
}

/** The computed families of each part of the page, and where the paragraph and the text below it sit. */
async function parts(page: Page) {
  return page.evaluate(() => {
    const family = (sel: string) => {
      const el = document.querySelector(sel);
      if (!el) throw new Error(`no ${sel}`);
      return getComputedStyle(el).fontFamily;
    };
    const box = (id: string) =>
      (document.querySelector(`[data-region="${id}"]`) as HTMLElement).getBoundingClientRect();
    return {
      text: family('[data-region="par"] .text-body p'),
      note: family('[data-region="mth"] .note'),
      caption: family('[data-region="tbl"] .caption'),
      sheet: family('[data-region="tbl"] .sheet'),
      header: family(".page-hf"),
      math: family('[data-region="mth"] math'),
      par: box("par"),
      next: box("nxt"),
    };
  });
}

const doc = (page: Page) =>
  page.evaluate(
    () =>
      (window as unknown as { __quire: { state: { doc: { styles?: Record<string, unknown> } } } }).__quire.state.doc,
  );

test("Document Settings switches the whole page to the sans, and the page lays out again", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 1200 });
  await page.goto(`/?open=${encodeURIComponent(report())}`);
  await expect(page.locator('[data-region="mth"] .note')).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const before = await parts(page);
  for (const f of [before.text, before.note, before.caption, before.sheet, before.header])
    expect(f).toMatch(/^"?Quire Text"?,/);

  // right-click the paper away from the regions: Document Settings…
  const sheet = (await page.locator(".sheet").first().boundingBox())!;
  await page.mouse.click(sheet.x + sheet.width / 2, sheet.y + sheet.height - 150, { button: "right" });
  await page.getByRole("menuitem", { name: "Document Settings…" }).click();
  await pane(page, "Typography");
  const font = page.getByRole("combobox", { name: "Font", exact: true });
  await expect(font).toHaveAttribute("data-value", "serif");
  await choose(page, font, "sans");

  await expect.poll(async () => (await parts(page)).text).toMatch(/^"?Quire Sans"?,/);
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => document.fonts.check('10pt "Quire Sans"'))).toBe(true);
  const after = await parts(page);
  for (const f of [after.text, after.note, after.caption, after.sheet, after.header])
    expect(f).toMatch(/^"?Quire Sans"?, "?Quire Math"?/);
  // the math stays Quire Math, whose x-height the sans shares within 3 %
  expect(after.math).toMatch(/^"?Quire Math"?,/);
  expect((await doc(page)).styles).toEqual({ typography: 2, body: { font: "Quire Sans" } });

  // the sans's narrower capitals wrap the paragraph in fewer lines
  const gap = (p: Awaited<ReturnType<typeof parts>>) => Math.round(p.next.top - p.par.bottom);
  await expect.poll(async () => (await parts(page)).par.height).toBeLessThan(before.par.height - 10);
  const sans = await parts(page);
  expect(gap(sans)).toBeGreaterThanOrEqual(0);

  // a larger size, then the wider serif: each time the paragraph grows, it is measured again and
  // the text under it moves down to stay clear of it
  const size = page.getByRole("spinbutton", { name: "Size (pt)" });
  await size.fill("14");
  await size.press("Enter");
  await expect.poll(async () => (await parts(page)).par.height).toBeGreaterThan(sans.par.height * 1.25);
  await expect.poll(async () => gap(await parts(page))).toBeGreaterThanOrEqual(0);
  // pushed: the paragraph now reaches past where the text under it was
  expect((await parts(page)).par.bottom).toBeGreaterThan(before.next.top);
  expect((await doc(page)).styles).toEqual({ typography: 2, body: { font: "Quire Sans", size: 14 } });
  await size.fill("");
  await size.press("Enter");
  await expect.poll(async () => Math.round((await parts(page)).par.height)).toBe(Math.round(sans.par.height));

  // back to the serif, stored as nothing, as before the font was chosen
  await choose(page, font, "serif");
  await expect.poll(async () => (await parts(page)).text).toMatch(/^"?Quire Text"?,/);
  await expect.poll(async () => Math.round((await parts(page)).par.height)).toBe(Math.round(before.par.height));
  await expect.poll(async () => gap(await parts(page))).toBeGreaterThanOrEqual(0);
  expect((await doc(page)).styles).toEqual({ typography: 2 });
});

test("a custom font is typed by name, and the bundled faces stand in where it is missing", async ({ page }) => {
  await page.goto(`/?open=${encodeURIComponent(report())}`);
  await expect(page.locator('[data-region="mth"] .note')).toBeVisible();
  await page.evaluate(() =>
    (window as unknown as { __quire: { runCommand: (id: string) => void } }).__quire.runCommand("document_settings"),
  );
  await pane(page, "Typography");
  await choose(page, page.getByRole("combobox", { name: "Font", exact: true }), "custom");
  const family = page.getByRole("textbox", { name: "Font family" });
  await expect(family).toHaveValue("");
  await family.fill("No Such Font");
  await family.press("Enter");
  await expect
    .poll(async () => (await parts(page)).note)
    .toMatch(/^"?No Such Font"?, "?Quire Text"?, "?Quire Math"?, serif$/);
  expect((await doc(page)).styles).toEqual({ typography: 2, body: { font: "No Such Font" } });
  await expect(page.getByRole("combobox", { name: "Font", exact: true })).toHaveAttribute("data-value", "custom");
});
