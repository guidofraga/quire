// End to end: File ▸ Review and Sign-Off… signs a document, says when it changes afterwards, and
// issues revisions that can be compared with later.
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { audit } from "./axe";
import { idle } from "./idle";
import { expect, type Page, test } from "./test";

let dir: string;
test.beforeEach(() => (dir = mkdtempSync(join(tmpdir(), "quire-review-e2e-"))));
test.afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const dialog = (page: Page) => page.getByRole("dialog", { name: "Review and Sign-Off" });
const block = (page: Page) => page.locator(".region .revisions");
const pill = (page: Page) => page.getByRole("button", { name: "Changed since checked" });

async function command(page: Page, name: string) {
  // the app takes the test browser for a Mac: ⌘K is Meta, wherever the test runs
  await page.keyboard.press("Meta+k");
  await page.keyboard.type(name);
  await page.keyboard.press("Enter");
}

/** Puts `by` at the end of the first math line. */
async function append(page: Page, by: string) {
  await page.locator(".region.math").first().dblclick();
  await page.keyboard.press("End");
  await page.keyboard.type(by);
  await page.keyboard.press("Escape");
  await idle(page);
}

test("signing, a change afterwards, and a revision to compare with", async ({ page }) => {
  const path = join(dir, "beam.quire");
  mkdirSync(path);
  const regions = [
    { id: "raaaaa", kind: "math", at: [40, 240], expr: "L:=6" },
    { id: "rbbbbb", kind: "math", at: [40, 280], expr: "M:=L^2", show: "value" },
    { id: "rccccc", kind: "toc", at: [40, 40], of: "revisions" },
  ];
  const file = join(path, "document.json");
  writeFileSync(file, JSON.stringify({ format: "quire/1", meta: { lang: "pt-BR" }, regions }));
  await page.goto(`/?open=${encodeURIComponent(path)}`);
  await expect(block(page)).toContainText("Nenhuma revisão ainda.");

  await command(page, "Review and Sign");
  await expect(dialog(page)).toBeVisible();
  // a name comes first
  await dialog(page).getByRole("button", { name: "Sign: Checked" }).click();
  await expect(dialog(page).getByLabel("Your name")).toBeFocused();
  await page.keyboard.type("Ana");
  await dialog(page).getByRole("button", { name: "Sign: Checked" }).click();
  await expect(dialog(page).getByRole("list", { name: "Signatures" })).toContainText("Ana");
  await dialog(page).getByLabel("Description").fill("Emissão inicial");
  await dialog(page).getByRole("button", { name: "Issue Revision" }).click();
  await expect(dialog(page).getByLabel("Rev.")).toHaveValue("B");
  await expect(dialog(page).getByRole("button", { name: "What Changed Since: A" })).toBeVisible();
  await audit(page, "review", [".review"]);
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  await expect(block(page)).toContainText("Emissão inicial");
  await expect(block(page)).toContainText("Ana");
  await page.waitForTimeout(500);
  await idle(page);
  await expect(pill(page)).toHaveCount(0);

  // a change shows, and taking it back clears it
  await append(page, "0");
  await expect(pill(page)).toBeVisible();
  await expect(block(page)).toContainText("Alterado desde a assinatura");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(pill(page)).toHaveCount(0);
  await expect(block(page)).not.toContainText("Alterado desde");
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(pill(page)).toBeVisible();

  // saved and opened again, it still says so
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => readFileSync(file, "utf8")).toContain("60");
  await page.reload();
  await pill(page).click();
  await dialog(page).getByRole("button", { name: "What Changed Since: A" }).click();
  const history = page.getByRole("dialog", { name: "Version History" });
  await expect(history.locator("[aria-current]")).toContainText("Rev. A");
  await expect(history.getByRole("region", { name: "Changes since this version" })).toContainText(/36.*3600/s);
  await page.keyboard.press("Escape");

  await pill(page).click();
  await dialog(page).getByRole("button", { name: "Sign Again: Checked" }).click();
  await expect(pill(page)).toHaveCount(0);
});

test("an image swapped in the file after signing shows as a change", async ({ page }) => {
  const path = join(dir, "drawing.quire");
  mkdirSync(join(path, "assets"), { recursive: true });
  const svg = (colour: string) =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40"><rect width="80" height="40" fill="${colour}"/></svg>`;
  const src = `assets/${createHash("sha256").update(svg("teal")).digest("hex").slice(0, 16)}.svg`;
  writeFileSync(join(path, src), svg("teal"));
  const regions = [
    { id: "raaaaa", kind: "math", at: [40, 40], expr: "L:=6" },
    { id: "rbbbbb", kind: "image", at: [40, 80], size: [80, 40], src },
  ];
  writeFileSync(join(path, "document.json"), JSON.stringify({ format: "quire/1", regions }));
  const url = `/?open=${encodeURIComponent(path)}`;
  await page.goto(url);
  await command(page, "Review and Sign");
  await dialog(page).getByLabel("Your name").fill("Ana");
  await dialog(page).getByRole("button", { name: "Sign: Checked" }).click();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Meta+s");
  const saved = () => readFileSync(join(path, "document.json"), "utf8");
  await expect.poll(saved).toContain('"checked"');
  await page.waitForTimeout(500);
  await idle(page);
  await expect(pill(page)).toHaveCount(0);

  writeFileSync(join(path, src), svg("crimson"));
  await page.goto("about:blank");
  await page.goto(url);
  await expect(pill(page)).toBeVisible();
});

test("a save right after signing keeps the signature, however slow its mark is", async ({ page }) => {
  const path = join(dir, "quick.quire");
  mkdirSync(path);
  const file = join(path, "document.json");
  writeFileSync(
    file,
    JSON.stringify({ format: "quire/1", regions: [{ id: "raaaaa", kind: "math", at: [40, 40], expr: "L:=6" }] }),
  );
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  await page.route("**/api/content_mark", async (route) => {
    await held;
    await route.continue();
  });
  let saves = 0;
  page.on("request", (r) => void (/\/api\/save/.test(r.url()) && saves++));
  await page.goto(`/?open=${encodeURIComponent(path)}`);
  await command(page, "Review and Sign");
  await dialog(page).getByLabel("Your name").fill("Ana");
  const asked = page.waitForRequest("**/api/content_mark");
  await dialog(page).getByRole("button", { name: "Sign: Checked" }).click();
  await asked;
  await page.keyboard.press("Escape");
  await page.keyboard.press("Meta+s");
  await page.waitForTimeout(300);
  expect(saves).toBe(0);
  release();
  await expect.poll(() => readFileSync(file, "utf8")).toContain('"checked"');
});
