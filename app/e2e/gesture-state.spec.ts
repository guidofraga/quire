// Gestures end in one place: a drag that is cancelled (the system takes the pointer, Esc, the
// window loses focus) undoes what it set up and never commits.
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";

const cancelPointer = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event("pointercancel")));
const blur = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event("blur")));

// ---------------------------------------------------------------------------
// The notebook sidebar
// ---------------------------------------------------------------------------

test.describe("sidebar drag", () => {
  let dir: string;
  test.beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "quire-gesture-nb-"));
  });
  test.afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const row = (page: Page, name: string) => page.getByRole("treeitem", { name, exact: true });

  // the two sections are folders made before the notebook opens: the drag is what is tested here
  async function book(page: Page) {
    mkdirSync(join(dir, "Mechanics"));
    mkdirSync(join(dir, "Optics"));
    await page.goto(`/?notebook=${encodeURIComponent(dir)}`);
    await expect(page.getByRole("navigation", { name: "Notebook" })).toBeVisible();
    await expect(row(page, "Mechanics, section")).toBeVisible();
    await expect(row(page, "Optics, section")).toBeVisible();
  }

  /** Press on `from` and drag it over `to`, without letting go. */
  async function hold(page: Page, from: Locator, to: Locator) {
    const a = (await from.boundingBox())!;
    await page.mouse.move(a.x + 40, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(a.x + 40, a.y + a.height / 2 + 8, { steps: 2 });
    const b = (await to.boundingBox())!;
    await page.mouse.move(b.x + 40, b.y + b.height * 0.5, { steps: 6 });
    await expect(page.locator("body.nb-dragging")).toHaveCount(1);
  }

  test("a drag the system cancels moves nothing", async ({ page }) => {
    await book(page);
    await hold(page, row(page, "Optics, section"), row(page, "Mechanics, section"));
    await cancelPointer(page);
    await expect(page.locator("body.nb-dragging")).toHaveCount(0);
    await page.mouse.up();
    // the sections are where they were, and neither is inside the other
    await expect(row(page, "Mechanics, section")).toHaveAttribute("aria-level", "1");
    await expect(row(page, "Optics, section")).toHaveAttribute("aria-level", "1");
    expect(existsSync(join(dir, "Mechanics", "Optics"))).toBe(false);
    expect(existsSync(join(dir, "Optics"))).toBe(true);
  });

  test("Esc ends the whole drag: moving on does not start it again", async ({ page }) => {
    await book(page);
    await hold(page, row(page, "Optics, section"), row(page, "Mechanics, section"));
    await page.keyboard.press("Escape");
    await expect(page.locator("body.nb-dragging")).toHaveCount(0);
    const b = (await row(page, "Mechanics, section").boundingBox())!;
    await page.mouse.move(b.x + 60, b.y + 4, { steps: 4 });
    await page.mouse.move(b.x + 80, b.y + b.height / 2, { steps: 4 });
    await expect(page.locator("body.nb-dragging")).toHaveCount(0);
    await page.mouse.up();
    expect(existsSync(join(dir, "Mechanics", "Optics"))).toBe(false);
  });

  test("losing the window ends a drag without moving anything", async ({ page }) => {
    await book(page);
    await hold(page, row(page, "Optics, section"), row(page, "Mechanics, section"));
    await blur(page);
    await expect(page.locator("body.nb-dragging")).toHaveCount(0);
    await page.mouse.up();
    expect(existsSync(join(dir, "Mechanics", "Optics"))).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// The canvas
// ---------------------------------------------------------------------------

type Q = { __quire: { state: { view: { x: number; y: number }; selection: string[] } } };
const view = (page: Page) => page.evaluate(() => (window as unknown as Q).__quire.state.view.x);

async function openCanvas(page: Page) {
  const dir = mkdtempSync(join(tmpdir(), "quire-gesture-canvas-"));
  const doc = join(dir, "g.quire");
  mkdirSync(doc);
  await page.setViewportSize({ width: 1200, height: 900 });
  writeFileSync(
    join(doc, "document.json"),
    JSON.stringify({
      format: "quire/1",
      page: { view: "canvas" },
      regions: [{ id: "a", kind: "math", at: [40, 40], expr: "x := 1" }],
    }),
  );
  await page.goto(`/?open=${encodeURIComponent(doc)}`);
  await expect(page.locator('[data-region="a"]')).toBeVisible();
  return dir;
}

test.describe("canvas gestures", () => {
  let dir = "";
  test.afterEach(() => dir && rmSync(dir, { recursive: true, force: true }));

  test("a marquee the system cancels goes away and selects nothing", async ({ page }) => {
    dir = await openCanvas(page);
    await page.mouse.move(600, 500);
    await page.mouse.down();
    await page.mouse.move(100, 20, { steps: 5 });
    await expect(page.locator(".marquee")).toHaveCount(1);
    await cancelPointer(page);
    await expect(page.locator(".marquee")).toHaveCount(0);
    await page.mouse.move(120, 30, { steps: 3 });
    await expect(page.locator(".marquee")).toHaveCount(0);
    await page.mouse.up();
    expect(await page.evaluate(() => (window as unknown as Q).__quire.state.selection)).toEqual([]);
  });

  test("a region being dragged when the window loses focus stays where it was, and stops following", async ({
    page,
  }) => {
    dir = await openCanvas(page);
    const region = page.locator('[data-region="a"]');
    const start = (await region.boundingBox())!;
    await page.mouse.move(start.x + 8, start.y + start.height / 2);
    await page.mouse.down();
    await page.mouse.move(start.x + 108, start.y + start.height / 2 + 60, { steps: 5 });
    await expect.poll(async () => (await region.boundingBox())!.x).toBeGreaterThan(start.x + 60);
    await blur(page);
    const left = (await region.boundingBox())!;
    await page.mouse.move(start.x + 300, start.y + 200, { steps: 4 });
    expect((await region.boundingBox())!.x).toBeCloseTo(left.x, 0);
    await page.mouse.up();
  });

  test("Space held while the window loses focus does not leave every drag panning", async ({ page }) => {
    dir = await openCanvas(page);
    await page.mouse.move(600, 500);
    await page.keyboard.down("Space");
    await blur(page);
    const before = await view(page);
    await page.mouse.move(600, 500);
    await page.mouse.down();
    await page.mouse.move(700, 500, { steps: 4 });
    await page.mouse.up();
    expect(await view(page)).toBe(before);
  });

  test("a pan the system cancels stops following the pointer", async ({ page }) => {
    dir = await openCanvas(page);
    await page.mouse.move(600, 500);
    await page.keyboard.down("Space");
    await page.mouse.down();
    await page.mouse.move(650, 500, { steps: 3 });
    await cancelPointer(page);
    const at = await view(page);
    await page.mouse.move(750, 500, { steps: 3 });
    expect(await view(page)).toBe(at);
    await page.mouse.up();
    await page.keyboard.up("Space");
  });

  test("closing the find bar gives the keyboard back to where it was", async ({ page }) => {
    dir = await openCanvas(page);
    await page.locator('[data-region="a"]').click();
    await page.keyboard.press("ControlOrMeta+f");
    const field = page.getByRole("textbox", { name: "Find", exact: true });
    await expect(field).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(field).toHaveCount(0);
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false);
  });
});
