// Insert ▸ Summary of Inputs: the values a document is given, with their notes, kept current.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "./test";

let dir = "";
test.beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "quire-inputs-e2e-"));
});
test.afterEach(() => rmSync(dir, { recursive: true, force: true }));

async function openDoc(page: Page, regions: Record<string, unknown>[], extra: Record<string, unknown> = {}) {
  const doc = join(dir, "Inputs.quire");
  mkdirSync(doc, { recursive: true });
  writeFileSync(join(doc, "document.json"), JSON.stringify({ format: "quire/1", ...extra, regions }));
  await page.goto(`/?open=${encodeURIComponent(doc)}`);
}

const rows = (page: Page) => page.locator(".inputs-summary .contents-row");
/** A row as it reads, spaces aside. */
const read = async (page: Page) => (await rows(page).allTextContents()).map((s) => s.replace(/\s+/g, ""));

const REGIONS = [
  { id: "a", kind: "math", at: [36, 36], expr: "L := 6 m", note: "_Clear_ span" },
  { id: "b", kind: "math", at: [36, 72], expr: "M := 2 kN*L", show: "value" },
  { id: "c", kind: "choice", at: [36, 108], name: "grade", options: ['"S235"', '"S355"'], value: "S355" },
];

test("the list has every value given, and follows an edit", async ({ page }) => {
  await openDoc(page, REGIONS);
  await expect(page.locator('[data-region="b"]')).toContainText("12");
  await page.getByRole("button", { name: "Insert", exact: true }).click();
  await page.getByRole("menuitem", { name: "Contents and Lists" }).click();
  await page.getByRole("menuitem", { name: "Summary of Inputs" }).click();
  await expect(rows(page)).toHaveCount(2);
  await expect.poll(() => read(page)).toEqual(["L≔6mClearspan", "grade≔S355"]);
  await expect(page.locator(".inputs-summary .contents-title")).toHaveText("Summary of Inputs");

  await page.evaluate(() => (window as any).__quire.state.selection.length);
  await page.locator('[data-region="a"]').dblclick();
  await page.keyboard.press("End");
  await page.keyboard.press("Meta+a");
  await page.keyboard.type("L := 8 m");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await read(page))[0]).toBe("L≔8mClearspan");

  // a click on a row goes to its line
  await rows(page).nth(1).click();
  await expect(page.locator('[data-region="c"]')).toHaveClass(/selected/);
});

test("what is given or checked in a collapsed area is listed too, and a click opens the area", async ({ page }) => {
  await openDoc(page, [
    {
      id: "ar",
      kind: "area",
      at: [0, 36],
      height: 120,
      title: "Data",
      collapsed: true,
      regions: [
        { id: "a", kind: "math", at: [36, 30], expr: "L := 6 m" },
        { id: "f", kind: "math", at: [36, 70], expr: "L < 5 m", show: "value" },
      ],
    },
    { id: "m", kind: "math", at: [36, 180], expr: "B := 2*L", show: "value" },
    { id: "s", kind: "toc", of: "inputs", at: [36, 220] },
    { id: "c", kind: "toc", of: "checks", at: [36, 320] },
  ]);
  await expect.poll(() => read(page)).toEqual(["L≔6m"]);
  await expect(page.locator(".checks-summary .checks-total")).toHaveClass(/failing/);
  await expect(page.locator('[data-region="a"]')).toBeHidden();
  await rows(page).first().click();
  await expect(page.locator('[data-region="a"]')).toBeVisible();
});

test("an empty list says what to write, in the document's language", async ({ page }) => {
  await openDoc(page, [{ id: "s", kind: "toc", of: "inputs", at: [36, 36] }], { meta: { lang: "pt-BR" } });
  await expect(page.locator(".inputs-summary")).toContainText("Resumo dos dados de entrada");
  await expect(page.locator(".inputs-summary")).toContainText("defina um valor, como L := 6 m");
});

test("a value given in a table's cell is listed by the name its row has", async ({ page }) => {
  await openDoc(page, [
    { id: "s", kind: "toc", of: "inputs", at: [36, 36] },
    {
      id: "t",
      kind: "table",
      at: [36, 160],
      rows: [
        ["Clear span", "$`L := 6 m`"],
        ["Moment", "$`M := 2 kN*L =`"],
      ],
    },
  ]);
  await expect.poll(() => read(page)).toEqual(["L≔6mClearspan"]);
  await rows(page).first().click();
  await expect(page.locator('[data-region="t"]')).toHaveClass(/selected/);
});

test("a row is reached and opened from the keyboard, and a link in its note is only words", async ({ page }) => {
  await openDoc(page, [
    { id: "a", kind: "math", at: [36, 36], expr: "L := 6 m", note: "see [the drawing](https://example.com)" },
    { id: "s", kind: "toc", of: "inputs", at: [36, 108] },
  ]);
  const row = page.locator(".inputs-summary").getByRole("link");
  await expect(row).toContainText("see the drawing");
  await expect(row.locator("a")).toHaveCount(0);
  await row.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator('[data-region="a"]')).toHaveClass(/selected/);
});
