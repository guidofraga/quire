// End to end: after an edit, the results it changed flash and a message counts them (#238).
import { expect, type Page, test } from "./test";
import { idle } from "./idle";
import { classicMath } from "./prefs";

async function lines(page: Page, ...text: string[]) {
  await page.goto("/");
  await page.getByRole("button", { name: /Blank document/ }).click();
  await page.mouse.click(700, 250);
  for (const line of text) {
    await page.keyboard.type(line);
    await page.keyboard.press("Enter");
  }
  await page.keyboard.press("Escape");
  await idle(page);
}

async function edit(page: Page, n: number, text: string) {
  await page.locator(".region.math").nth(n).dblclick();
  await expect(page.locator(".math-input")).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type(text);
  await page.keyboard.press("Enter");
}

test.beforeEach(async ({ page }) => classicMath(page));

test("an edit flashes the results it changed, with the definition, and says how many", async ({ page }) => {
  await lines(page, "L := 6 m", "M := L*9 kN =", "V := 3 kN =", "M <= 60 kN*m");
  const math = page.locator(".region.math");
  await expect(math).toHaveCount(4);
  // typing the document flashed nothing it didn't change
  await expect(page.locator(".region.changed")).toHaveCount(0);

  await edit(page, 0, "L := 8 m");
  await expect(page.locator(".toast")).toHaveText("L changed, 2 results updated, 1 check now fails");
  // a screen reader hears it after the line just edited
  await expect(page.getByRole("status")).toContainText(". L changed, 2 results updated, 1 check now fails");
  await expect(math.nth(0)).toHaveClass(/\bchanged-cause\b/);
  await expect(math.nth(1)).toHaveClass(/\bchanged\b/);
  await expect(math.nth(2)).not.toHaveClass(/\bchanged\b/);
  await expect(math.nth(3)).toHaveClass(/\bchanged-fail\b/);
  // and then it fades
  await expect(page.locator(".region.changed")).toHaveCount(0, { timeout: 4000 });
});

test("the flash can be turned off in Settings", async ({ page }) => {
  await page.addInitScript(() => {
    const prefs = JSON.parse(localStorage.getItem("quire.prefs") ?? "{}");
    localStorage.setItem("quire.prefs", JSON.stringify({ ...prefs, showChanges: false }));
  });
  await lines(page, "a := 1", "b := a + 1 =");
  await edit(page, 0, "a := 2");
  await expect(page.locator(".region.math").nth(1)).toContainText("3");
  await expect(page.locator(".region.changed")).toHaveCount(0);
  await expect(page.locator(".toast")).toHaveCount(0);
});

test("a notice has a Close button the keyboard reaches, and stays while it has focus", async ({ page }) => {
  await lines(page, "L := 6 m", "M := L*9 kN =");
  await expect(page.locator(".region.math")).toHaveCount(2);
  await edit(page, 0, "L := 8 m");
  const toast = page.locator(".toast");
  await expect(toast).toHaveText("L changed, 1 result updated");
  const close = toast.getByRole("button", { name: "Close" });
  await close.focus();
  // past its 4 s: still there, because focus is on it
  await page.waitForTimeout(4500);
  await expect(toast).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(toast).toBeHidden();
});
