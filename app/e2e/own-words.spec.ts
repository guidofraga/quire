// End to end: what a document prints by itself ("1 of 8 failing", ✗, page numbers) is the user's to
// word, or to leave out.
import { audit } from "./axe";
import { pane } from "./pane";
import { expect, type Page, test } from "./test";

const summary = (page: Page) => page.locator(".checks-summary");

async function openBeam(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Simply supported beam/ }).click();
  await expect(summary(page).locator(".checks-total")).toHaveText("1 of 8 failing");
}

async function selectSummary(page: Page) {
  await summary(page)
    .locator(".contents-title")
    .click({ position: { x: 4, y: 4 } });
  const inspector = page.locator(".inspector");
  if (!(await inspector.isVisible())) await page.getByRole("button", { name: "Inspector" }).click();
  await expect(inspector.getByLabel("When some fail")).toBeVisible();
  return inspector;
}

test("the overall result of a summary is worded in the Inspector, emptied, and restored", async ({ page }) => {
  await openBeam(page);
  const inspector = await selectSummary(page);
  const field = inspector.getByLabel("When some fail");
  await expect(field).toHaveValue("{f} of {n} failing");
  await field.fill("{f} to review, of {n}");
  await field.press("Enter");
  await expect(summary(page).locator(".checks-total")).toHaveText("1 to review, of 8");

  await field.fill("");
  await field.press("Enter");
  await expect(summary(page).locator(".checks-total")).toHaveCount(0);
  await expect(field).toHaveAttribute("placeholder", "Not shown");
  await audit(page, "a word emptied", ".inspector");

  await inspector.getByRole("button", { name: "Restore the default text" }).click();
  await expect(summary(page).locator(".checks-total")).toHaveText("1 of 8 failing");
  await expect(field).toHaveValue("{f} of {n} failing");
});

test("a summary can go without its result, its title, its page numbers and its marks, and undo brings them back", async ({
  page,
}) => {
  await openBeam(page);
  const inspector = await selectSummary(page);
  await inspector.getByRole("checkbox", { name: "Show the overall result" }).uncheck();
  await expect(summary(page).locator(".checks-total")).toHaveCount(0);
  await expect(inspector.getByLabel("When some fail")).toHaveCount(0);
  await inspector.getByRole("checkbox", { name: "Show page numbers" }).uncheck();
  await expect(summary(page).locator(".contents-page")).toHaveCount(0);
  await inspector.getByLabel("Title").fill("");
  await inspector.getByLabel("Title").press("Enter");
  await expect(summary(page).locator(".contents-title")).toHaveCount(0);
  await inspector.getByRole("checkbox", { name: "Show ✓ and ✗" }).uncheck();
  await expect(summary(page).locator(".checks-mark")).toHaveCount(0);
  await expect(summary(page).locator(".contents-row")).toHaveCount(8);
  // those beside the checks themselves are another setting
  await expect(page.locator(".check-badge")).toHaveCount(8);
  for (let i = 0; i < 4; i++) await page.keyboard.press("Meta+z");
  await expect(summary(page).locator(".checks-total")).toHaveText("1 of 8 failing");
  await expect(summary(page).locator(".contents-page")).toHaveCount(8);
  await expect(summary(page).locator(".checks-mark")).toHaveCount(8);
});

test("Document Settings words the ✗ of a check, or hides the marks", async ({ page }) => {
  await openBeam(page);
  const failing = page.locator(".check-badge.fail");
  await expect(failing).toHaveText("✗ fails");
  await page.keyboard.press("ControlOrMeta+Alt+,");
  await pane(page, "Automatic text");
  await page.getByLabel("After the ✗ of a check").fill("revise");
  await page.getByLabel("After the ✗ of a check").press("Enter");
  await expect(failing).toHaveText("✗ revise");
  await pane(page, "Results");
  await page.getByRole("checkbox", { name: "Show ✓ or ✗ beside each check" }).uncheck();
  await expect(page.locator(".check-badge")).toHaveCount(0);
  await expect(summary(page).locator(".checks-mark")).toHaveCount(8);
});

test("what an empty list tells who edits isn't printed", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Blank document/ }).click();
  await page.getByRole("button", { name: "Insert" }).click();
  await page.getByRole("menuitem", { name: "Contents and Lists" }).click();
  await page.getByRole("menuitem", { name: "Summary of Checks" }).click();
  const hint = page.locator(".checks-summary .contents-empty");
  await expect(hint).toBeVisible();
  await page.emulateMedia({ media: "print" });
  await expect(hint).toHaveCSS("visibility", "hidden");
});
