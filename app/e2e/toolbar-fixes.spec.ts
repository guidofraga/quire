// End to end: the toolbar's Text button while typing math (#152), the errors menu listing every
// error it counts and no error on an empty line (#151), and Settings ▸ Theme in a browser (#150).
import { expect, type Page, test } from "./test";
import { choose } from "./select";
import { classicMath } from "./prefs";
import { showView, viewButton } from "./view";
import { idle } from "./idle";
import { pane } from "./pane";

async function blank(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Blank document/ }).click();
  await page.mouse.click(500, 300);
}

test("Text in the toolbar turns the math being typed into text", async ({ page }) => {
  await blank(page);
  await page.keyboard.type("q*L");
  await expect(page.locator(".region.math.editing")).toHaveCount(1);
  await page.getByRole("toolbar", { name: "Insert" }).getByRole("button", { name: "Text" }).click();
  await page.keyboard.press("Escape");
  await expect(page.locator(".region")).toHaveCount(1);
  await expect(page.locator(".region.math")).toHaveCount(0);
  await expect(page.locator(".region.text")).toContainText("q*L");
});

test("the errors menu lists an error in a solve block's line", async ({ page }) => {
  await classicMath(page);
  await page.goto("/");
  await page.getByRole("button", { name: /Blank document/ }).click();
  await page.getByRole("button", { name: "Insert" }).click();
  await page.getByRole("menuitem", { name: "Solve Block" }).click();
  const block = page.getByRole("group", { name: "Solve block for x, y" });
  await expect(block.locator("input.math-input")).toBeFocused();
  // the first constraint names something that doesn't exist
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("x^2 + qq^2 = 4");
  await page.keyboard.press("Escape");
  const pill = page.getByRole("toolbar", { name: "Document" }).locator("button.errors");
  await expect(pill).toBeVisible();
  const count = Number((await pill.textContent())?.match(/\d+/)?.[0]);
  await pill.click();
  // one row for every error counted, the constraint among them
  const rows = page.getByRole("menu").getByRole("menuitem");
  await expect(rows).toHaveCount(count);
  await expect(rows.filter({ hasText: "qq" }).first()).toBeVisible();
});

test("an empty math line shows no error, however long you wait", async ({ page }) => {
  await blank(page);
  await page.getByRole("toolbar", { name: "Insert" }).getByRole("button", { name: "Math" }).click();
  await expect(page.locator(".region.math.editing")).toHaveCount(1);
  // the engine has answered and the pause after which errors show (1.5 s) is over
  await idle(page);
  await expect(page.locator(".region.math .err")).toHaveCount(0);
  await expect(page.getByRole("toolbar", { name: "Document" }).locator("button.errors")).toHaveCount(0);
});

/** The page's chrome colour, a token the dark theme changes. */
const chrome = (page: Page) =>
  page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--chrome").trim());

async function chooseTheme(page: Page, theme: "Light" | "Dark" | "Match system") {
  await page.keyboard.press("Meta+,");
  const dialog = page.getByRole("dialog", { name: "Settings" });
  await expect(dialog).toBeVisible();
  await pane(dialog, "Appearance");
  await choose(page, dialog.getByRole("combobox", { name: "Theme" }), { label: theme });
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
}

test("Settings ▸ Theme turns the window dark or light, whatever the system says", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await blank(page);
  await page.keyboard.press("Escape");
  const light = await chrome(page);
  await chooseTheme(page, "Dark");
  await expect.poll(() => chrome(page)).not.toBe(light);
  const dark = await chrome(page);
  // the choice is kept: a reload opens dark
  await page.reload();
  await expect.poll(() => chrome(page)).toBe(dark);

  // Light wins over a dark system
  await page.emulateMedia({ colorScheme: "dark" });
  await page.getByRole("button", { name: /Blank document/ }).click();
  await chooseTheme(page, "Light");
  await expect.poll(() => chrome(page)).toBe(light);
  // and Match system follows it again
  await chooseTheme(page, "Match system");
  await expect.poll(() => chrome(page)).toBe(dark);
});

// the shortcuts Windows lost (#168); the page runs them from the same table as the desktop app
test("Ctrl+Shift+M, T, I and P insert math, text and an image, and switch the view", async ({ page }) => {
  await blank(page);
  await page.keyboard.press("ControlOrMeta+Shift+m");
  await expect(page.locator(".region.math.editing")).toHaveCount(1);
  await page.keyboard.type("a:=1");
  await page.keyboard.press("Escape");
  await page.mouse.click(500, 420);
  await page.keyboard.press("ControlOrMeta+Shift+t");
  await page.keyboard.type("words");
  await page.keyboard.press("Escape");
  await expect(page.locator(".region.text")).toContainText("words");
  const chooser = page.waitForEvent("filechooser");
  await page.keyboard.press("ControlOrMeta+Shift+i");
  await chooser;
  // the view menu's button names the view showing
  const view = viewButton(page);
  const before = await view.getAttribute("aria-label");
  await page.keyboard.press("ControlOrMeta+Shift+p");
  await expect(view).not.toHaveAttribute("aria-label", before ?? "");
});

// one family of drawn icons, and a ▾ on the buttons that open a menu (#158)
test("the toolbar's buttons draw line icons, and only the menu buttons show a ▾", async ({ page }) => {
  await blank(page);
  const tools = page.getByRole("toolbar", { name: "Insert" });
  for (const name of ["Math", "Text", "Insert"]) {
    const button = tools.getByRole("button", { name, exact: true });
    await expect(button.locator("svg").first()).toBeVisible();
    // no characters but the label: the icon is drawn, not a font's glyph
    await expect(button).toHaveText(name);
    await expect(button.locator(".chevron")).toHaveCount(name === "Insert" ? 1 : 0);
  }
  await expect(viewButton(page).locator(".chevron")).toHaveCount(1);
});

test("the view menu picks the free canvas or pages, with Page Guides on the canvas", async ({ page }) => {
  await blank(page);
  await expect(page.getByRole("button", { name: "Canvas", exact: true })).toHaveCount(0);
  await showView(page, "Canvas");
  await expect(viewButton(page)).toHaveAccessibleName("View and zoom, canvas, 100%");
  await viewButton(page).click();
  const canvas = page.getByRole("menuitemradio", { name: "Canvas", exact: true });
  await expect(canvas).toHaveAttribute("aria-checked", "true");
  await expect(page.getByRole("menuitemcheckbox", { name: "Page Guides" })).toBeVisible();
  await page.getByRole("menuitemradio", { name: /^Pages/ }).click();
  await expect(page.locator(".viewport.page-view")).toBeVisible();
  await expect(viewButton(page)).toHaveAccessibleName("View and zoom, pages, 100%");
  await viewButton(page).click();
  const pages = page.getByRole("menuitemradio", { name: /^Pages/ });
  await expect(pages).toHaveAttribute("aria-checked", "true");
  await expect(page.getByRole("menuitemcheckbox", { name: "Page Guides" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  // ⇧⌘P still switches back
  await page.keyboard.press("Meta+Shift+p");
  await expect(viewButton(page)).toHaveAccessibleName("View and zoom, canvas, 100%");
});
