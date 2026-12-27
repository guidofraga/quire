// End to end: a line of text becomes a heading, however it was written.
import { expect, type Page, test } from "./test";

const text = (page: Page) => page.locator(".region.text");
// the editor asks the machine which key is the shortcuts', and the app the browser, a Mac's here
const EDITOR = process.platform === "darwin" ? "Meta" : "Control";

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Blank document/ }).click();
  await page.mouse.click(500, 250);
});

/** A text box with these words, selected and not edited. */
async function selected(page: Page, words: string) {
  await page.getByRole("button", { name: "Text", exact: true }).click();
  await page.keyboard.type(words);
  await page.keyboard.press("Escape");
  await expect(text(page)).toHaveCount(1);
}

for (const [typed, result] of [
  ["2. + 3 =", "5"],
  ["2. * 3 m =", "6"],
  ["3. kN =", "3"],
])
  test(`"${typed}" is math, not the number of a title`, async ({ page }) => {
    await page.keyboard.type(typed);
    await page.keyboard.press("Escape");
    await expect(page.locator(".region.math .res")).toContainText(result);
    await expect(text(page)).toHaveCount(0);
  });

test("a list item becomes a heading from the style menu", async ({ page }) => {
  await page.getByRole("button", { name: "Text", exact: true }).click();
  await page.keyboard.type("Loads");
  await page.keyboard.press(`${EDITOR}+Shift+Digit7`);
  await expect(page.locator(".rich-editor ol")).toHaveCount(1);
  await page.locator(".fb-style").click();
  await page.getByRole("menuitemradio", { name: "Heading 1" }).click();
  await expect(page.locator(".rich-editor h1")).toHaveText("Loads");
  await expect(page.locator(".rich-editor ol")).toHaveCount(0);
});

test("the shortcuts work on a selected text box, once each", async ({ page }) => {
  await selected(page, "Loads");
  await page.keyboard.press("Meta+Alt+Digit2");
  await expect(text(page).locator("h2")).toHaveText("Loads");
  await page.keyboard.press("Meta+KeyB");
  await expect(text(page).locator("h2 strong")).toHaveText("Loads");
  await page.keyboard.press("Meta+KeyZ");
  await expect(text(page).locator("h2 strong")).toHaveCount(0);
  await expect(text(page).locator("h2")).toHaveText("Loads");
});

test("a list in a selected text box becomes a heading with one number", async ({ page }) => {
  await selected(page, "1. Loads on the beam");
  await page.keyboard.press("Meta+Alt+Digit1");
  await expect(text(page).locator("h1")).toHaveText("Loads on the beam");
  await expect(text(page).locator(".text-wrap")).toHaveAttribute("style", /--num: "1\. "/);
});

test("Convert to Text keeps a typed number as text, not as a list", async ({ page }) => {
  await page.keyboard.type("1. Loads");
  await page.keyboard.press("Escape");
  await page.locator(".region.math").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Convert to Text" }).click();
  await expect(text(page).locator("p")).toHaveText("1. Loads");
  await expect(text(page).locator("ol")).toHaveCount(0);
});
