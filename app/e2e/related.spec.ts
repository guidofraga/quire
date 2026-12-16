// End to end: an error about another line links to it (#239).
import { expect, test } from "@playwright/test";
import { classicMath } from "./prefs";

test.beforeEach(async ({ page }) => classicMath(page));

test("an error about another line links to it, marks it, and ⌥↩ goes there", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Blank document/ }).click();
  await page.mouse.click(700, 250);
  for (const line of ["f(t) := t^2", "x := 1", "f(1, 2) ="]) {
    await page.keyboard.type(line);
    await page.keyboard.press("Enter");
  }
  await page.keyboard.press("Escape");
  const math = page.locator(".region.math");
  await expect(math).toHaveCount(3);
  const call = math.nth(2);
  await expect(call.locator(".err-text")).toHaveText("f takes 1 argument, but got 2");

  // the note links to the definition; selecting the line marks it faintly
  await call.click();
  await expect(call).toHaveClass(/\bselected\b/);
  await expect(math.nth(0)).toHaveClass(/\brelated\b/);
  await expect(math.nth(1)).not.toHaveClass(/\brelated\b/);
  await call.getByRole("button", { name: "Go to f(t)" }).click();
  await expect(math.nth(0)).toHaveClass(/\bselected\b/);

  // from the keyboard: Tab to the line from the start, hear where it points, ⌥↩ goes there
  await page.mouse.click(1000, 600);
  await expect(page.locator(".region.selected")).toHaveCount(0);
  for (let i = 0; i < 3; i++) await page.keyboard.press("Tab");
  await expect(call).toHaveClass(/\bselected\b/);
  await expect(page.getByRole("status")).toContainText(/About f\(t\): (⌥↩|Alt\+Enter) goes there/);
  await page.keyboard.press("Alt+Enter");
  await expect(math.nth(0)).toHaveClass(/\bselected\b/);
  await expect(page.locator(".math-input")).toHaveCount(0);
});
