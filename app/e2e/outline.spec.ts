// The sidebar outside a notebook is the document's outline: headings, figures and tables,
// checks (#160).
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "./test";
import { audit } from "./axe";

const outline = (page: Page) => page.getByRole("navigation", { name: "Document outline" });
const items = (page: Page) => outline(page).getByRole("treeitem");

/** The icon of a list in the strip at the left. */
const icon = (page: Page, name: RegExp) => page.getByRole("toolbar", { name: "Panels" }).getByRole("button", { name });

async function showSidebar(page: Page) {
  await page.getByRole("button", { name: "Sidebar", exact: true }).click();
  await expect(outline(page)).toBeVisible();
}

async function openBeam(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Simply supported beam/ }).click();
  await showSidebar(page);
}

test("lists the headings of a template, indented by level and numbered", async ({ page }) => {
  await openBeam(page);
  await expect(items(page)).toHaveCount(8);
  await expect(items(page).first()).toHaveAccessibleName("1 Design basis");
  await expect(items(page).first()).toHaveAttribute("aria-level", "1");
  const bending = items(page).filter({ hasText: "Bending" });
  await expect(bending).toHaveAccessibleName("5.1 Bending");
  await expect(bending).toHaveAttribute("aria-level", "2");
  const indent = (name: string) =>
    items(page)
      .filter({ hasText: name })
      .evaluate((el) => parseFloat(getComputedStyle(el).paddingLeft));
  expect(await indent("Bending")).toBeGreaterThan(await indent("Ultimate limit state"));
  // the title is not a heading of the outline
  await expect(items(page).filter({ hasText: "Simply supported steel beam" })).toHaveCount(0);
});

test("figures and tables, and checks with their notes, have their own lists", async ({ page }) => {
  await openBeam(page);
  await icon(page, /^Figures/).click();
  await expect(items(page)).toHaveCount(3);
  await expect(items(page).first()).toHaveAccessibleName(/Table 1 – Loads per metre/);
  await expect(items(page).nth(1)).toHaveAccessibleName(/Figure 1 – Design bending moment/);

  await icon(page, /^Checks/).click();
  await expect(items(page)).toHaveCount(8);
  const failing = items(page).filter({ hasText: "total deflection" });
  await expect(failing).toHaveAccessibleName(/^Fails: total deflection/);
  await expect(failing.locator(".ol-verdict")).toHaveClass(/fail/);
  // the formula is typeset (real subscripts), and read out in words, not as MathML
  await expect(failing.locator(".ol-math math msub").first()).toBeVisible();
  await expect(failing).toHaveAccessibleName(/less than or equal|at most|≤/i);
  await expect(items(page).filter({ hasText: "bending, 6.2.5(1)" })).toHaveAccessibleName(/^Passes: bending/);
  await expect(items(page).filter({ hasText: "bending, 6.2.5(1)" }).locator(".ol-verdict")).toHaveClass(/pass/);
});

test("clicking an entry goes to its region and selects it", async ({ page }) => {
  await openBeam(page);
  await items(page).filter({ hasText: "Shear" }).click();
  await expect(page.locator(".region.selected")).toHaveCount(1);
  await expect(page.locator(".region.selected")).toContainText("Shear");
  await expect(page.locator(".region.selected")).toBeInViewport();
});

test("arrow keys move through the entries and Enter goes there", async ({ page }) => {
  await openBeam(page);
  await items(page).first().focus();
  await page.keyboard.press("ArrowDown");
  await expect(items(page).nth(1)).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowUp");
  await expect(items(page).nth(1)).toBeFocused();
  await page.keyboard.press("End");
  await expect(items(page).last()).toBeFocused();
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(page.locator(".region.selected")).toContainText("Data");
  // so do the icons of the strip
  await icon(page, /^Headings/).focus();
  await page.keyboard.press("ArrowDown");
  await expect(icon(page, /^Figures/)).toBeFocused();
});

test("an empty document says what the outline will hold, and a heading appears as it is written", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Blank document/ }).click();
  await showSidebar(page);
  await expect(outline(page)).toContainText("No headings yet");
  await expect(items(page)).toHaveCount(0);
  // another Quire window's copy, pasted: a heading
  const clip = { quire: 1, regions: [{ id: "t1", kind: "text", at: [0, 0], text: "# Loads" }] };
  const b64 = Buffer.from(JSON.stringify(clip)).toString("base64");
  await page.mouse.click(700, 250);
  await page.evaluate((html) => {
    const dt = new DataTransfer();
    dt.setData("text/html", html);
    (document.activeElement ?? document.body).dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }),
    );
  }, `<div data-quire-clip="${b64}"><p>text</p></div>`);
  await expect(items(page)).toHaveCount(1);
  await expect(items(page).first()).toHaveAccessibleName("1 Loads");
});

test("the entry for the part in view is marked, and follows the scroll", async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), "quire-outline-e2e-"));
  try {
    const doc = join(dir, "long.quire");
    mkdirSync(doc);
    const heading = (id: string, y: number) => ({ id, kind: "text", at: [0, y], text: `# Part ${id}` });
    writeFileSync(
      join(doc, "document.json"),
      JSON.stringify({ format: "quire/1", regions: [heading("A", 0), heading("B", 1500), heading("C", 3000)] }),
    );
    await page.goto(`/?open=${encodeURIComponent(doc)}`);
    await showSidebar(page);
    await items(page).nth(2).click();
    await expect(items(page).nth(2)).toHaveAttribute("aria-current", "location");
    await expect(outline(page).locator('[aria-current="location"]')).toHaveCount(1);
    // scroll back up: the mark moves to the part now in view
    await page.mouse.move(700, 400);
    await page.mouse.wheel(0, -1000);
    await expect(items(page).nth(1)).toHaveAttribute("aria-current", "location");
    await page.mouse.wheel(0, -1000);
    await expect(items(page).nth(0)).toHaveAttribute("aria-current", "location");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the notebook's panel, with none open, offers to make or open one", async ({ page }) => {
  await openBeam(page);
  await icon(page, /^Notebook/).click();
  const panel = page.getByRole("navigation", { name: "Notebook" });
  await expect(panel.getByRole("button", { name: "New Notebook…" })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Open Notebook…" })).toBeVisible();
});

test("inside a notebook the sidebar is still the notebook's tree", async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), "quire-outline-nb-e2e-"));
  try {
    await page.goto(`/?notebook=${encodeURIComponent(dir)}`);
    await expect(page.getByRole("navigation", { name: "Notebook" })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Document outline" })).toHaveCount(0);
    await expect(page.locator(".ol")).toHaveCount(0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

for (const scheme of ["light", "dark"] as const) {
  test(`the outline passes axe, ${scheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
    await openBeam(page);
    await audit(page, "outline, headings");
    await icon(page, /^Checks/).click();
    await audit(page, "outline, checks");
  });
}
