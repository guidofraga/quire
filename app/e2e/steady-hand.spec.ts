// End to end: what is under the pointer or the hand stays as it was: opening a table for editing
// leaves its cells where they were, a list opening under a resting mouse chooses nothing, and
// Find ignores capitals until it is about to replace.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "./test";

let dir = "";
test.beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "quire-steady-e2e-"));
});
test.afterEach(() => rmSync(dir, { recursive: true, force: true }));

async function openDoc(page: Page, regions: object[], view = "canvas") {
  const doc = join(dir, "Steady.quire");
  mkdirSync(doc, { recursive: true });
  writeFileSync(join(doc, "document.json"), JSON.stringify({ format: "quire/1", page: { view }, regions }));
  await page.goto(`/?open=${encodeURIComponent(doc)}`);
  await expect(page.locator(".region").first()).toBeVisible();
}

const rows = [
  ["Load", "6"],
  ["Span", "7"],
];

for (const view of ["canvas", "pages"])
  for (const caption of [false, true])
    test(`a table's cells stay put when it opens for editing (${view}${caption ? ", with a caption" : ""})`, async ({
      page,
    }) => {
      const more = caption ? { caption: { text: "Loads" } } : {};
      await openDoc(page, [{ id: "t", kind: "table", at: [72, 108], rows, name: "loads", ...more }], view);
      const cell = page.locator('[data-region="t"] td[data-r="1"][data-c="0"]');
      const before = (await cell.boundingBox())!;
      await cell.dblclick();
      await expect(page.locator(".sheet-bar")).toBeVisible();
      const after = (await cell.boundingBox())!;
      expect(Math.abs(after.x - before.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(after.y - before.y)).toBeLessThanOrEqual(1);
    });

test("a table at the corner of the page can be edited whole", async ({ page }) => {
  await openDoc(page, [{ id: "t", kind: "table", at: [0, 0], rows }]);
  await page.locator('[data-region="t"] td').first().dblclick();
  const seen = await page.locator(".sheet-bar").evaluate((el) => {
    const b = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(b.left + 12, b.top + b.height / 2));
  });
  expect(seen).toBe(true);
});

test("a suggestion that opens under a resting mouse isn't taken by Enter", async ({ page }) => {
  await openDoc(page, [{ id: "a", kind: "text", at: [36, 300], text: "Loads" }]);
  const canvas = page.locator(".viewport");
  await canvas.click({ position: { x: 100, y: 100 } });
  const box = (await canvas.boundingBox())!;
  await page.keyboard.type("F:=12 k");
  const row = page.locator(".completion-item").nth(2);
  await expect(row).toBeVisible();
  const at = (await row.boundingBox())!;
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  // the hand leaves the mouse there; the next list opens under it
  await page.mouse.move(at.x + 20, at.y + at.height / 2);
  await page.mouse.click(box.x + 100, box.y + 180);
  await page.mouse.move(at.x + 20, at.y + at.height / 2 + 80);
  await page.keyboard.type("G:=12 k");
  await expect(row).toBeVisible();
  await expect(page.locator(".completion-item.on")).toHaveCount(0);
  // moved by hand, it chooses
  const now = (await row.boundingBox())!;
  await page.mouse.move(now.x + 30, now.y + now.height / 2, { steps: 3 });
  await expect(row).toHaveClass(/\bon\b/);
});

test("Find ignores capitals, and minds them once it is to replace", async ({ page }) => {
  await openDoc(page, [
    { id: "a", kind: "text", at: [36, 36], text: "Beam on two supports" },
    { id: "b", kind: "text", at: [36, 108], text: "The beam is steel" },
  ]);
  await page.keyboard.press("Meta+f");
  await page.keyboard.type("beam");
  await expect(page.locator(".region.found")).toHaveCount(2);
  await page.locator(".findbar button").first().click();
  await expect(page.locator(".region.found")).toHaveCount(1);
});
