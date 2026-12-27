// End to end: what each setting changes on screen. Settings ▸ Appearance and Editing take effect
// at once, and are kept for the next visit.
import { expect, type Page, test } from "./test";
import { idle } from "./idle";
import { classicMath } from "./prefs";
import { choose } from "./select";
import { pane } from "./pane";

async function blank(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Blank document/ }).click();
}

async function settings(page: Page) {
  await page.keyboard.press("ControlOrMeta+,");
  const dialog = page.getByRole("dialog", { name: "Settings" });
  await expect(dialog).toBeVisible();
  return dialog;
}

const close = (page: Page) => page.keyboard.press("Escape");

test("Canvas background changes the pattern behind the page, and is kept", async ({ page }) => {
  await blank(page);
  // the free canvas has the pattern; the page view hides it
  const canvas = page.locator(".viewport");
  if (await canvas.evaluate((el) => el.classList.contains("page-view"))) {
    await page.keyboard.press("Shift+ControlOrMeta+p");
    await expect(canvas).not.toHaveClass(/page-view/);
  }
  await expect(canvas).toHaveClass(/pattern-dots/);
  const dialog = await settings(page);
  await pane(dialog, "Appearance");
  await choose(page, dialog.getByRole("combobox", { name: "Canvas background" }), { label: "Ruled lines" });
  await expect(canvas).toHaveClass(/pattern-lines/);
  await close(page);
  await page.reload();
  await page.getByRole("button", { name: /Blank document/ }).click();
  if (await canvas.evaluate((el) => el.classList.contains("page-view")))
    await page.keyboard.press("Shift+ControlOrMeta+p");
  await expect(canvas).toHaveClass(/pattern-lines/);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("quire.prefs") ?? "{}").canvasPattern);
  expect(stored).toBe("lines");
});

test("Inline units draws a quantity's per-unit on one line, or as a fraction", async ({ page }) => {
  await classicMath(page);
  await blank(page);
  await page.mouse.click(600, 260);
  await page.keyboard.type("q:=12 kN/m");
  await page.keyboard.press("Escape");
  const line = page.locator(".region.math").first();
  await expect(line.locator("mfrac")).toHaveCount(0);
  const dialog = await settings(page);
  await pane(dialog, "Appearance");
  await dialog.getByRole("checkbox", { name: "Inline units (km/h)" }).uncheck();
  await close(page);
  await expect(line.locator("mfrac")).toHaveCount(1);
});

test("Unit and constant tooltips explain a unit on hover, and stay quiet when off", async ({ page }) => {
  await classicMath(page);
  await blank(page);
  await page.mouse.click(600, 260);
  await page.keyboard.type("F:=12 kN=");
  await page.keyboard.press("Escape");
  const unit = page.locator(".region.math [data-k]").first();
  await unit.hover();
  await expect(page.getByRole("tooltip")).toContainText("= 1000 N");
  await page.mouse.move(5, 5);
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  const dialog = await settings(page);
  await pane(dialog, "Editing");
  await dialog.getByRole("checkbox", { name: "Unit and constant tooltips" }).uncheck();
  await close(page);
  await unit.hover();
  // it opens 350 ms after the pointer arrives when it is going to: a hover with the setting on
  // would show it by now, so look for it as long as that takes, and a little more
  await expect(page.getByRole("tooltip")).toHaveCount(0, { timeout: 1500 });
});

test("Return and Delete push content down: Enter on empty space opens a line, until it is turned off", async ({
  page,
}) => {
  await classicMath(page);
  await blank(page);
  await page.mouse.click(600, 500);
  await page.keyboard.type("a:=1");
  await page.keyboard.press("Escape");
  const first = page.locator(".region.math").first();
  const id = (await first.getAttribute("data-region"))!;
  const region = page.locator(`[data-region="${id}"]`);
  const top = async () => Math.round((await region.boundingBox())!.y);
  const y0 = await top();
  // the red cross above it, then Enter: a line opens and the formula moves down one
  await page.mouse.click(600, 300);
  await page.keyboard.press("Enter");
  await expect.poll(top).toBeGreaterThan(y0);
  await idle(page);
  const y1 = await top();
  const dialog = await settings(page);
  await pane(dialog, "Editing");
  await dialog.getByRole("checkbox", { name: "Return and Delete push content down" }).uncheck();
  await close(page);
  await page.mouse.click(600, 300);
  await page.keyboard.press("Enter");
  // Enter starts a formula at the cross instead, and nothing is pushed
  await expect(page.locator(".region.math")).toHaveCount(2);
  await idle(page);
  expect(await top()).toBe(y1);
});

test("PDF export's image resolution is chosen and kept; Compress photos belongs to the desktop app", async ({
  page,
}) => {
  await blank(page);
  const dialog = await settings(page);
  await pane(dialog, "PDF export");
  // a browser prints through the system dialog, so there is no photo compression to choose
  await expect(dialog.getByRole("checkbox", { name: "Compress photos" })).toHaveCount(0);
  await choose(page, dialog.getByRole("combobox", { name: "Image resolution" }), { label: "150 dpi (smaller)" });
  await close(page);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("quire.prefs") ?? "{}").exportDpi);
  expect(stored).toBe(150);
  await page.reload();
  await page.getByRole("button", { name: /Blank document/ }).click();
  const again = await settings(page);
  await pane(again, "PDF export");
  await expect(again.getByRole("combobox", { name: "Image resolution" })).toContainText("150 dpi");
});
