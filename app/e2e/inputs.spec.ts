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

test("an empty list says what to write, in the document's language", async ({ page }) => {
  await openDoc(page, [{ id: "s", kind: "toc", of: "inputs", at: [36, 36] }], { meta: { lang: "pt-BR" } });
  await expect(page.locator(".inputs-summary")).toContainText("Resumo dos dados de entrada");
  await expect(page.locator(".inputs-summary")).toContainText("defina um valor, como L := 6 m");
});
