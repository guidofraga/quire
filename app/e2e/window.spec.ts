// The window around the page (docs/11-design-system.md): the categories of the settings dialogs,
// focus mode, targets big enough to hit, and a toolbar that fits a narrow window.
import { expect, type Page, test } from "./test";
import { audit } from "./axe";

async function blank(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Blank document/ }).click();
  await expect(page.getByRole("dialog", { name: "Welcome to Quire" })).toBeHidden();
}

test("the categories of Settings work from the keyboard, and the last one opens again", async ({ page }) => {
  await blank(page);
  await page.keyboard.press("Meta+,");
  const dialog = page.getByRole("dialog", { name: "Settings" });
  const tab = (name: string) => dialog.getByRole("tab", { name });
  await tab("General").focus();
  await expect(tab("General")).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowDown");
  await expect(tab("Appearance")).toBeFocused();
  await expect(tab("Appearance")).toHaveAttribute("aria-selected", "true");
  await expect(dialog.getByRole("tabpanel", { name: "Appearance" })).toBeVisible();
  await expect(dialog.getByRole("combobox", { name: "Theme" })).toBeVisible();
  // the list is one stop of Tab, and goes round
  await expect(dialog.locator('[role="tab"][tabindex="0"]')).toHaveCount(1);
  await page.keyboard.press("End");
  await expect(tab("New documents")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(tab("General")).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(tab("New documents")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await page.keyboard.press("Meta+,");
  await expect(tab("New documents")).toHaveAttribute("aria-selected", "true");
});

for (const locale of ["en-US", "pt-BR", "es"])
  test.describe(locale, () => {
    test.use({ locale });
    test("the categories keep to one line, and the one shown is in sight on a narrow window", async ({ page }) => {
      await page.goto("/");
      await page.keyboard.press("Escape");
      await page.keyboard.press("Meta+,");
      const tabs = page.getByRole("dialog").getByRole("tab");
      const heights = await tabs.evaluateAll((all) => all.map((t) => (t as HTMLElement).offsetHeight));
      expect(new Set(heights).size).toBe(1);
      await tabs.last().click();
      await page.keyboard.press("Escape");
      await page.setViewportSize({ width: 460, height: 700 });
      await page.keyboard.press("Meta+,");
      await expect(tabs.last()).toHaveAttribute("aria-selected", "true");
      await expect(tabs.last()).toBeInViewport({ ratio: 0.99 });
    });
  });

test("what is typed in a field of Document settings is kept when another category is chosen", async ({ page }) => {
  await blank(page);
  await page.keyboard.press("Alt+Meta+,");
  const dialog = page.getByRole("dialog", { name: "Document settings" });
  await dialog.getByLabel("Title", { exact: true }).fill("Beam report");
  await dialog.getByRole("tab").nth(1).click();
  await expect(dialog.getByLabel("Title", { exact: true })).toHaveCount(0);
  await dialog.getByRole("tab").first().click();
  await expect(dialog.getByLabel("Title", { exact: true })).toHaveValue("Beam report");
});

test("focus mode leaves the page alone, says when there is an error, and is left three ways", async ({ page }) => {
  await blank(page);
  const toolbar = page.locator(".toolbar");
  const bar = page.getByRole("toolbar", { name: "Focus mode" });
  await page.keyboard.press("Alt+Meta+Backslash");
  await expect(toolbar).toBeHidden();
  await expect(bar).toBeVisible();
  // typing goes to the page
  await page.keyboard.type("a:=2 m+1 s");
  await page.keyboard.press("Enter");
  await expect(bar.getByRole("button", { name: /1 error/ })).toBeVisible();
  // the button
  await bar.getByRole("button", { name: "Exit Focus Mode" }).click();
  await expect(toolbar).toBeVisible();
  await expect(bar).toHaveCount(0);
  // the shortcut again
  await page.keyboard.press("Escape");
  await page.keyboard.press("Alt+Meta+Backslash");
  await expect(toolbar).toBeHidden();
  await page.keyboard.press("Alt+Meta+Backslash");
  await expect(toolbar).toBeVisible();
  // a command about something it hides
  await page.keyboard.press("Alt+Meta+Backslash");
  await expect(toolbar).toBeHidden();
  await page.keyboard.press("Meta+k");
  await page.getByRole("dialog", { name: "Command palette" }).getByRole("combobox").fill("show inspector");
  await page.keyboard.press("Enter");
  await expect(toolbar).toBeVisible();
  await expect(page.locator(".inspector:not(.collapsed)")).toBeVisible();
});

test("focus mode and going back keep every region where it was", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Simply supported beam/ }).click();
  await expect(page.locator(".region.math .res").first()).toBeVisible();
  const places = () =>
    page.evaluate(() => {
      const doc = (window as unknown as { __quire: { state: { doc: unknown } } }).__quire.state.doc;
      return JSON.stringify(doc);
    });
  const before = await places();
  await page.keyboard.press("Alt+Meta+Backslash");
  await expect(page.locator(".toolbar")).toBeHidden();
  await page.keyboard.press("Alt+Meta+Backslash");
  await expect(page.locator(".toolbar")).toBeVisible();
  expect(await places()).toBe(before);
});

for (const width of [1240, 760, 480, 360]) {
  test(`the toolbar fits a window ${width} px wide, with targets of 24 px or more`, async ({ page }) => {
    await page.setViewportSize({ width, height: 700 });
    await blank(page);
    const seen = await page.locator(".toolbar").evaluate((bar) => {
      const box = bar.getBoundingClientRect();
      return [...bar.querySelectorAll<HTMLElement>("button")]
        .filter((b) => b.checkVisibility() && b.getBoundingClientRect().width > 0)
        .map((b) => {
          const r = b.getBoundingClientRect();
          const name = b.getAttribute("aria-label") ?? b.textContent;
          return { name, fits: r.left >= box.left - 0.5 && r.right <= box.right + 0.5, w: r.width, h: r.height };
        });
    });
    expect(seen.length).toBeGreaterThan(3);
    expect(seen.filter((b) => !b.fits || b.w < 24 || b.h < 24)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}

test("on a narrow window the Inspector lies over the page and closes again", async ({ page }) => {
  await page.setViewportSize({ width: 600, height: 700 });
  await blank(page);
  const pane = page.locator(".canvas-pane");
  const width = async () => (await pane.boundingBox())!.width;
  const before = await width();
  const button = page.locator(".toolbar").getByRole("button", { name: "Inspector" });
  await button.click();
  await expect(page.locator(".inspector:not(.collapsed)")).toBeVisible();
  expect(await width()).toBe(before);
  await button.click();
  await expect(page.locator(".inspector:not(.collapsed)")).toHaveCount(0);
});

for (const scheme of ["light", "dark"] as const) {
  test(`axe, ${scheme}: focus mode, every settings category and the narrow window`, async ({ page }) => {
    test.slow();
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
    await blank(page);
    for (const [keys, name] of [
      ["Meta+,", "Settings"],
      ["Alt+Meta+,", "Document settings"],
    ]) {
      await page.keyboard.press(keys);
      const tabs = page.getByRole("dialog", { name }).getByRole("tab");
      for (let i = 0; i < (await tabs.count()); i++) {
        await tabs.nth(i).click();
        await audit(page, `${name}, category ${i + 1}`, ".settings");
      }
      await page.keyboard.press("Escape");
    }
    await page.keyboard.press("Alt+Meta+Backslash");
    await expect(page.getByRole("toolbar", { name: "Focus mode" })).toBeVisible();
    await audit(page, "focus mode");
    await page.keyboard.press("Alt+Meta+Backslash");
    await page.setViewportSize({ width: 460, height: 700 });
    await audit(page, "narrow window");
  });
}
