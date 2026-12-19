// End to end: Insert ▸ Cross-Reference (⇧⌘R) in a text region puts a reference to a heading in the
// sentence, and the reference reads as the heading's number.
import { expect, test } from "@playwright/test";

test("⇧⌘R in text picks a heading and inserts a reference that reads as its number", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Simply supported beam/ }).click();
  await expect(page.locator('[data-region="bmdnwh"]')).toContainText(/123\.11\s*kN/, { timeout: 30_000 });
  // a new sentence on empty space below the document
  await page.keyboard.press("Shift+ControlOrMeta+t");
  const editor = page.locator(".rich-editor");
  await expect(editor).toBeFocused();
  await page.keyboard.type("See ");
  await page.keyboard.press("Shift+ControlOrMeta+r");
  const picker = page.getByRole("dialog", { name: "Insert cross-reference" });
  await expect(picker).toBeVisible();
  const targets = picker.getByRole("listbox", { name: "Targets" }).getByRole("option");
  expect(await targets.count()).toBeGreaterThan(0);
  const first = targets.first();
  const reads = (await first.locator(".palette-hint").textContent())!.trim();
  expect(reads).toMatch(/\d/);
  await page.keyboard.press("Enter");
  await expect(picker).toBeHidden();
  // the sentence now holds the reference, and shows the number the picker promised
  await expect(editor).toContainText(`See ${reads}`);
  await page.keyboard.press("Escape");
  await expect(page.locator(".region.text").last()).toContainText(reads);
});
