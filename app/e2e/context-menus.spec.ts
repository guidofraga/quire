// Context menus (#157): the canvas menu groups its Insert rows in a submenu, a section's
// colours are one row of dots, the ✓ column is only there when something can be checked,
// and menus stay inside the window.
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "./test";
import { idle } from "./idle";
import { audit } from "./axe";

async function blank(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Blank document/ }).click();
  await page.mouse.click(700, 250);
  await page.keyboard.press("Escape");
}

const menus = (page: Page) => page.getByRole("menu");
const insertRow = (page: Page) => page.getByRole("menuitem", { name: "Insert", exact: true });

/** Arrow down until `item` has focus. */
async function arrowTo(page: Page, item: ReturnType<Page["getByRole"]>) {
  for (let i = 0; i < 20 && !(await item.evaluate((el) => el === document.activeElement)); i++)
    await page.keyboard.press("ArrowDown");
  await expect(item).toBeFocused();
}

test.describe("canvas menu", () => {
  test("is a short list with Insert as a submenu that keeps every insert reachable", async ({ page }) => {
    await blank(page);
    await page.mouse.click(700, 300, { button: "right" });
    const main = menus(page).first();
    await expect(main.locator(":scope > .cm-item")).toHaveCount(10); // 9 outside Page View
    await expect(insertRow(page)).toHaveAttribute("aria-haspopup", "menu");
    await expect(insertRow(page)).toHaveAttribute("aria-expanded", "false");
    await insertRow(page).hover();
    await expect(insertRow(page)).toHaveAttribute("aria-expanded", "true");
    const sub = menus(page).nth(1);
    await expect(sub).toHaveAccessibleName("Insert");
    const names = await sub.getByRole("menuitem").allTextContents();
    expect(names.map((n) => n.replace(/[⌥⇧⌘↩]+[A-Z]?|(Ctrl|Alt)\+.*$/g, "").trim())).toEqual([
      "Image…",
      "Table",
      "Table from Excel or CSV…",
      "Plot",
      "3D Plot",
      "Solve Block",
      "Choice",
      "Slider",
      "Number Field",
      "Area",
      "Page Break",
    ]);
    // every one has its picture, as in the toolbar's Insert menu
    await expect(sub.locator(".cm-item:not(:has(.cm-icon))")).toHaveCount(0);
    // the lists are beside it, not a third menu deep
    await page.getByRole("menuitem", { name: "Contents and Lists" }).hover();
    await expect(sub).toHaveAccessibleName("Contents and Lists");
    expect(await sub.getByRole("menuitem").allTextContents()).toEqual([
      "Contents",
      "List of Figures",
      "List of Tables",
      "Summary of Checks",
      "Summary of Inputs",
      "Revisions and Signatures",
    ]);
  });

  test("Insert opens with → and closes with ← or Esc, and Enter inserts", async ({ page }) => {
    await blank(page);
    await page.mouse.click(700, 300, { button: "right" });
    await arrowTo(page, insertRow(page));
    await page.keyboard.press("ArrowRight");
    const sub = menus(page).nth(1);
    await expect(sub.getByRole("menuitem", { name: "Image…" })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(sub.getByRole("menuitem", { name: /^Table\b(?! from)/ })).toBeFocused();
    await page.keyboard.press("ArrowLeft");
    await expect(insertRow(page)).toBeFocused();
    await expect(menus(page)).toHaveCount(1);
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Escape");
    await expect(insertRow(page)).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(menus(page)).toHaveCount(0);
    await expect(page.locator(".region.table")).toHaveCount(1);
  });

  test("the first-level rows are still there: Page View, headers and Document Settings", async ({ page }) => {
    await blank(page);
    await page.mouse.click(700, 300, { button: "right" });
    await expect(page.getByRole("menuitem", { name: "Paste" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "Insert Math" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "Insert Text" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "Document Settings…" })).toBeVisible();
  });

  test("the submenu flips to the left near the right edge and menus stay inside the window", async ({ page }) => {
    await blank(page);
    // letters as wide as some systems' (Linux): the menus are wider than the least they can be
    await page.addStyleTag({ content: ".context-menu * { letter-spacing: 0.6px }" });
    const size = page.viewportSize()!;
    await page.mouse.click(size.width - 30, size.height - 6, { button: "right" });
    await insertRow(page).hover();
    const main = (await menus(page).first().boundingBox())!;
    const sub = (await menus(page).nth(1).boundingBox())!;
    expect(sub.x + sub.width).toBeLessThanOrEqual(main.x + 10);
    for (const box of [main, sub]) {
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(size.width);
      expect(box.y + box.height).toBeLessThanOrEqual(size.height);
    }
    // the menu rests on the bottom margin, not above it by a guessed height
    expect(size.height - (main.y + main.height)).toBeLessThan(8);
  });
});

test.describe("section menu", () => {
  let dir = "";
  test.beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "quire-menus-e2e-"));
    mkdirSync(join(dir, "Mechanics"));
  });
  test.afterEach(() => rmSync(dir, { recursive: true, force: true }));

  async function openSectionMenu(page: Page) {
    await page.goto(`/?notebook=${encodeURIComponent(dir)}`);
    await expect(page.getByRole("navigation", { name: "Notebook" })).toBeVisible();
    await page.getByRole("treeitem", { name: "Mechanics, section", exact: true }).click({ button: "right" });
  }

  test("colours are one row of dots with names, a checked state and no ✓ column", async ({ page }) => {
    await openSectionMenu(page);
    const group = page.getByRole("group", { name: "Colour" });
    const dots = group.getByRole("menuitemradio");
    await expect(dots).toHaveCount(10);
    await expect(group.getByRole("menuitemradio", { name: "Red" })).toBeVisible();
    await expect(group.getByRole("menuitemradio", { name: "No Colour" })).toHaveAttribute("aria-checked", "true");
    // one row high, whatever the number of colours
    const boxes = await dots.evaluateAll((els) => els.map((e) => e.getBoundingClientRect().y));
    expect(new Set(boxes.map(Math.round)).size).toBe(1);
    // nothing in this menu can be checked: no gutter
    await expect(menus(page).locator(".cm-check")).toHaveCount(0);
    await expect(menus(page)).not.toHaveClass(/has-checks/);
    // a mouse click picks, and the menu shows it next time
    await group.getByRole("menuitemradio", { name: "Red" }).click();
    await expect(menus(page)).toHaveCount(0);
    await idle(page);
    await page.getByRole("treeitem", { name: "Mechanics, section", exact: true }).click({ button: "right" });
    await expect(page.getByRole("menuitemradio", { name: "Red" })).toHaveAttribute("aria-checked", "true");
    await expect(page.getByRole("menuitemradio", { name: "No Colour" })).toHaveAttribute("aria-checked", "false");
  });

  test("the dots work from the keyboard: ↑/↓ reach the row, ←/→ move across it, Enter picks", async ({ page }) => {
    await openSectionMenu(page);
    const dot = (name: string) => page.getByRole("menuitemradio", { name });
    await arrowTo(page, dot("No Colour"));
    await page.keyboard.press("ArrowRight");
    await expect(dot("Red")).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(dot("Orange")).toBeFocused();
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowLeft");
    await expect(dot("No Colour")).toBeFocused();
    await page.keyboard.press("End");
    await expect(dot("Grey")).toBeFocused();
    // ↓ leaves the row for the next item
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("menuitem", { name: "Move to Trash…" })).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await expect(dot("No Colour")).toBeFocused();
    await page.keyboard.press("End");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Enter");
    await expect(menus(page)).toHaveCount(0);
    await idle(page);
    await page.getByRole("treeitem", { name: "Mechanics, section", exact: true }).click({ button: "right" });
    await expect(dot("Pink")).toHaveAttribute("aria-checked", "true");
  });
});

test("a formula's menu is short enough to scan, and its labels line up", async ({ page }) => {
  await blank(page);
  await page.mouse.click(700, 250);
  await page.keyboard.type("x:=2 m=");
  await page.keyboard.press("Escape");
  await page.locator(".region").first().click({ button: "right" });
  const main = menus(page).first();
  expect(await main.locator(":scope > .cm-item").count()).toBeLessThanOrEqual(18);
  const lefts = await main.locator(".cm-label").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().left));
  expect(Math.max(...lefts) - Math.min(...lefts)).toBeLessThan(0.5);
  // decimals are about how the result shows
  await page.getByRole("menuitem", { name: "Display" }).hover();
  await page.getByRole("menuitem", { name: /^More Decimals/ }).click();
  await expect(menus(page)).toHaveCount(0);
});

test("a menu with checks keeps its ✓ column", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Blank document/ }).click();
  await page.mouse.click(700, 250);
  await page.keyboard.type("x=2");
  await page.keyboard.press("Escape");
  await page.locator(".region").first().click({ button: "right" });
  await expect(menus(page)).toHaveClass(/has-checks/);
  await expect(menus(page).locator(".cm-check")).not.toHaveCount(0);
  await page.keyboard.press("Escape");
  // the canvas menu has Page View to check, so it has the column too
  await page.mouse.click(700, 500, { button: "right" });
  await expect(menus(page).first()).toHaveClass(/has-checks/);
});

for (const scheme of ["light", "dark"] as const) {
  test(`the canvas, formula and section menus pass axe in ${scheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
    await blank(page);
    await page.mouse.click(700, 300, { button: "right" });
    await insertRow(page).hover();
    await expect(menus(page)).toHaveCount(2);
    await audit(page, "canvas menu", ".context-menu");
    await page.keyboard.press("Escape");
    await page.mouse.click(700, 250);
    await page.keyboard.type("x=2");
    await page.keyboard.press("Escape");
    await page.locator(".region").first().click({ button: "right" });
    await audit(page, "formula menu", ".context-menu");
    const dir = mkdtempSync(join(tmpdir(), "quire-menus-axe-"));
    try {
      mkdirSync(join(dir, "Mechanics"));
      await page.goto(`/?notebook=${encodeURIComponent(dir)}`);
      await page.getByRole("treeitem", { name: "Mechanics, section", exact: true }).click({ button: "right" });
      await page.getByRole("menuitemradio", { name: "Blue" }).focus();
      await audit(page, "section menu", ".context-menu");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}
