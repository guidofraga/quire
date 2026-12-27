// The page beside its panels, how an empty document starts, and the dark page.
import { cpSync, mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { audit } from "./axe";
import { idle } from "./idle";
import { expect, type Page, test } from "./test";

async function openBeam(page: Page) {
  const dir = join(mkdtempSync(join(tmpdir(), "quire-interface-")), "Beam.quire");
  mkdirSync(dir);
  cpSync(join("..", "crates", "quire-service", "templates", "beam.json"), join(dir, "document.json"));
  await page.goto(`/?open=${encodeURIComponent(dir)}`);
  await expect(page.locator(".region.math").first()).toBeVisible();
}

const zoom = (page: Page) => page.locator(".zoom-value");
const inspector = (page: Page) => page.getByRole("button", { name: "Inspector" });

test("a page seen whole stays whole when panels open beside it, and goes back after", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openBeam(page);
  await expect(zoom(page)).toHaveText("100%");
  await inspector(page).click();
  await page.getByRole("button", { name: "Sidebar", exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const sheet = document.querySelector(".sheet[data-page]")!.getBoundingClientRect();
        const room = document.querySelector(".viewport")!.getBoundingClientRect();
        return sheet.left >= room.left && sheet.right <= room.right;
      }),
    )
    .toBe(true);
  await expect(zoom(page)).not.toHaveText("100%");
  await inspector(page).click();
  await expect(zoom(page)).toHaveText("100%");
});

test("the Inspector with nothing selected says how the document stands, and leads there", async ({ page }) => {
  await openBeam(page);
  await inspector(page).click();
  const panel = page.locator(".inspector");
  await expect(panel.getByText("None")).toBeVisible();
  await panel.getByRole("button", { name: /Checks 1 of 8 failing/ }).click();
  await expect(page.getByRole("menu")).toContainText("total deflection");
  await page.keyboard.press("Escape");
  await panel.getByRole("spinbutton", { name: "Decimals" }).fill("4");
  await page.keyboard.press("Tab");
  await expect(page.locator(".region.math", { hasText: "123.1125" }).first()).toBeVisible();
});

test("an empty document says how to start, until something is typed", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Blank document/ }).click();
  const hint = page.locator(".blank-hint");
  await expect(hint).toContainText("Type a formula");
  await page.keyboard.type("q:=12 kN/m");
  await expect(hint).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.locator(".region.math")).toHaveCount(1);
  await expect(hint).toHaveCount(0);
});

test("an empty document's hint opens the templates", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Blank document/ }).click();
  await page.locator(".blank-hint").getByRole("button", { name: "Start from a template" }).click();
  await expect(page.getByRole("dialog", { name: /template/i })).toBeVisible();
});

test("the dark page is dark on screen only, and passes axe", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await page.addInitScript(() => localStorage.setItem("quire.prefs", JSON.stringify({ darkPage: true })));
  await openBeam(page);
  await idle(page);
  const paper = () =>
    page
      .locator(".sheet[data-page]")
      .first()
      .evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(await paper()).toBe("rgb(31, 31, 34)");
  // axe reads the colours before the filter that turns the header's own over
  await audit(page, "dark page", ".viewport", ".page-hf");
  // a browser's own Print
  await page.emulateMedia({ media: "print" });
  await expect.poll(paper).toBe("rgb(255, 255, 255)");
  // the light theme keeps paper white whatever the setting
  await page.emulateMedia({ colorScheme: "light" });
  await expect.poll(paper).toBe("rgb(255, 255, 255)");
});
