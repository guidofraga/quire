// End to end: math, variables, bold and lines in a table's cells (#302): a cell defines a
// variable the math below reads, text keeps symbols, and a table can draw only its rows' lines.
// Shortcuts press Meta: the test browser says it is a Mac, also on the Linux CI.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { idle } from "./idle";
import { classicMath } from "./prefs";
import { choose } from "./select";
import { expect, type Page, test } from "./test";

let dir = "";
test.beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "quire-cells-e2e-"));
});
test.afterEach(() => rmSync(dir, { recursive: true, force: true }));

async function openDoc(page: Page, table: object = {}, view = "canvas") {
  const doc = join(dir, "Cells.quire");
  mkdirSync(doc, { recursive: true });
  const blank = () => ["", ""];
  const regions = [
    { id: "t", kind: "table", at: [36, 36], rows: Array.from({ length: 5 }, blank), ...table },
    { id: "r", kind: "math", at: [36, 252], expr: "R := M.Sd/2", show: "value" },
  ];
  const settings = { display: { resultUnits: "working" } };
  writeFileSync(join(doc, "document.json"), JSON.stringify({ format: "quire/1", settings, page: { view }, regions }));
  await page.goto(`/?open=${encodeURIComponent(doc)}`);
  await expect(page.locator('[data-region="t"] td').first()).toBeVisible();
}

const table = (page: Page) => page.locator('[data-region="t"]');
const cell = (page: Page, r: number, c: number) => table(page).locator(`td[data-r="${r}"][data-c="${c}"]`);

const stored = (page: Page) =>
  page.evaluate(() => {
    type Doc = { regions: { id: string; rows?: string[][]; lines?: string; formats?: unknown; merged?: string[] }[] };
    const q = (window as unknown as { __quire: { state: { doc: Doc } } }).__quire;
    const t = q.state.doc.regions.find((r) => r.id === "t")!;
    return { rows: t.rows!, lines: t.lines, formats: t.formats, merged: t.merged };
  });

test("cells hold variables, symbols and bold, and the lines can be only across", async ({ page }) => {
  await classicMath(page);
  await openDoc(page);
  await cell(page, 0, 0).dblclick();
  const lines = [
    ["Design forces", ""],
    ["Axial force", "N_Sd := 10 kN"],
    ["Moment about $x$", "M_Sd := 5000 kN*cm"],
    ["Eccentricity", "$M_Sd/N_Sd =$"],
    ["Twice", "=2*B2"],
  ];
  for (const [label, value] of lines) {
    await page.keyboard.type(label);
    await page.keyboard.press("Tab");
    await page.keyboard.type(value);
    // Enter in a cell nothing was typed in would open it
    await page.keyboard.press(value ? "Enter" : "ArrowDown");
    await page.keyboard.press("Home");
  }
  await expect
    .poll(async () => (await stored(page)).rows.slice(1, 4))
    .toEqual([
      ["Axial force", "$`N.Sd := 10 kN`"],
      ["Moment about $`x`", "$`M.Sd := 5000 kN*cm`"],
      ["Eccentricity", "$`M.Sd/N.Sd =`"],
    ]);
  await expect(cell(page, 1, 1).locator("math")).toHaveCount(1);
  await expect(cell(page, 3, 1)).toContainText("500");
  // a spreadsheet formula reads the cell, and the math below the table reads its variable
  await expect(cell(page, 4, 1)).toContainText("20 kN");
  await expect(page.locator('[data-region="r"]')).toContainText("2500");
  // the symbol is a label, with nothing wrong
  await expect(table(page).locator(".inline-error")).toHaveCount(0);

  // bold on and off, on a formula's result too
  const weight = (r: number, c: number) => cell(page, r, c).evaluate((td) => getComputedStyle(td).fontWeight);
  await cell(page, 4, 0).click();
  await cell(page, 4, 1).click({ modifiers: ["Shift"] });
  await page.keyboard.press("Meta+b");
  await expect.poll(() => weight(4, 1)).toBe("700");
  await page.keyboard.press("Meta+b");
  await expect.poll(() => weight(4, 1)).toBe("400");

  // opened again, a cell reads as it was typed, and changing it changes the results
  await cell(page, 2, 1).dblclick();
  const input = page.locator(".cell-input");
  await expect(input).toHaveValue("M.Sd := 5000 kN*cm");
  await input.fill("M_Sd := 6000 kN*cm");
  await page.keyboard.press("Enter");
  await expect(page.locator('[data-region="r"]')).toContainText("3000");

  // the focus left on the table while a cell is open (a slow machine): the keys are the cell's
  await cell(page, 4, 0).dblclick();
  await expect(input).toBeFocused();
  await page.evaluate(() => document.querySelector<HTMLElement>(".region.editing .sheet-wrap")!.focus());
  await page.keyboard.type(" it");
  await page.evaluate(() => document.querySelector<HTMLElement>(".region.editing .sheet-wrap")!.focus());
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await stored(page)).rows[4][0]).toBe("Twice it");

  // only the lines across
  await page.keyboard.press("Escape");
  await table(page).locator("td").first().click();
  const side = () =>
    cell(page, 1, 1).evaluate((td) => [getComputedStyle(td).borderLeftColor, getComputedStyle(td).borderTopColor]);
  const inspector = page.locator(".inspector");
  if (!(await inspector.isVisible())) await page.keyboard.press("Meta+Alt+i");
  await inspector.getByLabel("Lines").click();
  await page.getByRole("option", { name: "Horizontal only" }).click();
  await expect.poll(async () => (await stored(page)).lines).toBe("rows");
  const [left, top] = await side();
  expect(left).toBe("rgba(0, 0, 0, 0)");
  expect(top).not.toBe(left);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
});

test("borders on single cells follow them, and paste with them", async ({ page }) => {
  await openDoc(page);
  await cell(page, 0, 0).dblclick();
  await page.keyboard.type("a");
  await page.keyboard.press("Enter");
  // a thick line under the first row, from the Inspector
  await cell(page, 0, 0).click();
  await cell(page, 0, 1).click({ modifiers: ["Shift"] });
  const inspector = page.locator(".inspector");
  if (!(await inspector.isVisible())) await page.keyboard.press("Meta+Alt+i");
  await expect(inspector).toContainText("Selection A1:B1");
  await inspector.getByLabel("Line", { exact: true }).click();
  await page.getByRole("option", { name: "Thick" }).click();
  await inspector.getByRole("button", { name: "Bottom", exact: true }).click();
  const thick = { A1: { bottom: "thick" }, B1: { bottom: "thick" } };
  await expect.poll(async () => (await stored(page)).formats).toEqual(thick);
  const under = (r: number) => cell(page, r, 0).evaluate((td) => getComputedStyle(td).borderBottomWidth);
  expect(await under(0)).toBe("2px");
  expect(await under(1)).toBe("1px");

  // a row above moves it down, and undo takes it back
  await cell(page, 0, 0).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Insert Row Above" }).click();
  await expect
    .poll(async () => (await stored(page)).formats)
    .toEqual({ A2: { bottom: "thick" }, B2: { bottom: "thick" } });
  await page.keyboard.press("Meta+z");
  await expect.poll(async () => (await stored(page)).formats).toEqual(thick);

  // copied to another place, the cell takes its line along
  await cell(page, 0, 0).click();
  await page.keyboard.press("ControlOrMeta+c");
  await cell(page, 3, 1).click();
  await page.keyboard.press("ControlOrMeta+v");
  await expect.poll(async () => (await stored(page)).formats).toEqual({ ...thick, B4: { bottom: "thick" } });
  expect((await stored(page)).rows[3][1]).toBe("a");
  await page.keyboard.press("Meta+z");

  // from the right-click menu: no lines on a cell, over the thick one beside it
  await cell(page, 1, 0).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Borders" }).click();
  await page.getByRole("menuitem", { name: "None", exact: true }).click();
  await expect
    .poll(async () => (await stored(page)).formats)
    .toEqual({ A2: { top: "none", right: "none", bottom: "none", left: "none" }, B1: { bottom: "thick" } });
});

test("cells merge without hiding a number, and follow rows", async ({ page }) => {
  await openDoc(page);
  await cell(page, 0, 0).dblclick();
  for (const line of ["Forces", "10 kN", "20 kN", "=SUM(A2:A3)"]) {
    await page.keyboard.type(line);
    await page.keyboard.press("Enter");
  }
  const merged = async () => (await stored(page)).merged;
  const merge = async (name = "Merge Cells") => page.locator(".inspector").getByRole("button", { name }).click();
  await cell(page, 0, 0).click();
  await cell(page, 0, 1).click({ modifiers: ["Shift"] });
  if (!(await page.locator(".inspector").isVisible())) await page.keyboard.press("Meta+Alt+i");
  await merge();
  await expect.poll(merged).toEqual(["A1:B1"]);
  await expect(cell(page, 0, 0)).toHaveAttribute("colspan", "2");
  await expect(cell(page, 0, 1)).toHaveCount(0);

  // down from the merge and back up to it
  await page.keyboard.press("ArrowDown");
  await expect(cell(page, 1, 0)).toHaveClass(/active/);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowUp");
  await expect(cell(page, 0, 0)).toHaveClass(/active/);

  // two numbers don't become one
  await cell(page, 1, 0).click();
  await cell(page, 2, 0).click({ modifiers: ["Shift"] });
  await merge();
  await expect(page.getByRole("status").filter({ hasText: "A merged cell keeps one content" })).toBeAttached();
  expect(await merged()).toEqual(["A1:B1"]);
  await expect(cell(page, 3, 0)).toContainText("30 kN");

  // a column put in the middle widens it; separated again, the text stays in the first cell
  await cell(page, 1, 0).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Insert Column Right" }).click();
  await expect.poll(merged).toEqual(["A1:C1"]);
  await cell(page, 0, 0).click();
  await merge("Unmerge Cells");
  await expect.poll(merged).toBeUndefined();
  expect((await stored(page)).rows[0]).toEqual(["Forces", "", ""]);

  // the first row of a merge deleted: what it shows stays
  await cell(page, 2, 0).click();
  await page.keyboard.press("Delete");
  await cell(page, 1, 0).click({ modifiers: ["Shift"] });
  await merge();
  await expect.poll(merged).toEqual(["A2:A3"]);
  await cell(page, 1, 1).click({ button: "right" });
  await page.getByRole("menuitem", { name: /^Delete Row/ }).click();
  await expect.poll(async () => (await stored(page)).rows.slice(0, 2).map((r) => r[0])).toEqual(["Forces", "10 kN"]);
  expect(await merged()).toBeUndefined();
  // the sum closed on the row that is left
  expect((await stored(page)).rows[2][0]).toBe("=SUM(A2:A2)");
  await expect(cell(page, 2, 0)).toContainText("10 kN");

  // a text that a formula reads isn't joined with another
  for (const [r, text] of [
    [0, "kN"],
    [1, '=IF(A1="Forces", 1, 2)'],
  ] as const) {
    await cell(page, r, 1).click();
    await page.keyboard.type(text);
    await page.keyboard.press("Enter");
  }
  await cell(page, 0, 0).click();
  await cell(page, 0, 1).click({ modifiers: ["Shift"] });
  await merge();
  await expect(page.locator(".toast")).toContainText("The formula in B2 reads one of these texts");
  expect((await stored(page)).rows[0].slice(0, 2)).toEqual(["Forces", "kN"]);
});

test("merged cells taller than a page close on each one", async ({ page }) => {
  await openDoc(
    page,
    {
      merged: ["A2:A71"],
      header: { row: true },
      rows: [["Group", "Value"], ...Array.from({ length: 70 }, (_, i) => [i ? "" : "All of them", `${i}`])],
    },
    "pages",
  );
  const heads = page.locator('tr:not(.ghost, .repeat) > td[data-c="0"][rowspan]:not([rowspan="1"])');
  await expect(heads).toHaveCount(2);
  const spans = await heads.evaluateAll((all) => all.map((td) => (td as HTMLTableCellElement).rowSpan));
  expect(spans[0] + spans[1]).toBe(70);
  // the text is on the first page, above its foot
  const [cellBox, text] = await Promise.all([heads.first().boundingBox(), page.getByText("All of them").boundingBox()]);
  expect(text!.y + text!.height).toBeLessThan(cellBox!.y + cellBox!.height);
});

test("the formulas of another table follow the rows of the one they read", async ({ page }) => {
  const path = join(dir, "Two.quire");
  mkdirSync(path, { recursive: true });
  const regions = [
    { id: "t", kind: "table", at: [36, 36], name: "loads", rows: [["Load"], ["10 kN"], ["20 kN"]] },
    { id: "s", kind: "table", at: [36, 252], rows: [["=SUM(loads!A2:A3)"], ["=loads!A3"]] },
    { id: "m", kind: "math", at: [36, 360], expr: "P := loads[3, 1]", show: "value" },
  ];
  const settings = { display: { resultUnits: "working" } };
  writeFileSync(join(path, "document.json"), JSON.stringify({ format: "quire/1", settings, regions }));
  await page.goto(`/?open=${encodeURIComponent(path)}`);
  const other = page.locator('[data-region="s"]');
  await expect(other).toContainText("30 kN");
  const formulas = () =>
    page.evaluate(() => {
      type Doc = { regions: { id: string; rows?: string[][] }[] };
      const q = (window as unknown as { __quire: { state: { doc: Doc } } }).__quire;
      return q.state.doc.regions.find((r) => r.id === "s")!.rows!.flat();
    });
  await cell(page, 0, 0).dblclick();
  await cell(page, 1, 0).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Insert Row Above" }).click();
  await expect.poll(formulas).toEqual(["=SUM(loads!A3:A4)", "=loads!A4"]);
  await expect(other).toContainText("30 kN");
  // the count of results it changed doesn't take the warning's place
  await idle(page);
  await expect(page.locator(".toast")).toContainText("Math reads loads by position");
  // one undo step for both tables
  await page.keyboard.press("Meta+z");
  await expect.poll(formulas).toEqual(["=SUM(loads!A2:A3)", "=loads!A3"]);
  expect((await stored(page)).rows).toHaveLength(3);
});

test("borders apply to the whole of a dragged selection, as in a spreadsheet", async ({ page }) => {
  const path = join(dir, "Lines.quire");
  mkdirSync(path, { recursive: true });
  const rows = ["a", "b", "c", "d"].map((r) => [1, 2, 3, 4].map((c) => `${r}${c}`));
  const regions = [{ id: "t", kind: "table", at: [36, 36], lines: "none", rows }];
  writeFileSync(join(path, "document.json"), JSON.stringify({ format: "quire/1", regions }));
  await page.goto(`/?open=${encodeURIComponent(path)}`);
  await cell(page, 0, 0).dblclick();
  const inspector = page.locator(".inspector");
  if (!(await inspector.isVisible())) await page.keyboard.press("Meta+Alt+i");
  const drag = async (from: [number, number], to: [number, number]) => {
    const [a, b] = [(await cell(page, ...from).boundingBox())!, (await cell(page, ...to).boundingBox())!];
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 6 });
    await page.mouse.up();
  };
  const border = (name: string) => inspector.getByRole("button", { name, exact: true }).click();
  const formats = async () => (await stored(page)).formats;

  // three cells in a row, a line round the three and none between them
  await drag([0, 0], [0, 2]);
  await expect(inspector).toContainText("Selection A1:C1");
  await border("Outside");
  const row = {
    A1: { top: "thin", bottom: "thin", left: "thin" },
    B1: { top: "thin", bottom: "thin" },
    C1: { top: "thin", right: "thin", bottom: "thin" },
  };
  await expect.poll(formats).toEqual(row);
  // the cells stay selected, to the eye too
  await expect(page.locator("table.sheet td.sel")).toHaveCount(3);

  // two by two: only the line across the middle, then only the one down it
  await drag([2, 1], [3, 2]);
  await expect(inspector).toContainText("Selection B3:C4");
  await border("Inside Horizontal");
  const across = { B3: { bottom: "thin" }, C3: { bottom: "thin" }, B4: { top: "thin" }, C4: { top: "thin" } };
  await expect.poll(formats).toEqual({ ...row, ...across });
  await page.keyboard.press("Meta+z");
  await expect.poll(formats).toEqual(row);
  await border("Inside Vertical");
  const down = { B3: { right: "thin" }, B4: { right: "thin" }, C3: { left: "thin" }, C4: { left: "thin" } };
  await expect.poll(formats).toEqual({ ...row, ...down });
});

/** The table of #302: a merged number, names on the left and what they hold on the right. */
const STEEL = {
  at: [36, 144],
  merged: ["A1:A5"],
  columns: [{ width: 60 }, { width: 190 }, { width: 230 }],
  rows: [
    ["1.4", "Steel", ""],
    ["", "Yield strength", "$`f.y := mat[2]`"],
    ["", "Gross area", "$`A.g := 20 cm^2`"],
    ["", "Axial force", "$`N.t := f.y*A.g/1.1 =`"],
    ["", "Area of a hole", "12"],
  ],
};
const GRADES = {
  id: "g",
  kind: "table",
  at: [36, 36],
  name: "Steels",
  header: { row: true },
  rows: [
    ["Steel", "fy"],
    ["Soft", "200 MPa"],
    ["Hard", "330 MPa"],
  ],
};

async function openSteel(page: Page, view = "canvas") {
  const doc = join(dir, "Steel.quire");
  mkdirSync(doc, { recursive: true });
  const regions = [
    GRADES,
    { id: "t", kind: "table", ...STEEL },
    { id: "r", kind: "math", at: [36, 320], expr: "R := N.t/2", show: "value", display: { unit: "kN" } },
  ];
  writeFileSync(join(doc, "document.json"), JSON.stringify({ format: "quire/1", page: { view }, regions }));
  await page.goto(`/?open=${encodeURIComponent(doc)}`);
  await expect(cell(page, 0, 0)).toBeVisible();
  const inspector = page.locator(".inspector");
  if (!(await inspector.isVisible())) await page.keyboard.press("Meta+Alt+i");
  return inspector;
}

test("a cell holds a choice, inserted, picked and changed without leaving the table", async ({ page }) => {
  const inspector = await openSteel(page);
  await cell(page, 0, 2).dblclick();
  await cell(page, 0, 2).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Insert Choice" }).click();
  await expect.poll(async () => (await stored(page)).rows[0][2]).toBe("$`sel := choice(Steels)`");
  await expect(cell(page, 0, 2).locator(".choice-value")).toHaveText("Soft");
  const name = inspector.getByLabel("Name").last();
  await name.fill("mat");
  await name.press("Enter");
  await expect(cell(page, 0, 2).locator(".choice-value")).toHaveText("Soft");
  // 200 MPa on 20 cm² over 1.1, halved
  await expect(page.locator('[data-region="r"]')).toContainText("181.8182");

  // with the keyboard, as in a spreadsheet
  await page.keyboard.press("Alt+ArrowDown");
  const list = page.locator(".choice-list");
  await expect(list).toBeVisible();
  await page.keyboard.type("ha");
  await page.keyboard.press("Enter");
  await expect(list).toHaveCount(0);
  await expect.poll(async () => (await stored(page)).rows[0][2]).toBe('$`mat := choice(Steels, "Hard")`');
  await expect(page.locator('[data-region="r"]')).toContainText("300kN");
  // the table is still being edited, with the keys its own
  await page.keyboard.press("ArrowDown");
  await expect(page.locator(".sheet-ref")).toHaveText("C2");
  await page.keyboard.press("Escape");

  // and with a click, on the page
  await cell(page, 0, 2).locator(".choice-field").click();
  await expect(list).toBeVisible();
  await list.getByRole("option", { name: /Soft/ }).click();
  await expect(page.locator('[data-region="r"]')).toContainText("181.8182");
  await page.keyboard.press("Meta+z");
  await expect(cell(page, 0, 2).locator(".choice-value")).toHaveText("Hard");
});

test("a cell's math takes a unit, decimals and a display of its own", async ({ page }) => {
  await classicMath(page);
  const inspector = await openSteel(page);
  await cell(page, 0, 2).dblclick();
  await page.keyboard.type('mat := choice(Steels, "Hard")');
  await page.keyboard.press("Enter");
  // typed after the =, as in a line of math; its result drawn first, not between the two clicks
  await idle(page);
  await cell(page, 3, 2).dblclick();
  const input = page.locator(".cell-input");
  await expect(input).toHaveValue("N.t := f.y*A.g/1.1 =");
  await input.press("End");
  await page.keyboard.type(" kN");
  await page.keyboard.press("Enter");
  await expect(cell(page, 3, 2)).toContainText("600kN");
  await expect.poll(async () => (await stored(page)).formats).toEqual({ C4: { unit: "kN" } });

  // from the cell's menu, in the Inspector, and drawn another way
  await cell(page, 3, 2).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Show Result In" }).click();
  await page.getByText("6·10⁵ N", { exact: true }).click();
  await expect(cell(page, 3, 2)).toContainText("6·105N");
  const unit = inspector.getByLabel("Unit").first();
  await unit.fill("MN");
  await unit.press("Enter");
  await expect(cell(page, 3, 2)).toContainText("0.6MN");
  await inspector.getByLabel("Display", { exact: true }).click();
  await page.getByRole("option", { name: /^Omit Formula/ }).click();
  await expect(cell(page, 3, 2)).not.toContainText("1.1");
  await expect(cell(page, 3, 2)).toContainText("0.6MN");

  // a definition shows a result once it is asked for in a unit
  await cell(page, 2, 2).click();
  await unit.fill("mm^2");
  // left by a click on another cell, it is still the first cell's
  await cell(page, 1, 1).click();
  await expect.poll(async () => (await stored(page)).rows[2][2]).toBe("$`A.g := 20 cm^2 =`");
  expect((await stored(page)).formats).toMatchObject({ C3: { unit: "mm^2" }, C4: { display: "name-result" } });
  expect(Object.keys((await stored(page)).formats as object)).toEqual(["C3", "C4"]);
  await expect(cell(page, 2, 2)).toContainText("2000mm");
});

test("the unit of a column goes to that column", async ({ page }) => {
  const inspector = await openSteel(page);
  await cell(page, 4, 1).dblclick();
  const unit = inspector.getByLabel("Unit").last();
  await unit.click();
  await expect(inspector.getByText("Column B")).toBeVisible();
  await unit.fill("cm");
  await unit.press("Enter");
  const columns = () =>
    page.evaluate(() => {
      type Doc = { regions: { id: string; columns?: { unit?: string }[] }[] };
      const q = (window as unknown as { __quire: { state: { doc: Doc } } }).__quire;
      return q.state.doc.regions.find((r) => r.id === "t")!.columns!.map((c) => c.unit ?? "");
    });
  await expect.poll(columns).toEqual(["", "cm", ""]);
});

test("cells stand at the top or bottom, in other sizes, with raised and lowered text", async ({ page }) => {
  const inspector = await openSteel(page);
  await cell(page, 0, 0).dblclick();
  const css = (r: number, c: number, prop: string) =>
    cell(page, r, c).evaluate((td, p) => getComputedStyle(td).getPropertyValue(p), prop);
  await inspector.getByRole("button", { name: "Align Top" }).click();
  await expect.poll(() => css(0, 0, "vertical-align")).toBe("top");
  await inspector.getByRole("button", { name: "Align Bottom" }).click();
  await expect.poll(() => css(0, 0, "vertical-align")).toBe("bottom");
  await expect(inspector.getByRole("button", { name: "Align Bottom" })).toHaveAttribute("aria-pressed", "true");

  // larger and smaller, from each cell's own size, and back to the table's
  const before = parseFloat(await css(0, 0, "font-size"));
  await inspector.getByRole("button", { name: "Larger Text" }).click();
  await inspector.getByRole("button", { name: "Larger Text" }).click();
  await expect.poll(async () => parseFloat(await css(0, 0, "font-size"))).toBeGreaterThan(before + 2);
  await inspector.getByRole("button", { name: "Smaller Text" }).click();
  await inspector.getByRole("button", { name: "Smaller Text" }).click();
  await expect
    .poll(async () => (await stored(page)).formats)
    .toEqual(Object.fromEntries([1, 2, 3, 4, 5].map((n) => [`A${n}`, { valign: "bottom" }])));

  // on the letters selected while typing, from the Inspector and the keyboard
  await cell(page, 4, 1).dblclick();
  await page.keyboard.press("End");
  await page.keyboard.type(", cm2");
  await page.keyboard.press("Shift+ArrowLeft");
  await inspector.getByRole("button", { name: "Superscript" }).click();
  await page.keyboard.press("Enter");
  await expect(cell(page, 4, 1).locator("sup")).toHaveText("2");
  await cell(page, 1, 1).click();
  await page.keyboard.press("Meta+Alt+Period");
  await expect(cell(page, 1, 1).locator("sub")).toHaveText("Yield strength");
  await page.keyboard.press("Meta+Alt+Period");
  await expect(cell(page, 1, 1).locator("sub")).toHaveCount(0);
  // a cell of math has no text to raise
  await cell(page, 2, 2).click();
  await page.keyboard.press("Meta+Period");
  await expect.poll(async () => (await stored(page)).rows[2][2]).toBe("$`A.g := 20 cm^2`");
});

test("sorting keeps what every formula reads: totals, other tables, and says when math reads by position", async ({
  page,
}) => {
  const doc = join(dir, "Sort.quire");
  mkdirSync(doc, { recursive: true });
  const rows = [
    ["Load", "kN"],
    ["c", "30"],
    ["a", "10"],
    ["b", "20"],
    ["Total", "=SUM(B2:B4)"],
  ];
  const regions = [
    { id: "t", kind: "table", at: [36, 36], name: "loads", header: { row: true }, rows },
    { id: "u", kind: "table", at: [36, 252], rows: [["=loads!B2", "=SUM(loads!B2:B4)"]] },
    { id: "r", kind: "math", at: [36, 340], expr: "loads[2, 2]", show: "value" },
  ];
  writeFileSync(join(doc, "document.json"), JSON.stringify({ format: "quire/1", page: { view: "canvas" }, regions }));
  await page.goto(`/?open=${encodeURIComponent(doc)}`);
  const other = page.locator('[data-region="u"] td');
  await expect(other.first()).toHaveText("30");
  await cell(page, 1, 0).dblclick();
  await cell(page, 1, 0).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Sort Ascending by This Column" }).click();
  await expect.poll(async () => (await stored(page)).rows.map((r) => r[0])).toEqual(["Load", "a", "b", "c", "Total"]);
  await expect(cell(page, 4, 1)).toContainText(/(^|\s)60$/);
  await expect(other.nth(0)).toHaveText("30");
  await expect(other.nth(1)).toHaveText("60");
  await expect(page.locator(".toast")).toContainText("Math reads loads by position");
  await page.keyboard.press("Meta+z");
  await expect.poll(async () => (await stored(page)).rows).toEqual(rows);
  await expect(other.nth(0)).toHaveText("30");
});

test("sorting goes by the size of a quantity, whatever its unit, and by the letters of text", async ({ page }) => {
  await openDoc(page, { rows: [["1 m"], ["900 mm"], ["steel"], ["2.5*10^6 mm"], [""], ["Bolt"], ["=20 cm"]] });
  const sort = async (how: string) => {
    await cell(page, 0, 0).click({ button: "right" });
    await page.getByRole("menuitem", { name: `Sort ${how} by This Column` }).click();
  };
  const now = async () => (await stored(page)).rows.map((r) => r[0]);
  await cell(page, 0, 0).dblclick();
  await sort("Ascending");
  await expect.poll(now).toEqual(["=20 cm", "900 mm", "1 m", "2.5*10^6 mm", "Bolt", "steel", ""]);
  await sort("Descending");
  await expect.poll(now).toEqual(["steel", "Bolt", "2.5*10^6 mm", "1 m", "900 mm", "=20 cm", ""]);
  // sorted again before the engine has answered: by the results to come, not those of the rows before
  await idle(page);
  const held: (() => void)[] = [];
  let hold = true;
  await page.route("**/api/report", (route) => {
    if (hold) held.push(() => void route.continue().catch(() => {}));
    else void route.continue();
  });
  await sort("Ascending");
  await sort("Descending");
  await expect.poll(() => held.length).toBeGreaterThan(0);
  hold = false;
  for (const release of held) release();
  await expect.poll(now).toEqual(["steel", "Bolt", "2.5*10^6 mm", "1 m", "900 mm", "=20 cm", ""]);
});

test("a choice in a cell given another name is offered to what reads it", async ({ page }) => {
  await openDoc(page, {
    rows: [
      ["Bar", '$`d := choice([10 mm; 12 mm], "12 mm")`'],
      ["Twice", "$`2*d =`"],
    ],
  });
  await cell(page, 0, 0).dblclick();
  // beside the list of options in it, which a click opens
  await cell(page, 0, 1).click({ position: { x: 3, y: 3 } });
  const inspector = page.locator(".inspector");
  if (!(await inspector.isVisible())) await page.keyboard.press("Meta+Alt+i");
  const name = inspector.getByLabel("Name").last();
  await name.fill("d.b");
  await name.press("Enter");
  await expect.poll(async () => (await stored(page)).rows[0][1]).toContain("d.b := choice");
  await page.locator(".rename-accept").click();
  await expect.poll(async () => (await stored(page)).rows[1][1]).toBe("$`2*d.b =`");
  await expect(cell(page, 1, 1)).toContainText(/24\s*mm/);
});

test("a table with odd values where text should be opens, and the rest of the document with it", async ({ page }) => {
  const doc = join(dir, "Odd.quire");
  mkdirSync(doc, { recursive: true });
  const regions = [
    {
      id: "t",
      kind: "table",
      at: [36, 36],
      name: 5,
      rows: [
        ["Title", 5],
        [null, "x"],
      ],
      merged: ["A1:B1", 3],
      columns: [null],
      formats: { A1: null, B1: { number: 5, fill: 7, color: {} }, B2: { size: 1e9, valign: 7, bold: "yes" } },
    },
    { id: "r", kind: "math", at: [36, 252], expr: "1 + 1", show: "value" },
  ];
  const meta = { lang: 5, title: { en: 123 } };
  writeFileSync(
    join(doc, "document.json"),
    JSON.stringify({ format: "quire/1", meta, page: { view: "pages" }, regions }),
  );
  await page.goto(`/?open=${encodeURIComponent(doc)}`);
  await expect(cell(page, 0, 1)).toHaveText("5");
  await expect(cell(page, 1, 1)).toHaveText("x");
  await expect(page.locator('[data-region="r"]')).toContainText("2");
  // and it can be worked on
  await cell(page, 0, 0).dblclick();
  await page.keyboard.press("Meta+b");
  await expect.poll(async () => (await stored(page)).formats).toMatchObject({ A1: { bold: true } });
  await cell(page, 1, 0).click();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowRight");
  await expect(page.locator(".draw-failed")).toHaveCount(0);
});

test("what can't be drawn says so in its place, and the rest of the document goes on", async ({ page }) => {
  const doc = join(dir, "Failing.quire");
  mkdirSync(doc, { recursive: true });
  const regions = [
    { id: "p", kind: "plot2d", at: [36, 36], size: [300, 200], series: [{ y: "x" }] },
    { id: "r", kind: "math", at: [36, 400], expr: "1 + 1", show: "value" },
  ];
  writeFileSync(join(doc, "document.json"), JSON.stringify({ format: "quire/1", page: { view: "canvas" }, regions }));
  // a file's own mistakes are mended as it opens: this one is in what the engine says to draw
  await page.route("**/api/report", async (route) => {
    const response = await route.fetch();
    const report = (await response.json()) as { regions: { id: string; plot?: unknown }[] };
    for (const r of report.regions) if (r.plot) r.plot = { series: [null], errors: [] };
    await route.fulfill({ response, json: report });
  });
  await page.goto(`/?open=${encodeURIComponent(doc)}`);
  await expect(page.locator('[data-region="p"] .draw-failed')).toContainText("This can't be drawn");
  await expect(page.locator('[data-region="r"]')).toContainText("2");
});

test("numbers show as money, percentages and dates, and cells take colours", async ({ page }) => {
  await openDoc(page, {
    rows: [
      ["Item", "Cost"],
      ["Steel", "1234.5"],
      ["Tax", "0.125"],
      ["Start", "25/12/2026"],
      ["End", ""],
    ],
    header: { row: true },
  });
  const inspector = page.locator(".inspector");
  const format = inspector.getByLabel("Number Format");
  const css = (r: number, c: number, prop: string) =>
    cell(page, r, c).evaluate((td, p) => getComputedStyle(td).getPropertyValue(p), prop);
  await page.getByRole("button", { name: "Inspector" }).click();
  await cell(page, 1, 1).dblclick();
  await choose(page, format, { label: "Currency: $1,234.50" });
  await expect(cell(page, 1, 1)).toHaveText(/\$1,234\.50$/);
  await expect.poll(() => css(1, 1, "text-align")).toBe("right");
  // the decimals are the cell's own, over the pattern's
  await inspector.locator(".insp-sub").getByLabel("Decimals").first().fill("0");
  await page.keyboard.press("Enter");
  await expect(cell(page, 1, 1)).toHaveText(/\$1,235$/);

  await cell(page, 2, 1).click();
  await choose(page, format, { label: "Percentage: 12.5%" });
  await expect(cell(page, 2, 1)).toHaveText(/12\.5%$/);

  // a date typed in a cell that shows dates counts in days
  await cell(page, 3, 1).click();
  await choose(page, format, { label: "Date: 25/12/2026" });
  await cell(page, 4, 1).click();
  await page.keyboard.type("=B4+30");
  await page.keyboard.press("Enter");
  await expect(cell(page, 4, 1)).toHaveText(/24\/01\/2027$/);
  await cell(page, 4, 1).click();
  await choose(page, format, { label: "Custom…" });
  await inspector.getByLabel("Pattern").fill("d.m.yyyy");
  await page.keyboard.press("Enter");
  await expect(cell(page, 4, 1)).toHaveText(/24\.1\.2027$/);
  // DATE shows a day from the start, as the other dates of the table are written
  await choose(page, format, { label: "Automatic" });
  await cell(page, 4, 1).click();
  await page.keyboard.type("=DATE(2026, 2, 1)");
  await page.keyboard.press("Enter");
  await expect(cell(page, 4, 1)).toHaveText(/01\/02\/2026$/);

  // colours: a cell being edited shows its own, and a pass keeps the colour that says so
  await cell(page, 0, 0).click();
  await inspector.getByRole("radiogroup", { name: "Fill" }).getByRole("radio", { name: "Yellow" }).click();
  await inspector.getByRole("radiogroup", { name: "Text Colour" }).getByRole("radio", { name: "Red" }).click();
  await expect.poll(() => css(0, 0, "background-color")).toBe("rgb(255, 243, 191)");
  await expect.poll(() => css(0, 0, "color")).toBe("rgb(209, 48, 42)");
  await cell(page, 1, 0).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Fill", exact: true }).hover();
  await page.getByRole("menuitemcheckbox", { name: "Green" }).click();
  await expect.poll(() => css(1, 0, "background-color")).toBe("rgb(216, 245, 220)");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect.poll(() => css(0, 0, "background-color")).toBe("rgb(255, 243, 191)");
  expect((await stored(page)).formats).toEqual({
    A1: { fill: "#fff3bf", color: "#d1302a" },
    A2: { fill: "#d8f5dc" },
    B2: { number: "$#,##0.00", decimals: 0 },
    B3: { number: "0.0%" },
    B4: { number: "dd/mm/yyyy" },
    B5: { number: "dd/mm/yyyy" },
  });
});

test("a comparison in a cell is a check, and a name with = shows its value", async ({ page }) => {
  const defined = [
    ["N.tSd := 5 kN", "N.tRd := 9 kN"],
    ["", ""],
    ["", ""],
    ["", ""],
    ["Total =", ""],
  ].map((row) => row.map((c) => (c.includes(":=") ? `$\`${c}\`` : c)));
  await openDoc(page, { rows: defined, header: { row: false } });
  await cell(page, 1, 0).dblclick();
  const put = async (r: number, c: number, text: string) => {
    await cell(page, r, c).click();
    await page.keyboard.type(text);
    await page.keyboard.press("Enter");
  };
  await put(1, 0, "N_tSd <= N_tRd");
  await put(1, 1, "N.tSd=");
  await put(2, 0, "N.tSd > N.tRd");
  await put(3, 0, "Beams < 6 m");
  await idle(page);
  expect((await stored(page)).rows).toEqual([
    defined[0],
    ["$`N.tSd ≤ N.tRd`", "$`N.tSd=`"],
    ["$`N.tSd > N.tRd`", ""],
    ["Beams < 6 m", ""],
    ["Total =", ""],
  ]);
  await expect(cell(page, 1, 0).locator(".check-badge.pass")).toHaveText("✓");
  await expect(cell(page, 2, 0).locator(".check-badge.fail")).toContainText("✗");
  await expect(cell(page, 1, 1)).toContainText("kN");
  await expect(cell(page, 3, 0).locator(".check-badge")).toHaveCount(0);
  // counted with the document's checks, each by what it compares
  await page.locator(".checks-pill").click();
  await expect(page.locator(".context-menu .qmath, .context-menu math")).toHaveCount(2);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
});

// ---- formulas in cells, written with the editor the page has ----

test("a formula in a cell is drawn as it is typed, defines, checks and says what is wrong", async ({ page }) => {
  await openDoc(page);
  await cell(page, 0, 0).dblclick();
  const editor = table(page).locator(".cell-formula");
  // as on the page: `:` defines
  await cell(page, 1, 0).click();
  await page.keyboard.type("L:6");
  await expect(editor.locator("math")).toBeVisible();
  await page.keyboard.type(" m");
  await page.keyboard.press("Escape"); // the list of units, if it is open
  if (await editor.count()) await page.keyboard.press("Enter");
  else {
    await page.keyboard.type("L:6 m ");
    await page.keyboard.press("Enter");
  }
  await expect.poll(async () => (await stored(page)).rows[1][0]).toBe("$`L := 6 m`");

  // a fraction is a fraction while it is typed, and the unit of the result goes after the =
  await cell(page, 2, 0).click();
  await page.keyboard.type("M:=3 kN/m*L^2/8 = kN*m");
  await expect(editor.locator("mfrac").first()).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(cell(page, 2, 0)).toContainText("13.5");
  await cell(page, 3, 0).click();
  await page.keyboard.type("M<=20 kN*m");
  await page.keyboard.press("Enter");
  await expect(cell(page, 3, 0).locator(".check-badge.pass")).toBeVisible();

  // opened again: no result of before the change, and Escape leaves it as it was
  await cell(page, 2, 0).dblclick();
  await page.keyboard.press("End");
  await page.keyboard.press("Home");
  await expect(editor).toContainText("13.5");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.type("x");
  await expect(editor).not.toContainText("13.5");
  await expect(async () => {
    if (await editor.count()) await page.keyboard.press("Escape");
    await expect(editor).toHaveCount(0, { timeout: 200 });
  }).toPass();
  await expect(cell(page, 2, 0)).toContainText("13.5");

  // an error shows at once, with the table still open: never the number of before
  await cell(page, 2, 0).click();
  await page.keyboard.type("M:=3 kN/m*L^2/8 + 1 m =");
  await page.keyboard.press("Enter");
  await expect(cell(page, 2, 0)).not.toContainText("13.5");
  await cell(page, 2, 0).click();
  await expect(table(page).locator(".sheet-raw.error")).toBeVisible();
});

test("a click puts the caret in a cell's formula, and labels stay text", async ({ page }) => {
  await openDoc(page, {
    rows: [
      ["$`a := 12`", ""],
      ["", ""],
      ["", ""],
    ],
  });
  await cell(page, 1, 1).dblclick();
  const box = (await cell(page, 0, 0).locator("mn").boundingBox())!;
  await cell(page, 0, 0).click();
  await page.mouse.dblclick(box.x + 1, box.y + box.height / 2);
  await page.keyboard.type("9");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await stored(page)).rows[0][0]).toBe("$`a := 912`");

  // the unit of its result, typed after the = of one that was there
  await cell(page, 2, 0).click();
  await page.keyboard.type("b:=3 kN =");
  await page.keyboard.press("Enter");
  await expect(cell(page, 2, 0)).toContainText("kN");
  await cell(page, 2, 0).dblclick();
  await page.keyboard.press("End");
  await page.keyboard.type("N ");
  await page.keyboard.press("Enter");
  await expect(cell(page, 2, 0)).toContainText("3000");
  expect((await stored(page)).formats).toMatchObject({ A3: { unit: "N" } });

  // emptied with Backspace, the cell takes text again
  await cell(page, 0, 0).dblclick();
  await page.keyboard.press("Meta+a");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await page.keyboard.type("Item:3");
  await page.keyboard.press("Tab");
  await page.keyboard.type("a = 2*3");
  await expect(table(page).locator(".sheet-tip")).toContainText("a := 2*3");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await stored(page)).rows[0]).toEqual(["Item:3", "a = 2*3"]);

  // taken for a formula: undone to its `:`, it is text again, and stays text
  await cell(page, 1, 0).click();
  await page.keyboard.type("H:1");
  await expect(table(page).locator(".cell-formula")).toBeVisible();
  await page.keyboard.press("Meta+z");
  await page.keyboard.press("Meta+z");
  await page.keyboard.type("10");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await stored(page)).rows[1][0]).toBe("H:10");
});

test("an empty table says how math is written in it", async ({ page }) => {
  await openDoc(page);
  await cell(page, 0, 0).dblclick();
  await expect(table(page).locator(".sheet-tip")).toContainText("L := 6 m");
  await page.keyboard.type("Load");
  await page.keyboard.press("Enter");
  await expect(table(page).locator(".sheet-tip")).toHaveCount(0);
});

test("a symbol's colon starts a formula at once, and what follows goes where it is typed", async ({ page }) => {
  await openDoc(page);
  await cell(page, 0, 0).dblclick();
  const put = async (r: number, c: number, text: string) => {
    await cell(page, r, c).click();
    await page.keyboard.type(text);
  };
  await put(0, 0, "L:");
  await expect(table(page).locator(".cell-formula")).toBeVisible();
  await page.keyboard.type("2 m");
  await page.keyboard.press("Enter");
  // typed fast, before the engine knows L: the 3 is the power, and the 4 under the bar
  await put(1, 0, "V:L^3/4");
  await page.keyboard.press("Enter");
  await put(2, 0, "q:L/2");
  await page.keyboard.press("Enter");
  // labels: a space after the colon, or nothing
  await put(0, 1, "N: axial force");
  await page.keyboard.press("Enter");
  await put(1, 1, "M:");
  await page.keyboard.press("Enter");
  await put(2, 1, "Phase:final");
  await page.keyboard.press("Enter");
  await expect
    .poll(async () => (await stored(page)).rows.slice(0, 3))
    .toEqual([
      ["$`L := 2 m`", "N: axial force"],
      ["$`V := L^3/4`", "M:"],
      ["$`q := L/2`", "Phase:final"],
    ]);
});

test("a date typed in a cell is a day, shown as the cell's format says", async ({ page }) => {
  await openDoc(page);
  await cell(page, 0, 0).dblclick();
  await page.keyboard.type("26/12/2026");
  await page.keyboard.press("Enter");
  await page.keyboard.type("=A1+7");
  await page.keyboard.press("Enter");
  await expect(cell(page, 0, 0)).toContainText("26/12/2026");
  await expect(cell(page, 1, 0)).toContainText("02/01/2027");
  // between two days there is a number of them
  await page.keyboard.type("=A2-A1");
  await page.keyboard.press("Enter");
  await expect(cell(page, 2, 0).locator(".cell")).toHaveText("7");
  const inspector = page.locator(".inspector");
  if (!(await inspector.isVisible())) await page.keyboard.press("Meta+Alt+i");
  await cell(page, 0, 0).click();
  await choose(page, inspector.getByLabel("Number Format", { exact: true }), "yyyy-mm-dd");
  await expect(cell(page, 0, 0).locator(".cell")).toHaveText("2026-12-26");
  expect((await stored(page)).rows[0][0]).toBe("2026-12-26");
  await choose(page, inspector.getByLabel("Number Format", { exact: true }), "mm/dd/yyyy");
  await expect(cell(page, 0, 0).locator(".cell")).toHaveText("12/26/2026");
  // opened, it reads as it shows
  await cell(page, 0, 0).dblclick();
  await expect(page.locator(".cell-input")).toHaveValue("12/26/2026");
  await page.keyboard.press("Escape");
});

test("cells go into a formula with the arrows and the mouse, and functions are offered", async ({ page }) => {
  await openDoc(page, {
    rows: [
      ["1", "10"],
      ["2", "20"],
      ["3", "30"],
      ["", ""],
      ["", ""],
    ],
  });
  await cell(page, 3, 0).dblclick();
  const input = page.locator(".cell-input");
  await page.keyboard.type("=su");
  const list = page.locator(".completion.names");
  await expect(list).toContainText("SUM");
  await page.keyboard.press("Tab");
  await expect(input).toHaveValue("=SUM(");
  // up three times with ⇧ on the way: the range
  await page.keyboard.press("ArrowUp");
  await expect(input).toHaveValue("=SUM(A3");
  await page.keyboard.press("Shift+ArrowUp");
  await page.keyboard.press("Shift+ArrowUp");
  await expect(input).toHaveValue("=SUM(A1:A3");
  await expect(table(page).locator("td.read")).toHaveCount(3);
  await page.keyboard.type(")*");
  await cell(page, 0, 1).click();
  await cell(page, 1, 1).click();
  await expect(input).toHaveValue("=SUM(A1:A3)*B2");
  await page.keyboard.press("Enter");
  await expect(cell(page, 3, 0)).toContainText("120");
  // dragged over, and named as another language's spreadsheet does
  await cell(page, 3, 1).click();
  await page.keyboard.type("=SOMA(");
  const [a, b] = [await cell(page, 0, 1).boundingBox(), await cell(page, 2, 1).boundingBox()];
  await page.mouse.move(a!.x + 10, a!.y + 10);
  await page.mouse.down();
  await page.mouse.move(b!.x + 10, b!.y + 10, { steps: 4 });
  await page.mouse.up();
  await expect(input).toHaveValue("=SOMA(B1:B3");
  // the bracket left open is closed
  await page.keyboard.press("Enter");
  await expect(cell(page, 3, 1)).toContainText("60");
  expect((await stored(page)).rows[3]).toEqual(["=SUM(A1:A3)*B2", "=SUM(B1:B3)"]);
  // a function picked with the mouse; at the edge there is no cell to point at
  await cell(page, 4, 0).click();
  await page.keyboard.type("=med");
  await list.getByRole("option", { name: /^AVERAGE\b/ }).click();
  await expect(input).toHaveValue("=AVERAGE(");
  await page.keyboard.press("ArrowLeft");
  await expect(input).toHaveValue("=AVERAGE(");
  await page.keyboard.press("Escape");
});

test("an error in a cell is said whole, with its units as they are read", async ({ page }) => {
  await openDoc(page, {
    rows: [
      ["2 m", "3 m^2"],
      ["=A1+B1", ""],
    ],
  });
  const said = table(page).locator(".sheet-error");
  await cell(page, 1, 0).hover();
  await expect(said).toHaveText("cannot add a length (m) and an area (m²)");
  await cell(page, 0, 1).hover();
  await expect(said).toHaveCount(0);
  await cell(page, 1, 0).dblclick();
  await expect(said).toBeVisible();
  // the cell fills its place in the row, so its borders lie on its neighbours'
  const place = (r: number, c: number) =>
    cell(page, r, c).evaluate((td) => [getComputedStyle(td).display, td.offsetTop, td.offsetHeight]);
  expect(await place(1, 0)).toEqual(await place(1, 1));
  const fits = await said.evaluate((e) => e.scrollWidth <= e.clientWidth + 1);
  expect(fits).toBe(true);
});

test("Greek letters are written by name in a cell, as on the page", async ({ page }) => {
  await openDoc(page);
  await cell(page, 0, 0).dblclick();
  const put = async (r: number, c: number, text: string) => {
    await cell(page, r, c).click();
    await page.keyboard.type(text);
    await page.keyboard.press("Enter");
  };
  await cell(page, 0, 0).click();
  await page.keyboard.type("\\");
  await expect(page.locator(".completion")).toBeVisible();
  await page.keyboard.type("alpha:=1");
  await page.keyboard.press("Enter");
  await put(1, 0, "\\sigma:2 MPa");
  await put(2, 0, "f_\\tau:3 MPa");
  await put(0, 1, "=\\sigma*2");
  await put(1, 1, "C:\\Reports\\beams");
  await cell(page, 2, 1).click();
  await page.keyboard.type("=\\sig");
  await expect(page.locator(".completion")).toContainText("σ");
  await page.keyboard.press("Tab");
  await expect(page.locator(".cell-input")).toHaveValue("=σ");
  await page.keyboard.press("Enter");
  await expect
    .poll(async () => (await stored(page)).rows.slice(0, 3))
    .toEqual([
      ["$`α := 1`", "=σ*2"],
      ["$`σ := 2 MPa`", "C:\\Reports\\beams"],
      ["$`f.τ := 3 MPa`", "=σ"],
    ]);
  await expect(cell(page, 0, 1)).toContainText("4");
  await expect(cell(page, 2, 1)).toContainText("2");
});

test("two numbers just typed aren't joined by a merge, before their results come", async ({ page }) => {
  await openDoc(page);
  await cell(page, 0, 0).dblclick();
  if (!(await page.locator(".inspector").isVisible())) await page.keyboard.press("Meta+Alt+i");
  // the engine answers late, as with a long document
  await page.route(/\/api\/(eval|report)/, async (route) => {
    await new Promise((r) => setTimeout(r, 1500));
    await route.continue().catch(() => {});
  });
  await cell(page, 0, 0).dblclick();
  await page.keyboard.type("10 kN");
  await page.keyboard.press("Enter");
  await page.keyboard.type("20 kN");
  await page.keyboard.press("Enter");
  await cell(page, 0, 0).click();
  await cell(page, 1, 0).click({ modifiers: ["Shift"] });
  await page.locator(".inspector").getByRole("button", { name: "Merge Cells" }).click();
  await expect(page.getByRole("status").filter({ hasText: "A merged cell keeps one content" })).toBeAttached();
  expect((await stored(page)).merged).toBeUndefined();
});

test("cells copied to another program are their values, and here their formulas", async ({ page }) => {
  await openDoc(page);
  await cell(page, 0, 0).dblclick();
  for (const line of ["2 kN", "=A1*2", '="=1+1"']) {
    await page.keyboard.type(line);
    await page.keyboard.press("Enter");
  }
  await expect(cell(page, 1, 0)).toContainText("4");
  await cell(page, 0, 0).click();
  await cell(page, 2, 0).click({ modifiers: ["Shift"] });
  const copied = await page.evaluate(() => {
    const data = new DataTransfer();
    document.activeElement!.dispatchEvent(
      new ClipboardEvent("copy", { clipboardData: data, bubbles: true, cancelable: true }),
    );
    return { plain: data.getData("text/plain"), html: data.getData("text/html") };
  });
  // the last one is a text: Excel must not work it out
  expect(copied.plain).toBe("2 kN\n4 kN\n'=1+1");
  expect(copied.html).toContain("<td>4 kN</td>");
  expect(copied.html).toContain("mso-number-format:'\\@'\">=1+1</td>");
  await cell(page, 1, 0).click();
  await page.keyboard.press("ControlOrMeta+c");
  await cell(page, 1, 1).click();
  await page.keyboard.press("ControlOrMeta+v");
  await expect.poll(async () => (await stored(page)).rows[1][1]).toBe("=B1*2");
});
