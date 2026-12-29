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

/** The panels on screen, from the top down. */
const stacked = (page: Page) =>
  page
    .locator(".sidebar [data-shows]:visible")
    .evaluateAll((all) =>
      all
        .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)
        .map((e) => (e as HTMLElement).dataset.shows),
    );

/** Hold an icon over the panels, `down` of the way from their top. */
async function hold(page: Page, name: string | RegExp, down: number) {
  const from = (await icon(page, name).boundingBox())!;
  // open to the end of its slide
  let panels = (await page.locator(".sidebar").boundingBox())!;
  await expect
    .poll(async () => {
      const was = panels.x;
      panels = (await page.locator(".sidebar").boundingBox())!;
      return panels.x === was && panels.x >= from.x + from.width;
    })
    .toBe(true);
  await page.mouse.move(from.x + 16, from.y + 16);
  await page.mouse.down();
  await page.mouse.move(panels.x + 100, panels.y + panels.height * down, { steps: 6 });
}

test("an icon dropped on the lower half opens its panel under the other", async ({ page }) => {
  await openBeam(page);
  await icon(page, "Variables").click();
  await expect.poll(() => stacked(page)).toEqual(["variables"]);
  await hold(page, /^Checks/, 0.8);
  await expect(page.locator(".sb-drop")).toBeVisible();
  await page.mouse.up();
  await expect(page.locator(".sb-drop")).toHaveCount(0);
  await expect.poll(() => stacked(page)).toEqual(["variables", "checks"]);
  for (const name of ["Variables", /^Checks/]) await expect(icon(page, name)).toHaveAttribute("aria-expanded", "true");
  // the icons keep their order
  expect(await order(page)).toEqual(["notebook", "headings", "figures", "checks", "variables"]);
  // a click puts another in the place of the one above
  await icon(page, "Headings").click();
  await expect.poll(() => stacked(page)).toEqual(["headings", "checks"]);
  // dropped on the upper half, the one below changes places with it
  await hold(page, /^Checks/, 0.2);
  await page.mouse.up();
  await expect.poll(() => stacked(page)).toEqual(["checks", "headings"]);
  // both come back with the sidebar, also the next time
  await page.keyboard.press(`${mod}+\\`);
  await expect(page.locator(".sidebar")).toBeHidden();
  await page.keyboard.press(`${mod}+\\`);
  await expect.poll(() => stacked(page)).toEqual(["checks", "headings"]);
  await page.reload();
  await page.getByRole("button", { name: /Blank document/ }).click();
  await expect.poll(() => stacked(page)).toEqual(["checks", "headings"]);
  // the icon of either closes it, and the other has the whole height
  await icon(page, "Checks").click();
  await expect.poll(() => stacked(page)).toEqual(["headings"]);
  await icon(page, "Headings").click();
  await expect(page.locator(".sidebar")).toBeHidden();
});

test("Esc, or a drop back on the strip, opens nothing", async ({ page }) => {
  await openBeam(page);
  await icon(page, "Variables").click();
  await hold(page, "Figures", 0.8);
  await page.keyboard.press("Escape");
  await expect(page.locator(".sb-drop")).toHaveCount(0);
  await page.mouse.up();
  expect(await stacked(page)).toEqual(["variables"]);
  // one alone has nothing to be under
  await hold(page, "Variables", 0.8);
  await expect(page.locator(".sb-drop")).toHaveCount(0);
  await page.mouse.up();
  expect(await stacked(page)).toEqual(["variables"]);
});

test("two panels share the height as the line between them is moved, and it is kept", async ({ page }) => {
  await openBeam(page);
  await icon(page, "Variables").click();
  await icon(page, /^Checks/).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Open Below" }).click();
  await expect.poll(() => stacked(page)).toEqual(["variables", "checks"]);
  const line = page.getByRole("separator", { name: "Resize the two panels" });
  const panels = (await page.locator(".sidebar").boundingBox())!;
  const at = async () => ((await line.boundingBox())!.y - panels.y) / panels.height;
  expect(await at()).toBeCloseTo(0.5, 1);
  const b = (await line.boundingBox())!;
  await page.mouse.move(b.x + 80, b.y);
  await page.mouse.down();
  await page.mouse.move(b.x + 80, panels.y + panels.height * 0.3, { steps: 5 });
  await page.mouse.up();
  expect(await at()).toBeCloseTo(0.3, 1);
  // neither can be squeezed to nothing
  await line.focus();
  for (let i = 0; i < 20; i++) await page.keyboard.press("ArrowUp");
  expect(await at()).toBeCloseTo(0.15, 1);
  await page.keyboard.press("ArrowDown");
  await expect(line).toHaveAttribute("aria-valuenow", "20");
  await page.reload();
  await page.getByRole("button", { name: /Blank document/ }).click();
  await expect(line).toHaveAttribute("aria-valuenow", "20");
  await line.dblclick();
  await expect(line).toHaveAttribute("aria-valuenow", "50");
  // the icon of the one below offers to change them round
  await icon(page, "Checks").focus();
  await page.keyboard.press("Shift+F10");
  await page.getByRole("menuitem", { name: "Open Above" }).click();
  await expect.poll(() => stacked(page)).toEqual(["checks", "variables"]);
});

test("a panel's command goes to its own list, and closes only that one", async ({ page }) => {
  await openBeam(page);
  await icon(page, "Headings").click();
  await icon(page, /^Checks/).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Open Below" }).click();
  await expect.poll(() => stacked(page)).toEqual(["headings", "checks"]);
  const run = async (command: string) => {
    await page.keyboard.press(`${mod}+K`);
    await page.getByRole("combobox").fill(command);
    await page.keyboard.press("Enter");
  };
  await run("Headings Panel");
  await expect.poll(() => stacked(page)).toEqual(["checks"]);
  await run("Figures Panel");
  await expect.poll(() => stacked(page)).toEqual(["figures"]);
});

test("a list under the notebook's notes, and the notes under a list", async ({ page }) => {
  await openBeam(page);
  await icon(page, "Notebook").click();
  await hold(page, "Headings", 0.9);
  await page.mouse.up();
  await expect.poll(() => stacked(page)).toEqual(["notebook", "headings"]);
  await expect(page.locator(".sidebar").getByRole("button", { name: "New Notebook…" })).toBeVisible();
  await icon(page, "Headings").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Open Above" }).click();
  await expect.poll(() => stacked(page)).toEqual(["headings", "notebook"]);
  // after a drag, Enter on the icon still works
  await hold(page, "Headings", 0.9);
  await page.mouse.up();
  await expect.poll(() => stacked(page)).toEqual(["notebook", "headings"]);
  await icon(page, "Headings").focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => stacked(page)).toEqual(["notebook"]);
  await icon(page, "Headings").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Open Below" }).click();
  // put away, its panel goes and the other stays
  await icon(page, "Headings").click({ button: "right" });
  await page.getByRole("menuitemcheckbox", { name: "Headings" }).click();
  await expect.poll(() => stacked(page)).toEqual(["notebook"]);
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
    await page.locator('.rail [data-panel="checks"]').click({ button: "right" });
    await page.getByRole("menuitem", { name: "Open Below" }).click();
    await audit(page, "two panels", ".sidebar");
  });
