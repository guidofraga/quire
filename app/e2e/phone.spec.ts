// A document opened on a phone (#76): read, not edited. The page fits the screen, a swipe
// scrolls it, and a tap on a definition changes its value so the results below recompute.
import { expect, type Page, test } from "@playwright/test";

/** Nothing on the page is wider than the screen (the page itself is drawn inside the canvas). */
async function noSidewaysScroll(page: Page) {
  const { scroll, width } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    width: window.innerWidth,
  }));
  expect(scroll).toBeLessThanOrEqual(width);
}

async function openTemplate(page: Page, name: string) {
  await page.goto("/");
  const welcome = page.getByRole("dialog", { name: "Welcome to Quire" });
  await expect(welcome).toBeVisible();
  await noSidewaysScroll(page);
  await welcome.getByRole("button", { name: new RegExp(name) }).tap();
  await expect(welcome).toBeHidden();
  await expect(page.locator(".region.math").first()).toBeVisible();
}

test("the Welcome screen and the templates list fit a phone, with no shortcuts shown", async ({ page }) => {
  await page.goto("/");
  const welcome = page.getByRole("dialog", { name: "Welcome to Quire" });
  await expect(welcome).toBeVisible();
  await noSidewaysScroll(page);
  await expect(welcome.locator(".welcome-key").first()).toBeHidden();
  const box = await welcome.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  await welcome.getByRole("button", { name: /All templates/ }).tap();
  await expect(page.getByRole("dialog", { name: "New from template" })).toBeVisible();
  await noSidewaysScroll(page);
});

test("a document fits the screen's width, with a reading toolbar", async ({ page }) => {
  await openTemplate(page, "Simply supported beam");
  const sheet = await page.locator(".sheet").first().boundingBox();
  const width = page.viewportSize()!.width;
  expect(sheet!.x).toBeGreaterThanOrEqual(0);
  expect(sheet!.x + sheet!.width).toBeLessThanOrEqual(width);
  await noSidewaysScroll(page);
  // the menu, the title, the checks and Share; no insert tools, zoom or Inspector
  await expect(page.getByRole("button", { name: "Menu" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Share", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "✗ 1 of 8 failing", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Math" })).toBeHidden();
  await expect(page.getByRole("button", { name: "Inspector" })).toBeHidden();
});

test("a tap on a definition changes its value, and every result below follows", async ({ page }) => {
  await openTemplate(page, "Simply supported beam");
  await page.locator(".region.math", { hasText: /^L is defined as 7 metres/ }).tap();
  const sheet = page.getByRole("dialog", { name: "Change L" });
  await expect(sheet).toBeVisible();
  const field = sheet.getByRole("textbox", { name: "Value" });
  await expect(field).toHaveValue("7 m");
  await field.fill("5 m");
  await sheet.getByRole("button", { name: "Update" }).tap();
  await expect(sheet).toBeHidden();
  // a shorter span: the deflection check that failed now passes
  await expect(page.getByRole("button", { name: "✓ 8 checks", exact: true })).toBeVisible();
  // a tap on a line that isn't a plain definition opens nothing, and nothing is selected
  await page
    .locator(".region.math", { hasText: /^M Ed is defined as/ })
    .first()
    .tap();
  await expect(page.getByRole("dialog", { name: /^Change/ })).toHaveCount(0);
  await expect(page.locator(".region.selected")).toHaveCount(0);
});

test("a swipe scrolls the page instead of selecting", async ({ page }) => {
  await openTemplate(page, "Simply supported beam");
  const scene = page.locator(".scene");
  const before = (await scene.boundingBox())!.y;
  await page.mouse.move(200, 600);
  await page.mouse.down();
  for (let y = 580; y >= 260; y -= 40) await page.mouse.move(200, y);
  await page.mouse.up();
  const after = (await scene.boundingBox())!.y;
  expect(before - after).toBeGreaterThan(250);
  await expect(page.locator(".region.selected")).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: /^Change/ })).toHaveCount(0);
});

test("a choice opens from a tap and its pick recomputes the page", async ({ page }) => {
  await openTemplate(page, "Projectile motion");
  const intro = page.locator(".region.text", { hasText: /^A ball is kicked/ });
  await expect(intro).toContainText("13.16");
  await page.locator(".region.choice").first().tap();
  await page.getByRole("option", { name: "60 deg" }).tap();
  await expect(intro).toContainText("23.89");
});
