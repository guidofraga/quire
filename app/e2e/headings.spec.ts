// End to end: a line of text becomes a heading, however it was written.
import { classicMath } from "./prefs";
import { expect, type Page, test } from "./test";

const text = (page: Page) => page.locator(".region.text");
const heading = (page: Page) => page.locator(".region.text h1");
const MOD = process.platform === "darwin" ? "Meta" : "Control";

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Blank document/ }).click();
  await page.mouse.click(500, 250);
});

test("a numbered title typed on the page is text at once, and becomes a heading with one number", async ({ page }) => {
  await page.keyboard.type("1. Loads on the beam");
  await page.keyboard.press("Escape");
  await expect(text(page)).toHaveCount(1);
  await expect(text(page).locator("ol")).toHaveCount(0);
  await expect(text(page).locator("p")).toHaveText("1. Loads on the beam");
  await page.keyboard.press(`${MOD}+Alt+Digit1`);
  await expect(heading(page)).toHaveText("Loads on the beam");
  await expect(text(page).locator(".text-wrap")).toHaveAttribute("style", /--num: "1\. "/);
});

test("a decimal number and a unit stay math", async ({ page }) => {
  await page.keyboard.type("1.5 kN =");
  await page.keyboard.press("Enter");
  await expect(page.locator(".region.math")).toHaveCount(1);
  await expect(text(page)).toHaveCount(0);
});

for (const typed of ["2.1. Beam design", "1. Introdução"])
  test(`"${typed}" is text as it was typed`, async ({ page }) => {
    await page.keyboard.type(typed);
    await page.keyboard.press("Escape");
    await expect(text(page).locator("p")).toHaveText(typed);
    await expect(text(page).locator("ol")).toHaveCount(0);
  });

test("a list item becomes a heading from the style menu", async ({ page }) => {
  await page.getByRole("button", { name: "Text", exact: true }).click();
  await page.keyboard.type("Loads");
  await page.keyboard.press(`${MOD}+Shift+Digit7`);
  await expect(page.locator(".rich-editor ol")).toHaveCount(1);
  await page.locator(".fb-style").click();
  await page.getByRole("menuitemradio", { name: "Heading 1" }).click();
  await expect(page.locator(".rich-editor h1")).toHaveText("Loads");
  await expect(page.locator(".rich-editor ol")).toHaveCount(0);
});

test("the shortcuts work on a selected text box, once each", async ({ page }) => {
  await page.getByRole("button", { name: "Text", exact: true }).click();
  await page.keyboard.type("Loads");
  await page.keyboard.press("Escape");
  await page.keyboard.press(`${MOD}+Alt+Digit2`);
  await expect(text(page).locator("h2")).toHaveText("Loads");
  await page.keyboard.press(`${MOD}+KeyB`);
  await expect(text(page).locator("h2 strong")).toHaveText("Loads");
  await page.keyboard.press(`${MOD}+KeyZ`);
  await expect(text(page).locator("h2 strong")).toHaveCount(0);
  await expect(text(page).locator("h2")).toHaveText("Loads");
});

test("Convert to Text keeps a typed number as text, not as a list", async ({ page }) => {
  // no space yet, so it is math
  await page.keyboard.type("1.");
  await page.keyboard.press("Escape");
  await page.locator(".region.math").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Convert to Text" }).click();
  await expect(text(page).locator("p")).toHaveText("1.");
  await expect(text(page).locator("ol")).toHaveCount(0);
});

test("a numbered title is text in the classic math editor too", async ({ page }) => {
  await classicMath(page);
  await page.goto("/");
  await page.getByRole("button", { name: /Blank document/ }).click();
  await page.mouse.click(500, 250);
  await page.keyboard.type("1. Loads on the beam");
  await page.keyboard.press("Escape");
  await expect(text(page).locator("p")).toHaveText("1. Loads on the beam");
});
