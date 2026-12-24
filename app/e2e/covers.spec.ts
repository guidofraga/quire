// Insert ▸ Cover Page: a first page before the document, one undo step, printed without its header.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "./test";
import { idle } from "./idle";

let dir = "";
test.beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "quire-covers-e2e-"));
});
test.afterEach(() => rmSync(dir, { recursive: true, force: true }));

async function openDoc(page: Page) {
  const doc = join(dir, "Cover.quire");
  mkdirSync(doc, { recursive: true });
  const regions = [
    { id: "a", kind: "math", at: [36, 36], expr: "L := 6 m" },
    { id: "b", kind: "math", at: [36, 72], expr: "M := 2 kN*L", show: "value" },
  ];
  const meta = { title: "Roof beam", authors: ["Ana Lima"], lang: "en" };
  const pages = { view: "pages", header: { left: "HEADER {page}" } };
  writeFileSync(join(doc, "document.json"), JSON.stringify({ format: "quire/1", meta, page: pages, regions }));
  await page.goto(`/?open=${encodeURIComponent(doc)}`);
  await expect(page.locator('[data-region="b"]')).toContainText("12");
}

for (const [name, says] of [
  ["Calculation Report", "Revisions and Signatures"],
  ["School Work", "School or university"],
  ["Title Only", "Ana Lima"],
])
  test(`${name}: a page of its own before the document`, async ({ page }) => {
    await openDoc(page);
    await page.getByRole("button", { name: "Insert", exact: true }).click();
    await page.getByRole("menuitem", { name: "Cover Page" }).hover();
    await page.getByRole("menuitem", { name }).click();
    await idle(page);
    const sheets = page.locator("div.sheet[data-page]");
    await expect(sheets).toHaveCount(2);
    await expect(sheets.nth(0)).toContainText("Roof beam");
    await expect(sheets.nth(0)).toContainText(says);
    await expect(sheets.nth(0)).not.toContainText("HEADER");
    await expect(sheets.nth(1)).toContainText("HEADER 2");
    // the document is whole on its page, and still works out the same
    await expect(sheets.nth(1).locator('[data-region="a"]')).toBeVisible();
    await expect(sheets.nth(1).locator('[data-region="b"]')).toContainText("12");

    await page.keyboard.press("Meta+z");
    await expect(sheets).toHaveCount(1);
    await expect(sheets.nth(0)).toContainText("HEADER 1");
  });
