// A formula being edited: a double-click that opened it leaves it open, and the app's shortcuts work.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "./test";

let dir = "";
test.beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "quire-open-formula-e2e-"));
});
test.afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const file = () => join(dir, "Beam.quire", "document.json");
const span = (page: Page) => page.locator('[data-region="a"]');

async function openDoc(page: Page) {
  mkdirSync(join(dir, "Beam.quire"));
  const regions = [{ id: "a", kind: "math", at: [36, 36], expr: "L := 7 m", note: "span between the supports" }];
  writeFileSync(file(), JSON.stringify({ format: "quire/1", meta: { lang: "en" }, page: { view: "pages" }, regions }));
  await page.goto(`/?open=${encodeURIComponent(join(dir, "Beam.quire"))}`);
  await expect(span(page)).toContainText("span between");
}

test("a double-click anywhere on a selected formula opens it", async ({ page }) => {
  await openDoc(page);
  const box = (await span(page).boundingBox())!;
  const y = box.y + box.height / 2;
  const formula = (await span(page).locator(".math-line > .m").first().boundingBox())!;
  const end = formula.x + formula.width;
  // an open formula is narrower than the line with its note: between the two is the page
  for (const x of [end + 6, end + 14, box.x + box.width - 8]) {
    await page.mouse.click(box.x + 5, y);
    await expect(span(page)).toHaveClass(/selected/);
    await page.waitForTimeout(600); // a click of its own, not the first of a triple
    await page.mouse.dblclick(x, y);
    await expect(page.locator("textarea.mip-sink")).toBeFocused();
    await page.waitForTimeout(300);
    await expect(span(page)).toHaveClass(/editing/);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(span(page)).not.toHaveClass(/editing/);
    await page.waitForTimeout(600);
  }
});

test("saving and commenting work while a formula is edited", async ({ page }) => {
  await openDoc(page);
  await span(page).dblclick({ position: { x: 5, y: 10 } });
  await page.keyboard.press("End");
  await page.keyboard.type("+1m");
  await page.keyboard.press("Meta+s");
  await expect.poll(() => JSON.parse(readFileSync(file(), "utf8")).regions[0].expr).toMatch(/\+ ?1 ?'?m/);
  await span(page).dblclick({ position: { x: 5, y: 10 } });
  await page.keyboard.press("Meta+Alt+m");
  await expect(page.getByRole("dialog", { name: "Comments" })).toBeVisible();
});
