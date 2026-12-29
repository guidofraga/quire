// Accessibility: axe on the main states of the app, in light and dark, and the keyboard
// flows a person without a mouse depends on.
import { expect, type Page, test } from "./test";
import { audit } from "./axe";
import { classicMath } from "./prefs";
import { showView } from "./view";

const blankButton = (page: Page) => page.getByRole("button", { name: /Blank document/ });

for (const scheme of ["light", "dark"] as const) {
  test.describe(`axe, ${scheme}`, () => {
    test.beforeEach(async ({ page }) => {
      // no animations: axe would measure colours half faded in
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
      await page.goto("/");
      await expect(blankButton(page)).toBeVisible();
    });

    test("welcome screen and an empty document", async ({ page }) => {
      await audit(page, "welcome");
      await blankButton(page).click();
      await audit(page, "empty document");
    });

    test("format bar galleries and menus", async ({ page }) => {
      await blankButton(page).click();
      // the galleries are in the format bar while math is typed
      await page.keyboard.type("a:=1");
      await page.getByRole("button", { name: "Symbols" }).click();
      await expect(page.getByRole("dialog", { name: "Symbols" })).toBeVisible();
      await audit(page, "symbols gallery");
      await page.getByRole("tab", { name: "Units" }).click();
      await audit(page, "symbols gallery, units");
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "Structures" }).click();
      await expect(page.locator(".gallery-tile math").first()).toBeVisible();
      await audit(page, "structures gallery");
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: /^View and zoom/ }).click();
      await expect(page.getByRole("menu")).toBeVisible();
      await audit(page, "view menu");
    });

    test("a document with math, text, a table and a plot, on the canvas and in pages", async ({ page }) => {
      await page.getByRole("button", { name: /Simply supported beam/ }).click();
      // the rest of the window is inert until the welcome screen has gone
      await expect(page.getByRole("dialog", { name: "Welcome to Quire" })).toBeHidden();
      // (the closed inspector stays in the page, inert)
      await expect(page.locator("[inert]:not(.inspector.collapsed, .sidebar.collapsed)")).toHaveCount(0);
      await expect(page.locator(".region.plot2d").first()).toBeVisible();
      await expect(page.locator(".region.math .res").first()).toBeVisible();
      await audit(page, "beam, pages");
      await showView(page, "Canvas");
      await audit(page, "beam, canvas");
      await page.locator(".region.math").first().click({ button: "right" });
      await expect(page.getByRole("menu")).toBeVisible();
      await audit(page, "region menu");
      await page.keyboard.press("Escape");
      await page.locator(".region.table", { hasText: "Permanent" }).dblclick();
      await expect(page.getByRole("grid")).toBeVisible();
      await audit(page, "table being edited");
    });

    test("dialogs", async ({ page }) => {
      await blankButton(page).click();
      for (const [keys, name] of [
        ["ControlOrMeta+,", "Settings"],
        ["ControlOrMeta+Shift+n", "New from template"],
        ["ControlOrMeta+Shift+?", "Quire Help"],
        // the test browser says it is a Mac, so ⌘K, wherever the tests run (CI is Linux)
        ["Meta+k", "Command palette"],
        ["Alt+Meta+,", "Document settings"],
      ] as const) {
        await page.keyboard.press(keys);
        await expect(page.getByRole("dialog", { name })).toBeVisible();
        await audit(page, name);
        await page.keyboard.press("Escape");
        await expect(page.getByRole("dialog", { name })).toBeHidden();
      }
      await page.getByRole("button", { name: "Inspector" }).click();
      await audit(page, "inspector");
    });
  });
}

test.describe("keyboard", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/");
    await expect(blankButton(page)).toBeFocused();
    await page.keyboard.press("Enter");
  });

  test("insert a symbol from the Symbols gallery, and Esc returns to the button", async ({ page }) => {
    await classicMath(page);
    await page.reload(); // the page was already open when the preference was set
    await expect(blankButton(page)).toBeFocused();
    await page.keyboard.press("Enter");
    // math typed, then F6 away from it: still selected, so the format bar offers its galleries
    await page.keyboard.type("a:=1");
    // F6 from the page: the toolbar (its first control is the sidebar button), the strip of icons, the format bar
    await page.keyboard.press("F6");
    await expect(page.getByRole("button", { name: "Sidebar", exact: true })).toBeFocused();
    await page.keyboard.press("F6");
    await expect(page.getByRole("toolbar", { name: "Panels" }).getByRole("button", { name: "Headings" })).toBeFocused();
    await page.keyboard.press("F6");
    const symbols = page.getByRole("button", { name: "Symbols" });
    await symbols.focus();
    await page.keyboard.press("Enter");
    await expect(symbols).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByRole("tab", { name: "Greek", exact: true })).toBeFocused();
    // Esc closes it and focus is back on the button
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "Symbols" })).toBeHidden();
    await expect(symbols).toBeFocused();
    // open again, arrow down into the letters and insert one
    await page.keyboard.press("Enter");
    await expect(page.getByRole("tab", { name: "Greek", exact: true })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(page.locator(".gallery-tile.symbol").first()).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog", { name: "Symbols" })).toBeHidden();
    await expect(page.locator(".math-input")).toBeFocused();
    await expect(page.locator(".math-input")).toHaveValue("a:=1β");
  });

  test("Tab stays inside a dialog and Esc gives focus back", async ({ page }) => {
    await page.getByRole("button", { name: /^View and zoom/ }).focus();
    const zoom = page.getByRole("button", { name: /^View and zoom/ });
    await page.keyboard.press("ControlOrMeta+,");
    const dialog = page.getByRole("dialog", { name: "Settings" });
    await expect(dialog).toBeVisible();
    for (let i = 0; i < 25; i++) {
      await page.keyboard.press("Tab");
      expect(await dialog.evaluate((d) => d.contains(document.activeElement))).toBe(true);
    }
    await page.keyboard.press("Escape");
    await expect(zoom).toBeFocused();
  });

  test("menus open from the keyboard, move with the arrows and close with Esc", async ({ page }) => {
    const zoom = page.getByRole("button", { name: /^View and zoom/ });
    await zoom.focus();
    await page.keyboard.press("Enter");
    // Canvas, then Pages
    const items = page.getByRole("menu").getByRole("menuitemradio");
    await expect(items.first()).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(items.nth(1)).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toBeHidden();
    await expect(zoom).toBeFocused();
  });

  test("regions are read as words, and selecting one says what it is", async ({ page }) => {
    await page.mouse.click(700, 250);
    for (const [i, line] of ["q:=12 kN/m", "L:=6 m", "M:=q*L^2/8="].entries()) {
      await page.keyboard.type(line);
      await page.keyboard.press(i < 2 ? "Enter" : "Escape");
    }
    const last = page.locator(".region.math").nth(2);
    await expect(last).toContainText(/=54\s*kN\W?m/);
    await expect(last.locator(".sr-only")).toHaveText(
      "M is defined as q times L squared over 8, equals 54 kilonewton metres",
    );
    await expect(last.locator(".m")).toHaveAttribute("aria-hidden", "true");
    // Tab on the page selects regions in reading order, and the live region describes it
    await page.keyboard.press("Escape");
    await page.keyboard.press("Tab");
    await expect(page.getByRole("status").filter({ hasText: "Math:" })).toHaveText(
      "Math: q is defined as 12 kilonewtons per metre",
    );
  });

  test("the result of math just edited is spoken once, when it is worked out", async ({ page }) => {
    await classicMath(page);
    await page.reload(); // the page was already open when the preference was set
    await expect(blankButton(page)).toBeFocused();
    await page.keyboard.press("Enter");
    // everything the polite and assertive live regions say, in order
    await page.evaluate(() => {
      const heard: string[] = [];
      (window as unknown as { heard: string[] }).heard = heard;
      for (const el of document.querySelectorAll('[role="status"], [role="alert"]')) {
        new MutationObserver(() => {
          const t = el.textContent?.trim();
          if (t) heard.push(`${el.getAttribute("role")}: ${t}`);
        }).observe(el, { childList: true, characterData: true, subtree: true });
      }
    });
    const heard = () => page.evaluate(() => (window as unknown as { heard: string[] }).heard);
    await page.mouse.click(700, 250);
    await page.keyboard.type("q:=12 kN/m");
    await page.keyboard.press("Enter");
    await expect.poll(heard).toEqual(["status: Math: q is defined as 12 kilonewtons per metre"]);
    // nothing while typing, even once the result shows; Esc leaves the line selected and
    // it is described once, with its result
    await page.keyboard.type("M:=q*2=");
    await expect(page.locator(".region.math").nth(1)).toContainText(/=24\s*kN/);
    // the units it can be shown in are offered; the first Esc closes that list
    await expect(page.getByRole("listbox", { name: "Show in" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("listbox", { name: "Show in" })).toBeHidden();
    expect(await heard()).toHaveLength(1);
    await page.keyboard.press("Escape");
    await expect(page.locator(".math-input")).toHaveCount(0);
    await expect
      .poll(heard)
      .toEqual([
        "status: Math: q is defined as 12 kilonewtons per metre",
        "status: Math: M is defined as q times 2, equals 24 kilonewtons per metre",
      ]);
    // an error is still said at once, and only the error
    await page.keyboard.press("Escape");
    await page.mouse.click(700, 400);
    await page.keyboard.type("x:=y+1");
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await heard()).slice(2)).toEqual([expect.stringMatching(/^alert: Error: .*\by\b/)]);
  });

  test("Tab after leaving a region goes on from that region", async ({ page }) => {
    await classicMath(page);
    await page.reload(); // the page was already open when the preference was set
    await expect(blankButton(page)).toBeFocused();
    await page.keyboard.press("Enter");
    await page.mouse.click(700, 250);
    for (const line of ["a:=1", "b:=2", "c:=3"]) {
      await page.keyboard.type(line);
      await page.keyboard.press("Enter");
    }
    const math = page.locator(".region.math");
    await expect(math).toHaveCount(3);
    // left with Enter: ⇧Tab goes to the one before the region just left, not the last
    await page.keyboard.press("Shift+Tab");
    await expect(math.nth(1)).toHaveClass(/\bselected\b/);
    // and Tab to the one after, not the first
    await math.nth(0).dblclick();
    await expect(page.locator(".math-input")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator(".math-input")).toHaveCount(0);
    await page.keyboard.press("Tab");
    await expect(math.nth(1)).toHaveClass(/\bselected\b/);
    await expect(page.getByRole("status")).toHaveText("Math: b is defined as 2");
  });

  test("a line reached before its result is in is read in words, not in code", async ({ page }) => {
    await classicMath(page);
    await page.reload();
    await expect(blankButton(page)).toBeFocused();
    await page.keyboard.press("Enter");
    await page.mouse.click(700, 250);
    let release = () => {};
    const held = new Promise<void>((r) => (release = r));
    await page.route(/\/api\/(eval|report)/, async (route) => {
      await held;
      await route.continue();
    });
    for (const line of ["a:=1", "b:=2"]) {
      await page.keyboard.type(line);
      await page.keyboard.press("Enter");
    }
    await page.keyboard.press("Escape");
    // past the line just typed, to the one before it
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Shift+Tab");
    await expect(page.locator(".region.math").first()).toHaveClass(/\bselected\b/);
    await page.waitForTimeout(200); // an announcement is made 30 ms after its cause
    await expect(page.getByRole("status")).toHaveText("");
    release();
    await expect(page.getByRole("status")).toHaveText("Math: a is defined as 1");
  });

  test("the selected plot resizes with ⌘ and the arrows, one undo step each", async ({ page }) => {
    await page.keyboard.press("ControlOrMeta+Alt+p");
    const plot = page.locator(".region.plot2d");
    await expect(plot).toHaveClass(/\bselected\b/);
    // its popover has the keyboard until Escape
    await expect(page.getByRole("group", { name: "Plot" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("group", { name: "Plot" })).toHaveCount(0);
    const width = async () => (await plot.boundingBox())!.width;
    const before = await width();
    await page.keyboard.press("Meta+ArrowRight");
    await expect(page.getByRole("status")).toHaveText("449 by 260");
    await page.keyboard.press("Meta+Shift+ArrowDown");
    await expect(page.getByRole("status")).toHaveText("449 by 305");
    expect(await width()).toBeGreaterThan(before);
    await page.keyboard.press("ControlOrMeta+z");
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(width).toBe(before);
  });

  test("a 3D plot resizes with ⌘ and the arrows too", async ({ page }) => {
    await page.getByRole("button", { name: "Insert" }).click();
    await page.getByRole("menuitem", { name: "3D Plot" }).click();
    const plot = page.locator(".region.plot3d");
    await expect(plot).toHaveClass(/\bselected\b/);
    await page.keyboard.press("Escape");
    await plot.click();
    await page.keyboard.press("Meta+ArrowRight");
    await expect(page.getByRole("status")).toHaveText("429 by 340");
    await expect.poll(async () => (await plot.boundingBox())!.width).toBeGreaterThan(429);
  });

  test("a 3D plot turns and zooms from the keyboard, and Esc gives the arrows back to the page", async ({ page }) => {
    await page.getByRole("button", { name: "Insert" }).click();
    await page.getByRole("menuitem", { name: "3D Plot" }).click();
    const plot = page.locator(".region.plot3d");
    const canvas = plot.getByRole("img", { name: /^3D plot of/ });
    const reset = plot.getByRole("button", { name: "Back to the standard view" });
    const status = page.getByRole("status");
    await expect(plot).toHaveClass(/\bselected\b/);
    await page.keyboard.press("Escape");
    // from the page (an empty spot below the plot), Tab selects the plot and Enter gives it the
    // keyboard; a click on the menu leaves focus on the Insert button where WebKit focuses
    // clicked buttons (Linux), so the page is clicked first
    const box = (await plot.boundingBox())!;
    await page.mouse.click(box.x + 20, box.y + box.height + 80);
    await expect(plot).not.toHaveClass(/\bselected\b/);
    await page.keyboard.press("Tab");
    await expect(plot).toHaveClass(/\bselected\b/);
    await page.keyboard.press("Enter");
    await expect(canvas).toBeFocused();
    // → turns it as a drag to the right does, ↓ tilts it; each says the new view
    await page.keyboard.press("ArrowRight");
    await expect(status).toHaveText("Turned to -35°, tilted 25°");
    await page.keyboard.press("ArrowDown");
    await expect(status).toHaveText("Turned to -35°, tilted 40°");
    await expect(reset).toBeVisible();
    await page.keyboard.press("+");
    await expect(status).toHaveText("Zoom 125%");
    // each key is one step to undo
    await page.keyboard.press("ControlOrMeta+z");
    await page.keyboard.press("ControlOrMeta+z");
    await page.keyboard.press("ControlOrMeta+z");
    await expect(reset).toHaveCount(0);
    await page.keyboard.press("ArrowLeft");
    await expect(status).toHaveText("Turned to -65°, tilted 25°");
    await page.keyboard.press("0");
    await expect(status).toHaveText("Standard view");
    await expect(reset).toHaveCount(0);
    // Esc: back to the page, where the arrows move the selected plot again
    await page.keyboard.press("Escape");
    await expect(canvas).not.toBeFocused();
    await expect(plot).toHaveClass(/\bselected\b/);
    const x = (await plot.boundingBox())!.x;
    await page.keyboard.press("ArrowRight");
    await expect.poll(async () => (await plot.boundingBox())!.x).toBeGreaterThan(x);
    await expect(reset).toHaveCount(0);
  });

  test("a table being edited is a grid with named cells", async ({ page }) => {
    await page.keyboard.press("ControlOrMeta+Alt+t");
    const grid = page.getByRole("grid");
    await expect(grid).toBeVisible();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowDown");
    const active = await page.locator(".sheet-wrap").getAttribute("aria-activedescendant");
    expect(active).toMatch(/-cell-1-1$/);
    await expect(page.locator(`[id="${active}"]`)).toHaveAccessibleName(/^B2/);
  });
});
