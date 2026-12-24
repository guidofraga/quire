// Regions set apart: a highlight behind them and a box round them, from the right-click menu, the
// Inspector and Format; kept on save, and taking no room on the page.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "./test";
import { idle } from "./idle";

let dir = "";
test.beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "quire-highlight-e2e-"));
});
test.afterEach(() => rmSync(dir, { recursive: true, force: true }));

async function openDoc(page: Page, extra: Record<string, unknown> = {}) {
  const doc = join(dir, "Marks.quire");
  mkdirSync(doc, { recursive: true });
  const regions = [
    { id: "a", kind: "math", at: [36, 36], expr: "A := 20 mm", ...extra },
    { id: "b", kind: "math", at: [36, 72], expr: "B := 2*A", show: "value" },
    { id: "t", kind: "text", at: [36, 108], text: "The width governs." },
  ];
  writeFileSync(join(doc, "document.json"), JSON.stringify({ format: "quire/1", regions }));
  await page.goto(`/?open=${encodeURIComponent(doc)}`);
  await expect(region(page, "b")).toContainText("0.04");
  return doc;
}

const region = (page: Page, id: string) => page.locator(`[data-region="${id}"]`);
const before = (page: Page, id: string) =>
  region(page, id).evaluate((el) => {
    const s = getComputedStyle(el, "::before");
    return { content: s.content, fill: s.backgroundColor, line: s.borderTopWidth };
  });
const saved = (doc: string) =>
  JSON.parse(readFileSync(join(doc, "document.json"), "utf8")).regions as Record<string, unknown>[];

test("the right-click menu highlights and boxes a formula, without moving anything", async ({ page }) => {
  const doc = await openDoc(page);
  const boxes = () => Promise.all(["a", "b", "t"].map((id) => region(page, id).boundingBox()));
  const first = await boxes();

  await region(page, "b").click({ button: "right" });
  await page.getByRole("group", { name: "Highlight" }).getByRole("menuitemradio", { name: "Yellow" }).click();
  await expect.poll(() => before(page, "b")).toMatchObject({ fill: "rgb(255, 243, 191)", line: "0px" });

  await region(page, "b").click({ button: "right" });
  await expect(page.getByRole("menuitemradio", { name: "Yellow" })).toHaveAttribute("aria-checked", "true");
  await page.getByRole("menuitemcheckbox", { name: "Border" }).click();
  await expect.poll(() => before(page, "b")).toMatchObject({ line: "1px" });

  await idle(page);
  expect(await boxes()).toEqual(first);

  await page.keyboard.press("Meta+s");
  await expect.poll(() => saved(doc)[1]).toMatchObject({ background: "#fff3bf", border: true });
  // one step each to undo
  await page.keyboard.press("Meta+z");
  await expect.poll(() => before(page, "b")).toMatchObject({ line: "0px", fill: "rgb(255, 243, 191)" });
  await page.keyboard.press("Meta+z");
  await expect(region(page, "b")).not.toHaveClass(/marked/);
});

test("the Inspector marks every region selected, by the keyboard too", async ({ page }) => {
  await openDoc(page, { background: "#d8f5dc" });
  await region(page, "a").click();
  await region(page, "t").click({ modifiers: ["Shift"] });
  await page.evaluate(() => (window as any).__quire.runCommand("region_properties"));
  const colours = page.getByRole("radiogroup", { name: "Highlight" });
  // they differ: none is picked
  await expect(colours.getByRole("radio", { checked: true })).toHaveCount(0);
  await colours.getByRole("radio", { name: "No highlight" }).focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(colours.getByRole("radio", { name: "Blue" })).toBeChecked();
  await page.getByRole("checkbox", { name: "Border" }).check();
  for (const id of ["a", "t"])
    expect(await before(page, id)).toMatchObject({ fill: "rgb(219, 234, 254)", line: "1px" });
  await expect(region(page, "b")).not.toHaveClass(/marked/);
});

test("a dark highlight from another program is drawn light enough to read on, and saved as it came", async ({
  page,
}) => {
  const doc = await openDoc(page, { background: "#000080", border: true });
  expect(await before(page, "a")).toMatchObject({ fill: "rgb(230, 230, 242)", line: "1px" });
  await region(page, "b").click();
  await page.evaluate(() => (window as any).__quire.runCommand("region_border"));
  await page.keyboard.press("Meta+s");
  await expect.poll(() => saved(doc)[1].border).toBe(true);
  expect(saved(doc)[0].background).toBe("#000080");
});
