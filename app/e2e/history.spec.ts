// End to end: File ▸ Version History… lists what each save kept, says what changed since, and puts
// an older version back in one undo step. Each test saves in a folder of its own.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { audit } from "./axe";
import { idle } from "./idle";
import { expect, type Page, test } from "./test";

let dir: string;
test.beforeEach(() => (dir = mkdtempSync(join(tmpdir(), "quire-history-e2e-"))));
test.afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const math = (page: Page) => page.locator(".region.math");
const dialog = (page: Page) => page.getByRole("dialog", { name: "Version History" });
const versions = (page: Page) => dialog(page).getByRole("list", { name: "Versions" }).getByRole("button");
const changes = (page: Page) => dialog(page).getByRole("region", { name: "Changes since this version" });

/** Opens a `.quire` folder with these math lines in it, that has never been saved here. */
async function openDoc(page: Page, exprs: string[]): Promise<string> {
  const path = join(dir, "beam.quire");
  mkdirSync(path);
  const regions = exprs.map((expr, i) => ({
    id: `r${i}aaaa`,
    kind: "math",
    at: [40, 40 + i * 40],
    ...(expr.endsWith("=") ? { expr: expr.slice(0, -1), show: "value" } : { expr }),
  }));
  writeFileSync(join(path, "document.json"), JSON.stringify({ format: "quire/1", meta: {}, regions }));
  await page.goto(`/?open=${encodeURIComponent(path)}`);
  await expect(math(page)).toHaveCount(exprs.length);
  return path;
}

async function save(page: Page, path: string, has: string) {
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => readFileSync(join(path, "document.json"), "utf8")).toContain(has);
  await expect(page.locator(".toast")).toContainText("Saved");
}

async function command(page: Page, name: string) {
  // the app takes the test browser for a Mac: ⌘K is Meta, wherever the test runs
  await page.keyboard.press("Meta+k");
  await page.keyboard.type(name);
  await page.keyboard.press("Enter");
}

/** Puts `by` at the end of the first line. */
async function append(page: Page, by: string) {
  await math(page).first().dblclick();
  await page.keyboard.press("End");
  await page.keyboard.type(by);
  await page.keyboard.press("Escape");
  await idle(page);
}

test("versions, what changed since, a name, restoring and undoing it", async ({ page }) => {
  const path = await openDoc(page, ["L:=6", "M:=L^2=", "k:=1"]);
  await command(page, "Version History");
  await expect(dialog(page)).toContainText("No versions yet");
  await page.keyboard.press("Escape");
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.locator(".toast")).toContainText("Saved");
  await append(page, "0");
  await save(page, path, "60");
  // the results of the older version, and now
  await command(page, "Version History");
  await expect(versions(page)).toHaveCount(2);
  await expect(changes(page)).toContainText("Nothing has changed since this version");
  await versions(page).last().click();
  await expect(changes(page).getByRole("listitem")).toHaveCount(2);
  await expect(changes(page).getByRole("listitem").nth(1)).toContainText(/Result.*36.*3600/s);
  await audit(page, "version history", [".history"]);

  await dialog(page).getByRole("button", { name: "Name This Version…" }).click();
  await page.keyboard.type("Issued");
  await page.keyboard.press("Enter");
  await expect(versions(page).last()).toContainText("Issued");
  await expect(versions(page).last()).toHaveAttribute("aria-current", "true");

  await dialog(page).getByRole("button", { name: "Restore" }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(math(page).nth(1)).toContainText("36");
  await expect(math(page).nth(1)).not.toContainText("3600");
  await idle(page);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(math(page).nth(1)).toContainText("3600");
  // the file itself was not touched, and carries only an id
  expect(readFileSync(join(path, "document.json"), "utf8")).toContain("60");
  expect(existsSync(join(path, "history"))).toBe(false);
});

test("unsaved work is kept before an older version is put back; a copy opens untitled", async ({ page }) => {
  await openDoc(page, ["L:=6", "L="]);
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.locator(".toast")).toContainText("Saved");
  await append(page, "5");
  await expect(math(page).nth(1)).toContainText("65");
  await command(page, "Version History");
  await expect(versions(page)).toHaveCount(1);
  await expect(changes(page)).toContainText("Changed");
  await dialog(page).getByRole("button", { name: "Restore" }).click();
  await expect(math(page).nth(1)).not.toContainText("65");
  await command(page, "Version History");
  await expect(versions(page)).toHaveCount(2);
  await expect(versions(page).first()).toContainText("Before an older version was restored");
  page.on("dialog", (d) => void d.accept());
  await dialog(page).getByRole("button", { name: "Open a Copy" }).click();
  await expect(math(page).nth(1)).toContainText("65");
  await expect(page).toHaveTitle(/Untitled/);
});

test("a line in the list leads to its place on the page", async ({ page }) => {
  await openDoc(page, ["L:=6", "M:=L^2="]);
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.locator(".toast")).toContainText("Saved");
  await append(page, "1");
  await command(page, "Version History");
  await changes(page)
    .getByRole("button", { name: /Result/ })
    .click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(math(page).nth(1)).toHaveClass(/\bselected\b/);
});
