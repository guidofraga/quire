// End to end: a comparison is a check by itself, no `=` needed.
import { expect, type Page, test } from "./test";
import { pane } from "./pane";

const regions = (page: Page) => page.locator(".region");

async function typeLines(page: Page, ...lines: string[]) {
  for (const [i, line] of lines.entries()) {
    await page.keyboard.type(line);
    await page.keyboard.press(i < lines.length - 1 ? "Enter" : "Escape");
  }
}

test("a comparison without = shows pass or fail, counts, and is listed in the summary", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Blank document/ }).click();
  await page.mouse.click(700, 250);
  await typeLines(page, "M := 50 kN*m", "M <= 60 kN*m", "M >= 60 kN*m", "ok := M <= 60 kN*m");
  await expect(regions(page)).toHaveCount(4);
  await expect(regions(page).nth(1).locator(".check-badge")).toHaveText("✓");
  await expect(regions(page).nth(2).locator(".check-badge")).toHaveText("✗ fails");
  // a definition holding a comparison is not a check, nor is a plain definition
  await expect(regions(page).nth(3).locator(".check-badge")).toHaveCount(0);
  await expect(regions(page).nth(0).locator(".check-badge")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "✗ 1 of 2 failing" })).toBeVisible();

  await page.getByRole("button", { name: "Insert" }).click();
  await page.getByRole("menuitem", { name: "Contents and Lists" }).click();
  await page.getByRole("menuitem", { name: "Summary of Checks" }).click();
  const summary = page.locator(".checks-summary");
  await expect(summary.locator(".contents-row")).toHaveCount(2);
  await expect(summary.locator(".checks-total")).toHaveText("1 of 2 failing");
});

test("the toolbar's checks menu names each check by its note, failing ones first in red", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Simply supported beam/ }).click();
  await page.getByRole("button", { name: "✗ 1 of 8 failing" }).click();
  const rows = page.getByRole("menu").getByRole("menuitem");
  await expect(rows).toHaveCount(8);
  // the failing check leads, marked ✗ in red, and says what it checks
  await expect(rows.first().locator(".cm-check.fail")).toHaveText("✗");
  await expect(rows.first()).toContainText("Fails:");
  await expect(rows.nth(1).locator(".cm-check.pass")).toHaveText("✓");
  await expect(rows.filter({ hasText: "total deflection" })).toHaveCount(1);
  await expect(rows.filter({ hasText: "bending, 6.2.5(1)" })).toHaveCount(1);
});

test("Document Settings can show how much of its limit each check uses, next to its badge", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Blank document/ }).click();
  await page.mouse.click(700, 250);
  await typeLines(page, "M := 50 kN*m", "M <= 60 kN*m", "M <= 40 kN*m");
  await expect(regions(page)).toHaveCount(3);
  const utilisation = page.locator(".check-badge .utilisation");
  await expect(utilisation).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+Alt+,");
  const box = page.getByRole("checkbox", { name: /Show how much of its limit each check uses/ });
  await pane(page, "Results");
  await box.check();
  await page.keyboard.press("Escape");
  // 50/60 passes at 83%, 50/40 fails at 125%
  await expect(regions(page).nth(1).locator(".check-badge")).toContainText("83%");
  await expect(regions(page).nth(2).locator(".check-badge")).toContainText("125%");
  await expect(utilisation).toHaveCount(2);
  // and it is the document's setting: turned off again, the percentages go
  await page.keyboard.press("ControlOrMeta+Alt+,");
  await box.uncheck();
  await page.keyboard.press("Escape");
  await expect(utilisation).toHaveCount(0);
});
