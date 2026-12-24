// End to end: math, variables, bold and lines in a table's cells (#302): a cell defines a
// variable the math below reads, text keeps symbols, and a table can draw only its rows' lines.
// Shortcuts press Meta: the test browser says it is a Mac, also on the Linux CI.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "./test";

let dir = "";
test.beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "quire-cells-e2e-"));
});
test.afterEach(() => rmSync(dir, { recursive: true, force: true }));

async function openDoc(page: Page) {
  const doc = join(dir, "Cells.quire");
  mkdirSync(doc, { recursive: true });
  const blank = () => ["", ""];
  const regions = [
    { id: "t", kind: "table", at: [36, 36], rows: Array.from({ length: 5 }, blank) },
    { id: "r", kind: "math", at: [36, 252], expr: "R := M.Sd/2", show: "value" },
  ];
  const settings = { display: { resultUnits: "working" } };
  writeFileSync(join(doc, "document.json"), JSON.stringify({ format: "quire/1", settings, regions }));
  await page.goto(`/?open=${encodeURIComponent(doc)}`);
  await expect(page.locator('[data-region="t"] td').first()).toBeVisible();
}

const table = (page: Page) => page.locator('[data-region="t"]');
const cell = (page: Page, r: number, c: number) => table(page).locator(`td[data-r="${r}"][data-c="${c}"]`);

const stored = (page: Page) =>
  page.evaluate(() => {
    type Doc = { regions: { id: string; rows?: string[][]; lines?: string }[] };
    const q = (window as unknown as { __quire: { state: { doc: Doc } } }).__quire;
    const t = q.state.doc.regions.find((r) => r.id === "t")!;
    return { rows: t.rows!, lines: t.lines };
  });

test("cells hold variables, symbols and bold, and the lines can be only across", async ({ page }) => {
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

  // bold on and off
  await cell(page, 0, 0).click();
  await page.keyboard.press("Meta+b");
  await expect(cell(page, 0, 0).locator("strong")).toHaveText("Design forces");
  await page.keyboard.press("Meta+b");
  await expect(cell(page, 0, 0).locator("strong")).toHaveCount(0);
  await page.keyboard.press("Meta+b");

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
