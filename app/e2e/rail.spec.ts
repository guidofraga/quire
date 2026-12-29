// The strip of icons at the left: each shows its panel, the one lit closes it, and people put them
// in the order they like.
import { expect, type Page, test } from "./test";
import { audit } from "./axe";
import { pane } from "./pane";

const strip = (page: Page) => page.getByRole("toolbar", { name: "Panels" });
const icon = (page: Page, name: string | RegExp) => strip(page).getByRole("button", { name });
const order = (page: Page) =>
  page.locator(".rail [data-panel]").evaluateAll((all) => all.map((e) => (e as HTMLElement).dataset.panel));
// the test browser says it is a Mac, also on the Linux CI
const mod = "Meta";

async function openBeam(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Simply supported beam/ }).click();
  await expect(page.locator(".region").first()).toBeVisible();
}

test("an icon opens its panel, another takes its place, and the one lit closes it", async ({ page }) => {
  await openBeam(page);
  const panel = page.locator(".sidebar");
  await expect(strip(page)).toBeVisible();
  await expect(panel).toBeHidden();
  await icon(page, "Headings").click();
  await expect(panel.getByRole("heading", { name: "Headings" })).toBeVisible();
  await expect(icon(page, "Headings")).toHaveAttribute("aria-expanded", "true");
  await icon(page, "Variables").click();
  await expect(panel.getByRole("heading", { name: "Variables" })).toBeVisible();
  await expect(icon(page, "Headings")).toHaveAttribute("aria-expanded", "false");
  await icon(page, "Variables").click();
  await expect(panel).toBeHidden();
  await expect(strip(page)).toBeVisible();
});

test("the sidebar's button and ⌘\\ open and close the panel, and leave the strip", async ({ page }) => {
  await openBeam(page);
  const panel = page.locator(".sidebar");
  const button = page.getByRole("button", { name: "Sidebar", exact: true });
  await icon(page, "Figures").click();
  await button.click();
  await expect(panel).toBeHidden();
  await expect(strip(page)).toBeVisible();
  await button.click();
  await expect(panel.getByRole("heading", { name: "Figures" })).toBeVisible();
  await page.locator(".viewport").click({ position: { x: 20, y: 300 } });
  await page.keyboard.press(`${mod}+\\`);
  await expect(panel).toBeHidden();
  await expect(strip(page)).toBeVisible();
  // closed is how it starts the next time
  await page.reload();
  await page.getByRole("button", { name: /Blank document/ }).click();
  await expect(strip(page)).toBeVisible();
  await expect(panel).toBeHidden();
});

test("a sidebar closed in a version without the strip starts closed, with the strip", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("quire.sidebar.open", "false"));
  await openBeam(page);
  await expect(strip(page)).toBeVisible();
  await expect(page.locator(".sidebar")).toBeHidden();
});

test("a panel's shortcut opens it, goes there, and pressed again closes it", async ({ page }) => {
  await page.addInitScript(() =>
    localStorage.setItem("quire.prefs", JSON.stringify({ keys: { show_variables: ["⌥⌘J"], show_headings: ["⌥⌘H"] } })),
  );
  await openBeam(page);
  const panel = page.locator(".sidebar");
  await page.locator(".viewport").click({ position: { x: 20, y: 300 } });
  await page.keyboard.press(`Alt+${mod}+j`);
  await expect(panel.getByRole("searchbox", { name: "Search variables" })).toBeFocused();
  await page.keyboard.press(`Alt+${mod}+j`);
  await expect(panel).toBeHidden();
  // the page has the keyboard again
  expect(await page.evaluate(() => !!document.activeElement?.closest(".canvas-pane"))).toBe(true);
  // another panel's shortcut puts it in the place of the one open
  await page.keyboard.press(`Alt+${mod}+j`);
  await expect(panel.getByRole("heading", { name: "Variables" })).toBeVisible();
  await page.keyboard.press(`Alt+${mod}+h`);
  await expect(panel.getByRole("heading", { name: "Headings" })).toBeVisible();
  // hidden by focus mode it is not closed: asked for, it comes back
  await page.evaluate(() => (window as any).__quire.runCommand("focus_mode"));
  await expect(panel).toBeHidden();
  await page.keyboard.press(`Alt+${mod}+h`);
  await expect(panel.getByRole("heading", { name: "Headings" })).toBeVisible();
});

test("the strip can be put away, and its panels still open and close", async ({ page }) => {
  await openBeam(page);
  await icon(page, "Headings").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Hide Icons" }).click();
  await expect(strip(page)).toBeHidden();
  await expect(page.getByText(/brings them back/).first()).toBeVisible();
  await page.getByRole("button", { name: "Sidebar", exact: true }).click();
  await expect(page.locator(".sidebar").getByRole("heading", { name: "Headings" })).toBeVisible();
  await expect(strip(page)).toBeHidden();
  await page.keyboard.press(`${mod}+k`);
  await page.keyboard.type("panel icons");
  await page.keyboard.press("Enter");
  await expect(strip(page)).toBeVisible();
  // and from Settings ▸ Appearance
  await page.keyboard.press(`${mod}+,`);
  const dialog = page.getByRole("dialog", { name: "Settings" });
  await pane(dialog, "Appearance");
  const option = dialog.getByRole("checkbox", { name: "Panel icons at the left of the window" });
  await expect(option).toBeChecked();
  await option.click();
  await expect(page.locator(".rail")).toHaveClass(/collapsed/);
  await option.click();
  await expect(page.locator(".rail")).not.toHaveClass(/collapsed/);
});

test("a failing check shows on its icon, and its panel can show only those", async ({ page }) => {
  await openBeam(page);
  await expect(icon(page, "Checks, 1 failing")).toBeVisible();
  await icon(page, /^Checks/).click();
  const rows = page.locator(".sidebar").getByRole("treeitem");
  await expect(rows).toHaveCount(8);
  await page.locator(".sidebar").getByRole("button", { name: "1 failing" }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows).toHaveAccessibleName(/^Fails: total deflection/);
});

test("dragging an icon puts it elsewhere and opens nothing; the order is kept", async ({ page }) => {
  await openBeam(page);
  const from = (await icon(page, "Variables").boundingBox())!;
  const to = (await icon(page, "Headings").boundingBox())!;
  await page.mouse.move(from.x + 16, from.y + 16);
  await page.mouse.down();
  await page.mouse.move(from.x + 16, to.y + 14, { steps: 8 });
  // Esc puts it back
  await page.keyboard.press("Escape");
  await page.mouse.up();
  expect(await order(page)).toEqual(["notebook", "headings", "figures", "checks", "variables"]);
  await page.mouse.move(from.x + 16, from.y + 16);
  await page.mouse.down();
  await page.mouse.move(from.x + 16, to.y + 14, { steps: 8 });
  await page.mouse.up();
  const now = ["notebook", "variables", "headings", "figures", "checks"];
  expect(await order(page)).toEqual(now);
  await expect(page.locator(".sidebar")).toBeHidden();
  await page.reload();
  await page.getByRole("button", { name: /Blank document/ }).click();
  expect(await order(page)).toEqual(now);
  // the next click is a click
  await icon(page, "Variables").click();
  await expect(page.locator(".sidebar")).toBeVisible();
});

test("the keyboard moves between the icons, and moves them", async ({ page }) => {
  await openBeam(page);
  await icon(page, "Headings").focus();
  await page.keyboard.press("Alt+ArrowDown");
  await expect(icon(page, "Headings")).toBeFocused();
  expect(await order(page)).toEqual(["notebook", "figures", "headings", "checks", "variables"]);
  await page.keyboard.press("ArrowUp");
  await expect(icon(page, "Figures")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator(".sidebar").getByRole("heading", { name: "Figures" })).toBeVisible();
});

test("its right-click menu puts icons away and brings them back", async ({ page }) => {
  await openBeam(page);
  await icon(page, "Figures").click();
  await icon(page, "Figures").click({ button: "right" });
  await page.getByRole("menuitemcheckbox", { name: "Figures" }).click();
  await expect(icon(page, "Figures")).toHaveCount(0);
  // its panel was the one open: the first one left takes its place
  await expect(page.locator(".sidebar").getByRole("button", { name: "New Notebook…" })).toBeVisible();
  await strip(page).click({ button: "right", position: { x: 20, y: 400 } });
  await page.getByRole("menuitem", { name: "Restore Defaults" }).click();
  await expect(icon(page, "Figures")).toBeVisible();
});

test("a long list is searched, whatever its accents", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Blank document/ }).click();
  const regions = ["Ação", "B", "C", "D", "E", "F", "G", "H", "I"].map((name, i) => ({
    id: `t${i}`,
    kind: "text",
    at: [0, i * 60],
    text: `# ${name}`,
  }));
  const b64 = Buffer.from(JSON.stringify({ quire: 1, regions })).toString("base64");
  await page.mouse.click(700, 250);
  await page.evaluate((html) => {
    const dt = new DataTransfer();
    dt.setData("text/html", html);
    document.activeElement!.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }),
    );
  }, `<div data-quire-clip="${b64}"><p>text</p></div>`);
  await icon(page, "Headings").click();
  const rows = page.locator(".sidebar").getByRole("treeitem");
  await expect(rows).toHaveCount(9);
  const search = page.locator(".sidebar").getByRole("searchbox", { name: "Search" });
  await search.fill("acao");
  await expect(rows).toHaveCount(1);
  await search.press("ArrowDown");
  await expect(rows.first()).toBeFocused();
  await search.fill("zz");
  await expect(page.locator(".sidebar")).toContainText("Nothing contains “zz”.");
  await search.press("Escape");
  await expect(rows).toHaveCount(9);
});

for (const colorScheme of ["light", "dark"] as const)
  test(`the strip and every panel pass axe, ${colorScheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await openBeam(page);
    for (const id of ["notebook", "headings", "figures", "checks", "variables"]) {
      await page.locator(`.rail [data-panel="${id}"]`).click();
      await audit(page, id, ".rail");
      await audit(page, id, ".sidebar");
    }
  });
