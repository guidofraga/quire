// Comments on a region: said, answered, resolved, kept in the file, never printed, and no reason for a
// signature to be out of date.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { devices } from "@playwright/test";
import { audit } from "./axe";
import { idle } from "./idle";
import { expect, type Page, test } from "./test";

let dir = "";
test.beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "quire-comments-e2e-"));
});
test.afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const file = () => join(dir, "Beam.quire", "document.json");
const panel = (page: Page) => page.getByRole("dialog", { name: "Comments" });
const mark = (page: Page, id: string) => page.locator(`[data-region="${id}"] .comment-mark`);
const saved = () => JSON.parse(readFileSync(file(), "utf8")).meta?.review?.comments ?? [];

async function openDoc(page: Page, review?: object) {
  mkdirSync(join(dir, "Beam.quire"), { recursive: true });
  const regions = [
    { id: "a", kind: "math", at: [36, 36], expr: "L := 6 m" },
    { id: "b", kind: "math", at: [36, 90], expr: "M := 2 kN*L", show: "value" },
  ];
  writeFileSync(file(), JSON.stringify({ format: "quire/1", meta: { lang: "en", review }, regions }));
  await page.goto(`/?open=${encodeURIComponent(join(dir, "Beam.quire"))}`);
  await expect(page.locator('[data-region="b"]')).toContainText("12");
}

test("a comment is said, answered, resolved and kept in the file", async ({ page }) => {
  await openDoc(page);
  await page.locator('[data-region="b"]').click({ button: "right" });
  await page.getByRole("menuitem", { name: "Comment…" }).click();
  await panel(page).getByLabel("Your name").fill("Bruno Lima");
  await panel(page).getByLabel("Write a comment…").fill("Is this the span\nbetween axes?");
  await page.keyboard.press("Meta+Enter");
  await expect(panel(page).getByRole("listitem")).toContainText("Bruno Lima");
  await audit(page, "the comments of a region");
  await page.keyboard.press("Escape");
  await expect(mark(page, "b")).toHaveAccessibleName("1 comment");
  await expect(mark(page, "a")).toHaveCount(0);

  // the toolbar leads to it, and the name is remembered
  await page.getByRole("button", { name: "1 open comment" }).click();
  await page.getByRole("menuitem", { name: /Bruno Lima: Is this the span between axes/ }).click();
  await expect(panel(page).getByLabel("Reply…")).toBeFocused();
  await page.keyboard.type("Yes.");
  await panel(page).getByRole("button", { name: "Comment", exact: true }).click();
  await expect(panel(page).getByRole("listitem")).toHaveCount(2);

  await panel(page).getByRole("button", { name: "Resolve" }).click();
  await expect(panel(page)).toHaveCount(0);
  await expect(mark(page, "b")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /open comment/ })).toHaveCount(0);

  await page.keyboard.press("Meta+s");
  await expect
    .poll(() => saved().map((c: { text: string; resolved?: boolean }) => [c.text, c.resolved]))
    .toEqual([
      ["Is this the span\nbetween axes?", true],
      ["Yes.", true],
    ]);
  // one undo step takes the last thing back
  await page.keyboard.press("Meta+z");
  await expect(mark(page, "b")).toBeVisible();
});

test("a half-written comment survives a click outside", async ({ page }) => {
  await openDoc(page);
  await page.locator('[data-region="a"]').click();
  await page.keyboard.press("Meta+Alt+m");
  await panel(page).getByLabel("Write a comment…").fill("Not finis");
  await page.mouse.click(700, 600);
  await expect(panel(page)).toHaveCount(0);
  // the region is still selected
  await page.keyboard.press("Meta+Alt+m");
  await expect(panel(page).getByLabel("Write a comment…")).toHaveValue("Not finis");
});

test("the review lists every comment, of deleted regions too, and none prints", async ({ page }) => {
  await openDoc(page, {
    comments: [
      { id: "1", region: "a", by: "Ana", date: "2026-12-20", text: "Measured on site.", resolved: true },
      { id: "2", region: "b", by: "Bruno", date: "2026-12-21", text: "Dead load missing?" },
      { id: "3", region: "gone", by: "Bruno", date: "2026-12-21", text: "Drop this line." },
    ],
  });
  await expect(mark(page, "b")).toBeVisible();
  await page.emulateMedia({ media: "print" });
  await expect(mark(page, "b")).toBeHidden();
  await page.emulateMedia({ media: null });

  await page.keyboard.press("Meta+k");
  await page.keyboard.type("Review and Sign");
  await page.keyboard.press("Enter");
  const list = page.getByRole("list", { name: "Comments" });
  await expect(list.getByRole("listitem")).toHaveCount(3);
  await expect(list.getByRole("listitem").nth(0)).toContainText("Resolved");
  await expect(list.getByRole("listitem").nth(2)).toContainText("The region was deleted");
  await audit(page, "the review with comments");
  await list.getByRole("button", { name: /^Remove: Bruno: Drop/ }).click();
  await expect(list.getByRole("listitem")).toHaveCount(2);
  await list.getByRole("button", { name: /^Show: Ana/ }).click();
  await panel(page).getByRole("button", { name: "Reopen" }).click();
  await page.keyboard.press("Escape");
  await expect(mark(page, "a")).toBeVisible();
  await idle(page);
});

test("comments go along with a region cut and pasted, and stay with one copied", async ({ page }) => {
  await openDoc(page, { comments: [{ id: "1", region: "b", by: "Ana", text: "Check this." }] });
  const marks = page.locator(".comment-mark");
  const line = page.locator('[data-region="b"]');
  await line.click();
  await page.keyboard.press("ControlOrMeta+c");
  await page.mouse.click(300, 500);
  await page.keyboard.press("ControlOrMeta+v");
  await expect(page.locator(".region.math")).toHaveCount(3);
  await expect(marks).toHaveCount(1);
  await expect(mark(page, "b")).toBeVisible();

  await line.click();
  await page.keyboard.press("ControlOrMeta+x");
  await expect(marks).toHaveCount(0);
  await page.mouse.click(300, 600);
  await page.keyboard.press("ControlOrMeta+v");
  await expect(page.locator(".region.math.selected .comment-mark")).toBeVisible();
  await expect(marks).toHaveCount(1);
});

test.describe("on a phone", () => {
  const { defaultBrowserType: _, ...phone } = devices["iPhone 13"];
  // the longest words of the three languages
  test.use({ ...phone, locale: "pt-BR" });
  test("the count leaves room for the rest of the toolbar", async ({ page }) => {
    mkdirSync(join(dir, "Beam.quire"), { recursive: true });
    const comments = [{ id: "1", region: "a", by: "Ana", date: "2026-12-20", text: "Conferir no desenho." }];
    const regions = [
      { id: "a", kind: "math", at: [0, 0], expr: "L := 6" },
      { id: "b", kind: "math", at: [0, 60], expr: "L < 2", show: "value" },
    ];
    writeFileSync(file(), JSON.stringify({ format: "quire/1", meta: { review: { comments } }, regions }));
    await page.goto(`/?open=${encodeURIComponent(join(dir, "Beam.quire"))}`);
    await expect(page.getByRole("button", { name: "1 de 1 com falha" })).toBeVisible();
    const boxes = await page.locator(".toolbar button:visible").evaluateAll((all) =>
      all.map((b) => {
        const { left, right } = b.getBoundingClientRect();
        return { left, right };
      }),
    );
    boxes.sort((a, b) => a.left - b.left);
    for (let i = 1; i < boxes.length; i++) expect(boxes[i].left).toBeGreaterThanOrEqual(boxes[i - 1].right - 1);
    expect(boxes.at(-1)!.right).toBeLessThanOrEqual(390);
    await page.getByRole("button", { name: "1 comentário em aberto" }).tap();
    await page.getByRole("menuitem", { name: /Conferir no desenho/ }).tap();
    await expect(page.getByRole("dialog", { name: "Comentários" })).toContainText("Conferir no desenho.");
  });
});

test("what was begun in one document does not show in a copy of it", async ({ page }) => {
  await openDoc(page);
  await page.locator('[data-region="a"]').click();
  await page.keyboard.press("Meta+Alt+m");
  await panel(page).getByLabel("Write a comment…").fill("Only for this one");
  // the copy, with the same region ids, takes its place with the panel still open
  await page.evaluate(async () => {
    const store = await import(/* @vite-ignore */ `/src/${"store"}.ts`);
    store.loadDoc(JSON.parse(JSON.stringify(store.state.doc)), null);
  });
  await expect(panel(page)).toHaveCount(0);
  await page.locator('[data-region="a"]').click();
  await page.keyboard.press("Meta+Alt+m");
  await expect(panel(page).getByLabel("Write a comment…")).toHaveValue("");
});

test("a file with odd values where words should be still opens everything", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  mkdirSync(join(dir, "Beam.quire"), { recursive: true });
  const odd = {
    format: "quire/1",
    meta: {
      lang: "pt-BR",
      authors: "Ana",
      company: 7,
      review: {
        comments: [{ id: "1", region: "a", by: { a: 1 }, date: 20261222, text: "Why 6 m?" }],
        revisions: [{ rev: "A", date: 20261222, by: "Ana" }],
      },
    },
    regions: [{ id: "a", kind: "math", at: [36, 36], expr: "L := 6 m", background: 123 }],
  };
  writeFileSync(file(), JSON.stringify(odd));
  await page.goto(`/?open=${encodeURIComponent(join(dir, "Beam.quire"))}`);
  await mark(page, "a").click();
  await expect(panel(page).getByRole("listitem")).toContainText("Why 6 m?");
  await page.keyboard.press("Escape");
  await page.locator('[data-region="a"]').click({ button: "right" });
  expect(errors).toEqual([]);
  await expect(page.getByRole("menuitem", { name: "Comments…" })).toBeVisible();
  await page.keyboard.press("Escape");
  for (const command of ["insert_cover_report", "review"])
    await page.evaluate((c) => (window as any).__quire.runCommand(c), command);
  await expect(page.getByRole("list", { name: "Comments" })).toContainText("Why 6 m?");
  await page.keyboard.press("Escape");
  await expect(page.locator(".region.table")).toContainText("Ana");
  expect(errors).toEqual([]);
});

test("comments go with a region cut into another document, and the link says it carries them", async ({ page }) => {
  await openDoc(page, { comments: [{ id: "1", region: "b", by: "Ana", text: "Check this." }] });
  await page.getByRole("button", { name: "Share", exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText("Comments go with the link");
  await page.keyboard.press("Escape");
  await page.locator('[data-region="b"]').click();
  await page.keyboard.press("ControlOrMeta+x");
  await expect(mark(page, "b")).toHaveCount(0);
  await page.evaluate(async () => {
    const store = await import(/* @vite-ignore */ `/src/${"store"}.ts`);
    store.loadDoc({ format: "quire/1", regions: [] }, null);
  });
  await expect(page.locator(".region.math")).toHaveCount(0);
  await page.mouse.click(300, 400);
  await page.keyboard.press("ControlOrMeta+v");
  await expect(page.locator(".region.math .comment-mark")).toHaveAccessibleName("1 comment");
  await expect(page.locator(".region.math .comment-mark")).toHaveAttribute("title", /Ana: Check this\./);
});
