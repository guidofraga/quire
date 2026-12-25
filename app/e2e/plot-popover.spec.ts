// A plot's series and domain are edited in a popover under the plot, not in the sidebar (#159);
// the Region tab of the Inspector leads with the fields people open it for, and keeps the raw
// coordinates in a Position section that starts closed.
import { expect, type Page, test } from "./test";

async function blank(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Blank document/ }).click();
  await page.mouse.click(700, 250);
}

const inspector = (page: Page) => page.locator(".inspector");

async function openInspector(page: Page) {
  if (await inspector(page).evaluate((el) => el.classList.contains("collapsed")))
    await page.getByRole("button", { name: "Inspector" }).click();
  await expect(inspector(page)).not.toHaveClass(/collapsed/);
}

test("inserting a plot opens its popover, not the sidebar; a double-click opens it again", async ({ page }) => {
  await blank(page);
  await page.getByRole("button", { name: "Insert" }).click();
  await page.getByRole("menuitem", { name: /^Plot/ }).click();
  const plot = page.locator(".region.plot2d");
  const popover = page.getByRole("group", { name: "Plot" });
  await expect(popover).toBeVisible();
  await expect(inspector(page)).toHaveClass(/collapsed/);
  // the formula field has the keyboard, and the panel sits under the plot
  const formula = popover.getByRole("textbox", { name: "Plot", exact: true });
  await expect(formula).toBeFocused();
  const p = (await popover.boundingBox())!;
  expect(p.y).toBeGreaterThanOrEqual(0);
  expect(p.y + p.height).toBeLessThanOrEqual(page.viewportSize()!.height);

  await formula.fill("sin(x)");
  await popover.getByRole("textbox", { name: "Range" }).fill("0..6");
  await page.keyboard.press("Enter");
  await expect(popover).toHaveCount(0);
  await expect(inspector(page)).toHaveClass(/collapsed/);
  const drawn = plot.getByRole("img", { name: /^Plot of sin\(x\)/ });
  await expect(drawn).toBeVisible();
  await expect(drawn.locator("path").first()).toBeVisible();
  await expect(plot.locator(".plot-ticks text[text-anchor=middle]").last()).toHaveText("6");
  await expect(plot.locator(".err")).toHaveCount(0);

  // a double-click brings it back with what was typed, and Escape closes it
  await plot.dblclick();
  await expect(popover).toBeVisible();
  await expect(popover.getByRole("textbox", { name: "Plot", exact: true })).toHaveValue("sin(x)");
  await expect(popover.getByRole("textbox", { name: "Range" })).toHaveValue("0..6");
  await expect(inspector(page)).toHaveClass(/collapsed/);
  await page.keyboard.press("Escape");
  await expect(popover).toHaveCount(0);

  // another series is added, and removed, from the popover
  await plot.dblclick();
  await popover.getByRole("button", { name: "Add series" }).click();
  await expect(popover.getByRole("textbox", { name: "Plot", exact: true })).toHaveCount(2);
  // ready to type in, and in view
  await expect(popover.getByRole("textbox", { name: "Plot", exact: true }).last()).toBeFocused();
  await expect(popover.getByRole("textbox", { name: "Plot", exact: true }).last()).toBeInViewport({ ratio: 1 });
  // the plot says what is missing, which makes it taller: the panel stays on its side of it
  const side = async () => (await popover.boundingBox())!.y > (await plot.boundingBox())!.y;
  const before = await side();
  await expect(plot.locator(".err")).toBeVisible();
  expect(await side()).toBe(before);
  await popover.getByRole("button", { name: "Remove this series" }).last().click();
  await expect(popover.getByRole("textbox", { name: "Plot", exact: true })).toHaveCount(1);

  // a click on the page, away from the plot and the panel, closes it
  const box = (await popover.boundingBox())!;
  const at = (await plot.boundingBox())!;
  await page.mouse.click(Math.min(box.x, at.x) - 30, box.y + 10);
  await expect(popover).toHaveCount(0);
});

test("More options… opens the Inspector at the plot", async ({ page }) => {
  await blank(page);
  await page.getByRole("button", { name: "Insert" }).click();
  await page.getByRole("menuitem", { name: /^Plot/ }).click();
  const popover = page.getByRole("group", { name: "Plot" });
  await popover.getByRole("button", { name: "More options…" }).click();
  await expect(popover).toHaveCount(0);
  await expect(inspector(page)).not.toHaveClass(/collapsed/);
  await expect(inspector(page).getByText("Horizontal axis")).toBeVisible();
  await expect(inspector(page).getByRole("heading", { name: "Plot" }).first()).toBeVisible();
  // the sidebar's Position section is closed here too, and has the size
  const position = inspector(page).getByRole("button", { name: "Position" });
  await expect(position).toHaveAttribute("aria-expanded", "false");
});

test("a 3D plot has the same popover", async ({ page }) => {
  await blank(page);
  await page.getByRole("button", { name: "Insert" }).click();
  await page.getByRole("menuitem", { name: "3D Plot" }).click();
  const popover = page.getByRole("group", { name: "3D Plot" });
  await expect(popover).toBeVisible();
  await expect(inspector(page)).toHaveClass(/collapsed/);
  const z = popover.getByRole("textbox", { name: "z(x, y)" });
  await expect(z).toBeFocused();
  await z.fill("x^2 - y^2");
  await page.keyboard.press("Enter");
  await expect(popover).toHaveCount(0);
  await expect(page.getByRole("img", { name: "3D plot of x^2 - y^2" })).toBeVisible();
});

test("a formula's Region tab leads with Note, and keeps X and Y under a closed Position", async ({ page }) => {
  await blank(page);
  await page.keyboard.type("L:=6 m");
  await page.keyboard.press("Escape");
  await page.locator(".region.math").first().click();
  await openInspector(page);
  const insp = inspector(page);
  const fields = insp.locator(".insp-body :is(input, select)");
  await expect(fields.first()).toHaveAccessibleName(/Note/);
  await expect(insp.getByLabel("Result unit")).toBeVisible();
  await expect(insp.getByLabel("Decimals")).toBeVisible();
  await expect(insp.getByLabel("Expression")).toHaveCount(0);
  await expect(insp.getByLabel("Show the result")).toHaveCount(0);
  // Position is a closed disclosure at the bottom, reachable from the keyboard
  const position = insp.getByRole("button", { name: "Position" });
  await expect(position).toHaveAttribute("aria-expanded", "false");
  await expect(insp.getByLabel("X", { exact: true })).toHaveCount(0);
  await position.focus();
  await page.keyboard.press("Enter");
  await expect(position).toHaveAttribute("aria-expanded", "true");
  await expect(insp.getByLabel("X", { exact: true })).toBeVisible();
  await expect(insp.getByLabel("Y", { exact: true })).toBeVisible();
  await position.click();
  await expect(position).toHaveAttribute("aria-expanded", "false");
});
