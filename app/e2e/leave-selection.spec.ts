// Esc leaves what is selected with the insertion point under it, and ⌥ + arrows pass every kind of
// region, so what is typed next is never lost.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "./test";

let dir = "";
test.beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "quire-leave-e2e-"));
});
test.afterEach(() => rmSync(dir, { recursive: true, force: true }));

const ITEMS: Record<string, object> = {
  math: { kind: "math", expr: "a := 1" },
  text: { kind: "text", text: "Some words" },
  choice: { kind: "choice", name: "d", options: ["10 mm", "12 mm"] },
  slider: { kind: "math", expr: "L := 6 m", control: { type: "slider", min: 0, max: 10, step: 1 } },
  field: { kind: "math", expr: "b := 6 m", control: { type: "field" } },
  table: { kind: "table", rows: [["1", "2"]] },
  plot: { kind: "plot2d", series: [{ expr: "x^2" }], x: { var: "x", from: "0", to: "1" }, width: 240, height: 160 },
  solve: { kind: "solve", guesses: ["x := 1"], constraints: ["x^2 == 4"], find: ["x"] },
};

async function open(page: Page, regions: object[]) {
  const doc = join(dir, "Leave.quire");
  mkdirSync(doc, { recursive: true });
  writeFileSync(join(doc, "document.json"), JSON.stringify({ format: "quire/1", regions }));
  await page.goto(`/?open=${encodeURIComponent(doc)}`);
  await expect(page.locator('[data-region="first"]')).toBeVisible();
}
const first = { id: "first", kind: "math", at: [36, 36], expr: "u := 1" };
const box = async (page: Page, id: string) => (await page.locator(`[data-region="${id}"]`).boundingBox())!;

for (const [kind, item] of Object.entries(ITEMS))
  test(`Esc from a selected ${kind}: what is typed goes under it`, async ({ page }) => {
    await open(page, [first, { id: "it", at: [36, 90], ...item }]);
    await page.locator('[data-region="first"]').click();
    await page.keyboard.press("Alt+ArrowDown");
    await expect(page.locator('[data-region="it"]')).toHaveClass(/selected/);
    await page.keyboard.press("Escape");
    await expect(page.locator(".region.selected")).toHaveCount(0);
    // once more changes nothing: the insertion point stays
    await page.keyboard.press("Escape");
    await page.keyboard.type("w:=7");
    await page.keyboard.press("Enter");
    const typed = page.locator(".region.math").last();
    await expect(typed).toContainText("7");
    const it = await box(page, "it");
    expect((await typed.boundingBox())!.y).toBeGreaterThanOrEqual(it.y + it.height - 1);
  });

test("⌥ + arrows go through all of them, down to the insertion point and back", async ({ page }) => {
  const kinds = Object.keys(ITEMS);
  await open(page, [first, ...kinds.map((k, i) => ({ id: k, at: [36, 90 + i * 220], ...ITEMS[k] }))]);
  await page.locator('[data-region="first"]').click();
  for (const k of kinds) {
    await page.keyboard.press("Alt+ArrowDown");
    await expect(page.locator(".region.selected")).toHaveAttribute("data-region", k);
  }
  await page.keyboard.press("Alt+ArrowDown");
  await expect(page.locator(".region.selected")).toHaveCount(0);
  for (const k of [...kinds].reverse()) {
    await page.keyboard.press("Alt+ArrowUp");
    await expect(page.locator(".region.selected")).toHaveAttribute("data-region", k);
  }
});

test("out of an edit, Esc twice and typing goes on under a table, a text and a line", async ({ page }) => {
  for (const kind of ["table", "text", "math"]) {
    await open(page, [first, { id: "it", at: [36, 90], ...ITEMS[kind] }]);
    await page.locator('[data-region="first"]').click();
    await page.keyboard.press("Alt+ArrowDown");
    await page.keyboard.press("Enter");
    await expect(page.locator(".region.editing")).toHaveCount(1);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await page.keyboard.type("w:=7");
    await page.keyboard.press("Enter");
    await expect(page.locator(".region.math").last(), kind).toContainText("7");
  }
});

test("Enter opens a choice's list, Esc closes it, and Esc again goes on under it", async ({ page }) => {
  await open(page, [first, { id: "it", at: [36, 90], ...ITEMS.choice }]);
  await page.locator('[data-region="first"]').click();
  await page.keyboard.press("Alt+ArrowDown");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("listbox")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await expect(page.locator('[data-region="it"]')).toHaveClass(/selected/);
  await page.keyboard.press("Escape");
  await page.keyboard.type("w:=2*d=");
  await page.keyboard.press("Enter");
  await expect(page.locator(".region.math").last()).toContainText("0.02");
});

test("Esc from several selected goes under the lowest of them", async ({ page }) => {
  await open(page, [first, { id: "it", at: [36, 90], ...ITEMS.table }]);
  await page.locator('[data-region="first"]').click();
  await page.keyboard.press("ControlOrMeta+a");
  await expect(page.locator(".region.selected")).toHaveCount(2);
  await page.keyboard.press("Escape");
  await page.keyboard.type("w:=7");
  await page.keyboard.press("Enter");
  const it = await box(page, "it");
  expect((await page.locator(".region.math").last().boundingBox())!.y).toBeGreaterThanOrEqual(it.y + it.height - 1);
});
