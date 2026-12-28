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

const lines = (n: number) =>
  [...Array(n).keys()].map((i) => ({ id: `r${i}`, kind: "math", at: [36, 36 + 36 * i], expr: `v${i} := ${i}` }));
const top = async (page: Page, id: string) => (await box(page, id)).y;
/** The line with `text`, which nothing else on the page may lie over. */
async function alone(page: Page, text: string) {
  const all = await page.locator(".region.math").evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      return { text: el.textContent ?? "", top: r.top, bottom: r.bottom };
    }),
  );
  const it = all.find((r) => r.text.includes(text))!;
  for (const r of all)
    if (r !== it) expect(r.bottom <= it.top + 1 || r.top >= it.bottom - 1, `${text} over ${r.text}`).toBe(true);
  return it;
}
const openLines = async (page: Page, regions: object[]) => {
  await open(page, [...regions, { ...first, at: [500, 700] }]);
};

for (const key of ["Delete", "Backspace", "ControlOrMeta+x"])
  test(`${key} leaves the insertion point where the line was, and typing goes there`, async ({ page }) => {
    await openLines(page, lines(4));
    const [was, below] = [await top(page, "r1"), await top(page, "r2")];
    await page.locator('[data-region="r1"]').click();
    await page.keyboard.press(key);
    await expect(page.locator('[data-region="r1"]')).toHaveCount(0);
    await page.keyboard.type("w:=77");
    await page.keyboard.press("Enter");
    const typed = await alone(page, "77");
    expect(Math.abs(typed.top - was)).toBeLessThan(12);
    expect(await top(page, "r2")).toBeGreaterThan(typed.top);
    // one undo takes the line and the room made for it, another brings back the deleted one
    await page.keyboard.press("ControlOrMeta+z");
    await page.keyboard.press("ControlOrMeta+z");
    await expect(page.locator('[data-region="r1"]')).toBeVisible();
    expect(await top(page, "r2")).toBeCloseTo(below, 0);
  });

test("Esc in the middle of a page opens a line there, and an empty one leaves all as it was", async ({ page }) => {
  await openLines(page, lines(4));
  const was = await top(page, "r2");
  await page.locator('[data-region="r1"]').click();
  await page.keyboard.press("Escape");
  await page.keyboard.type("w");
  await expect.poll(() => top(page, "r2")).toBeGreaterThan(was + 5);
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Escape");
  await expect.poll(() => top(page, "r2")).toBeCloseTo(was, 0);
  // the insertion point is still there
  await page.keyboard.type("w:=77");
  await page.keyboard.press("Enter");
  await alone(page, "77");
  expect(await top(page, "r2")).toBeGreaterThan(was + 5);
});

test("typing in the middle of an open area keeps to it", async ({ page }) => {
  const inside = lines(3).map((r) => ({ ...r, at: [18, r.at[1]] }));
  await openLines(page, [
    { id: "ar", kind: "area", at: [18, 36], height: 160, title: "Area", regions: inside },
    { id: "after", kind: "math", at: [36, 216], expr: "z := 9" },
  ]);
  const after = await top(page, "after");
  await page.locator('[data-region="r0"]').click();
  await page.keyboard.press("Escape");
  await page.keyboard.type("w:=77");
  await page.keyboard.press("Enter");
  await alone(page, "77");
  expect(await top(page, "after")).toBeGreaterThan(after);
});

test("undoing what was just inserted leaves the insertion point", async ({ page }) => {
  await openLines(page, lines(1));
  await page.locator('[data-region="r0"]').click();
  await page.keyboard.press("Escape");
  await page.keyboard.press("ControlOrMeta+Alt+t");
  await expect(page.locator(".region.table")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.locator(".region.table")).toHaveCount(0);
  await page.keyboard.type("w:=77");
  await page.keyboard.press("Enter");
  await alone(page, "77");
});

test("holding Delete takes only what was selected", async ({ page }) => {
  await openLines(page, lines(4));
  await page.locator('[data-region="r1"]').click();
  await page.keyboard.down("Delete");
  const was = await top(page, "r2");
  for (let i = 0; i < 4; i++) await page.keyboard.down("Delete");
  await page.keyboard.up("Delete");
  expect(await top(page, "r2")).toBe(was);
});
