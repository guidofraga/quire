// The product page's pictures (site/): real documents in the app, closer up than the README's,
// each in light and dark. Run `npm run screenshots -- site.spec.ts`, then `site/build-images.sh`.
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const out = join(root, "site/shots");
const work = mkdtempSync(join(tmpdir(), "quire-site-"));
mkdirSync(out, { recursive: true });

function bundle(name: string, documentJson: string): string {
  const dir = join(work, `${name}.quire`);
  mkdirSync(dir, { recursive: true });
  cpSync(documentJson, join(dir, "document.json"));
  return dir;
}

const docs = {
  beam: bundle("Simply supported beam", join(root, "crates/quire-service/templates/beam.json")),
  combinations: bundle("Load combinations", join(root, "crates/quire-service/templates/combinations.json")),
  projectile: bundle("Projectile motion", join(root, "docs/examples/projectile.quire/document.json")),
  calculus: bundle("Calculus", join(root, "docs/examples/calculus.quire/document.json")),
};

// a window shaped like the page's pictures (4:3), at the app's own zoom, so the maths reads
test.use({ viewport: { width: 1040, height: 780 } });

async function settled(page: Page) {
  await expect(page.locator(".region").first()).toBeVisible();
  await expect(page.locator(".toolbar .errors")).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
  await page.mouse.move(0, 779);
  await page.waitForTimeout(1600); // past the "Page 1 of 3" hint, which fades after 1.2 s
}

async function both(page: Page, name: string) {
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(out, `${name}${scheme === "dark" ? "-dark" : ""}.png`) });
  }
}

async function open(page: Page, path: string, scroll = 0) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/?open=${encodeURIComponent(path)}`);
  await settled(page);
  if (scroll) {
    await page.mouse.move(520, 450);
    await page.mouse.wheel(0, scroll);
  }
  await settled(page);
}

test("units", async ({ page }) => {
  await open(page, docs.projectile, 40);
  await both(page, "units");
});

test("symbolic", async ({ page }) => {
  await open(page, docs.calculus, 40);
  await both(page, "symbolic");
});

test("tables", async ({ page }) => {
  await open(page, docs.combinations, 780);
  await both(page, "tables");
});

test("notebooks", async ({ page }) => {
  const book = join(work, "Physics 101");
  cpSync(docs.projectile, join(book, "Mechanics", "Projectile motion.quire"), { recursive: true });
  cpSync(docs.calculus, join(book, "Maths review", "Calculus.quire"), { recursive: true });
  cpSync(docs.beam, join(book, "Statics", "Beams.quire"), { recursive: true });
  mkdirSync(join(book, "Lab reports"), { recursive: true });
  writeFileSync(
    join(book, ".quire-notebook.json"),
    JSON.stringify({
      order: { "": ["Mechanics", "Statics", "Maths review", "Lab reports"] },
      style: { Mechanics: { color: "#3e63dd" }, Statics: { color: "#f76b15" }, "Maths review": { color: "#30a46c" } },
    }),
  );
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/?notebook=${encodeURIComponent(book)}`);
  await expect(page.getByRole("navigation", { name: "Notebook" })).toBeVisible();
  for (const section of ["Mechanics", "Statics", "Maths review"]) {
    const row = page.getByRole("treeitem", { name: `${section}, section` });
    if ((await row.getAttribute("aria-expanded")) === "false") await row.click();
  }
  await page.getByRole("treeitem", { name: "Projectile motion" }).click();
  await settled(page);
  await both(page, "notebooks");
});
