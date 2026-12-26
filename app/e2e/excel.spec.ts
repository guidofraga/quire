// Tables from and to Excel files (TableFiles.tsx, crates/quire-service/src/xlsx). `fixtures/beams.xlsx`
// was made with another program: a sheet of beams that starts at B2, and a second one with a date.
import { readFileSync } from "node:fs";
import { idle } from "./idle";
import { expect, type Page, test } from "./test";

const BEAMS = new URL("./fixtures/beams.xlsx", import.meta.url).pathname;
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const tables = (page: Page) => page.locator(".region.table");
const cell = (page: Page, r: number, c: number) => tables(page).last().locator(`td[data-r="${r}"][data-c="${c}"]`);

async function blank(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Blank document/ }).click();
  await page.mouse.click(700, 250);
  await page.keyboard.press("Escape");
}

async function insertFile(page: Page, file: string | { name: string; mimeType: string; buffer: Buffer }, y = 250) {
  await page.mouse.click(700, y, { button: "right" });
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("menuitem", { name: "Insert", exact: true }).click();
  await page.getByRole("menuitem", { name: "Table from Excel or CSV…" }).click();
  await (await chooser).setFiles(file);
}

async function exportTable(page: Page) {
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await tables(page).last().click({ button: "right" });
  const download = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "Export to Excel…" }).click();
  const file = await download;
  const chunks = await (await file.createReadStream()).toArray();
  return { name: file.suggestedFilename(), buffer: Buffer.concat(chunks as Buffer[]) };
}

test("a sheet of a workbook comes in as a table that calculates, and goes back", async ({ page }) => {
  await blank(page);
  await insertFile(page, BEAMS);
  const dialog = page.getByRole("dialog", { name: "Which sheet?" });
  await expect(dialog.getByRole("option")).toHaveText([/^Beams\s*5 × 4$/, /^Checked on\s*2 × 1$/]);
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/sheets.png` });
  await page.keyboard.press("Enter");
  await expect(dialog).toHaveCount(0);
  await expect(page.locator("body")).toContainText("Imported 5 rows from beams.xlsx as the table Beams");
  await expect(cell(page, 0, 3)).toContainText("Total");
  await expect(cell(page, 1, 3)).toContainText("75.00");
  await expect(cell(page, 4, 3)).toContainText("141.75");
  await expect(cell(page, 4, 3)).toHaveCSS("background-color", "rgb(255, 233, 168)");
  await idle(page);
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/imported.png` });

  const out = await exportTable(page);
  expect(out.name).toBe("Beams.xlsx");
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/exported.png` });
  // what was exported comes back as it was, formulas included
  await insertFile(page, { name: "again.xlsx", mimeType: XLSX, buffer: out.buffer }, 600);
  await expect(tables(page)).toHaveCount(2);
  await expect(page.locator("body")).toContainText("Imported 5 rows from again.xlsx as the table again");
  await expect(page.locator("body")).not.toContainText("came in as");
  await expect(cell(page, 4, 3)).toContainText("141.75");
  await cell(page, 4, 3).dblclick();
  await expect(page.locator(".cell-input")).toHaveValue("=SUM(D2:D4)");
});

test("the second sheet is picked with the keyboard, with its date and its text of digits", async ({ page }) => {
  await blank(page);
  await insertFile(page, BEAMS);
  await expect(page.getByRole("dialog", { name: "Which sheet?" })).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(cell(page, 0, 0)).toHaveText(/2026/);
  await expect(cell(page, 1, 0)).toContainText("007");
  await page.keyboard.press("Escape");
  await insertFile(page, BEAMS, 600);
  await expect(page.getByRole("dialog", { name: "Which sheet?" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(tables(page)).toHaveCount(1);
});

test("files that aren't workbooks say so", async ({ page }) => {
  await blank(page);
  const whole = readFileSync(BEAMS);
  await insertFile(page, { name: "cut.xlsx", mimeType: XLSX, buffer: whole.subarray(0, 900) });
  await expect(page.locator("body")).toContainText("cut.xlsx can’t be read as an Excel file");
  await page.keyboard.press("Escape");
  await insertFile(page, {
    name: "old.xls",
    mimeType: "application/vnd.ms-excel",
    buffer: Buffer.from("d0cf11e0a1b11ae1", "hex"),
  });
  await expect(page.locator("body")).toContainText("old.xls is locked with a password or in the old .xls format");
  await expect(tables(page)).toHaveCount(0);
});
