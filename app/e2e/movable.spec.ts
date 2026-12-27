// Dialogs are moved by their header, to see the page behind them (a11y.ts, `movable`).
import { expect, type Page, test } from "./test";

const dialog = (page: Page) => page.getByRole("dialog", { name: "Settings" });
const command = (page: Page, name: string) =>
  page.evaluate((c) => {
    (window as unknown as { __quire: { runCommand(c: string): void } }).__quire.runCommand(c);
  }, name);
/** Where the dialog is, once it has finished opening. */
const at = async (page: Page) => {
  await dialog(page).evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  return (await dialog(page).boundingBox())!;
};

/** Press on the dialog's title, move by (dx, dy) and let go. */
async function drag(page: Page, dx: number, dy: number) {
  const title = (await dialog(page).getByRole("heading", { name: "Settings" }).boundingBox())!;
  const [x, y] = [title.x + title.width / 2, title.y + title.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, y + dy / 2);
  await page.mouse.move(x + dx, y + dy);
  await page.mouse.up();
}

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page.getByRole("button", { name: /Blank document/ }).click();
  await command(page, "settings");
  await expect(dialog(page)).toBeVisible();
});

test("a dialog follows its header, and a double-click puts it back", async ({ page }) => {
  const home = await at(page);
  await drag(page, 150, 90);
  expect(await at(page)).toEqual({ ...home, x: home.x + 150, y: home.y + 90 });
  // a second drag goes on from there
  await drag(page, -50, 10);
  expect(await at(page)).toEqual({ ...home, x: home.x + 100, y: home.y + 100 });
  // it still works where it is: a list opens beside its field
  await dialog(page).getByRole("tab").nth(1).click();
  await expect(dialog(page).getByRole("tab").nth(1)).toHaveAttribute("aria-selected", "true");
  await dialog(page).getByRole("heading", { name: "Settings" }).dblclick();
  expect(await at(page)).toEqual(home);
});

test("the header can't be lost outside the window, whatever is done", async ({ page }) => {
  const reachable = async () => {
    const box = await at(page);
    const size = page.viewportSize()!;
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeLessThanOrEqual(size.height - 48);
    expect(box.x + box.width).toBeGreaterThanOrEqual(120);
    expect(box.x).toBeLessThanOrEqual(size.width - 120);
  };
  for (const [dx, dy] of [
    [4000, 4000],
    [-4000, -4000],
    [4000, 300],
  ]) {
    await drag(page, dx, dy);
    await reachable();
    await dialog(page).locator("header").dispatchEvent("dblclick", { bubbles: true });
  }
  await drag(page, 500, 400);
  await page.setViewportSize({ width: 700, height: 460 });
  await expect(async () => reachable()).toPass();
});

test("it opens in the middle again, and its buttons and fields don't move it", async ({ page }) => {
  const home = await at(page);
  await drag(page, 120, 60);
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  await command(page, "settings");
  expect(await at(page)).toEqual(home);
  const tab = (await dialog(page).getByRole("tab").first().boundingBox())!;
  await page.mouse.move(tab.x + 20, tab.y + 10);
  await page.mouse.down();
  await page.mouse.move(tab.x + 120, tab.y + 80);
  await page.mouse.up();
  expect(await at(page)).toEqual(home);
});

test("an open dialog isn't printed over the page", async ({ page }) => {
  await page.emulateMedia({ media: "print" });
  await expect(dialog(page)).toBeHidden();
  await expect(page.locator("div.sheet").first()).toBeVisible();
});
