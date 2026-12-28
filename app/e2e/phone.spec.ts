// A document opened on a phone (#76): read, not edited. The page fits the screen, a swipe
// scrolls it, and a tap on a definition changes its value so the results below recompute.
import { deflateRawSync } from "node:zlib";
import { expect, type Page, test } from "./test";

/** Nothing on the page is wider than the screen (the page itself is drawn inside the canvas). */
async function noSidewaysScroll(page: Page) {
  const { scroll, width } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    width: window.innerWidth,
  }));
  expect(scroll).toBeLessThanOrEqual(width);
}

async function openTemplate(page: Page, name: string) {
  await page.goto("/");
  const welcome = page.getByRole("dialog", { name: "Welcome to Quire" });
  await expect(welcome).toBeVisible();
  await noSidewaysScroll(page);
  await welcome.getByRole("button", { name: new RegExp(name) }).tap();
  await expect(welcome).toBeHidden();
  await expect(page.locator(".region.math").first()).toBeVisible();
}

test("the Welcome screen and the templates list fit a phone, with no shortcuts shown", async ({ page }) => {
  await page.goto("/");
  const welcome = page.getByRole("dialog", { name: "Welcome to Quire" });
  await expect(welcome).toBeVisible();
  await noSidewaysScroll(page);
  await expect(welcome.locator(".welcome-key").first()).toBeHidden();
  const box = await welcome.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  await welcome.getByRole("button", { name: /All templates/ }).tap();
  await expect(page.getByRole("dialog", { name: "New from template" })).toBeVisible();
  await noSidewaysScroll(page);
});

test("a document fits the screen's width, with a reading toolbar", async ({ page }) => {
  await openTemplate(page, "Simply supported beam");
  const sheet = await page.locator(".sheet").first().boundingBox();
  const width = page.viewportSize()!.width;
  expect(sheet!.x).toBeGreaterThanOrEqual(0);
  expect(sheet!.x + sheet!.width).toBeLessThanOrEqual(width);
  await noSidewaysScroll(page);
  // the menu, the title, the checks and Share; no insert tools, zoom or Inspector
  await expect(page.getByRole("button", { name: "Menu" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Sidebar", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Share", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "✗ 1 of 8 failing", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Math" })).toBeHidden();
  await expect(page.getByRole("button", { name: "Inspector" })).toBeHidden();
});

test("a tap on a definition changes its value, and every result below follows", async ({ page }) => {
  await openTemplate(page, "Simply supported beam");
  await page.locator(".region.math", { hasText: /^L is defined as 7 metres/ }).tap();
  const sheet = page.getByRole("dialog", { name: "Change L" });
  await expect(sheet).toBeVisible();
  const field = sheet.getByRole("textbox", { name: "Value" });
  await expect(field).toHaveValue("7 m");
  await field.fill("5 m");
  await sheet.getByRole("button", { name: "Update" }).tap();
  await expect(sheet).toBeHidden();
  // a shorter span: the deflection check that failed now passes
  await expect(page.getByRole("button", { name: "✓ 8 checks", exact: true })).toBeVisible();
  // a tap on a line that isn't a plain definition opens nothing, and nothing is selected
  await page
    .locator(".region.math", { hasText: /^M Ed is defined as/ })
    .first()
    .tap();
  await expect(page.getByRole("dialog", { name: /^Change/ })).toHaveCount(0);
  await expect(page.locator(".region.selected")).toHaveCount(0);
});

test("a swipe scrolls the page instead of selecting", async ({ page }) => {
  await openTemplate(page, "Simply supported beam");
  const scene = page.locator(".scene");
  const before = (await scene.boundingBox())!.y;
  await page.mouse.move(200, 600);
  await page.mouse.down();
  for (let y = 580; y >= 260; y -= 40) await page.mouse.move(200, y);
  await page.mouse.up();
  const after = (await scene.boundingBox())!.y;
  expect(before - after).toBeGreaterThan(250);
  await expect(page.locator(".region.selected")).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: /^Change/ })).toHaveCount(0);
});

test("a choice in a table's cell opens from a tap on its field", async ({ page }) => {
  const regions = [
    { id: "t", kind: "table", at: [36, 36], rows: [["Bolt", '$`d := choice([10 mm; 12 mm], "10 mm")`']] },
    { id: "r", kind: "math", at: [36, 90], expr: "r := d/2", show: "value", display: { unit: "mm" } },
  ];
  const link = deflateRawSync(JSON.stringify({ format: "quire/1", regions })).toString("base64url");
  await page.goto(`/#doc=${link}`);
  await page.locator('[data-region="t"] .choice-field').tap();
  await page.getByRole("option", { name: /12 mm/ }).tap();
  await expect(page.locator('[data-region="t"] .choice-value')).toContainText("12");
  await expect(page.locator('[data-region="r"]')).toContainText("6mm");
  await noSidewaysScroll(page);
});

test("a choice opens from a tap and its pick recomputes the page", async ({ page }) => {
  await openTemplate(page, "Projectile motion");
  const intro = page.locator(".region.text", { hasText: /^A ball is kicked/ });
  await expect(intro).toContainText("13.16");
  await page.locator(".region.choice").first().tap();
  await page.getByRole("option", { name: "60 deg" }).tap();
  await expect(intro).toContainText("23.89");
});

test("nothing on a phone leads to a page it can't write on", async ({ page }) => {
  await page.goto("/");
  const welcome = page.getByRole("dialog", { name: "Welcome to Quire" });
  await expect(welcome.getByText(/On a phone, Quire reads/)).toBeVisible();
  await expect(welcome.getByRole("button", { name: /Blank document/ })).toHaveCount(0);
  await welcome.getByRole("button", { name: /Simply supported beam/ }).tap();
  await expect(page.getByRole("button", { name: "+ New page" })).toHaveCount(0);
  await page.getByRole("button", { name: "Menu" }).tap();
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem", { name: /Share Link/ })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: /^New/ })).toHaveCount(1); // New from template…
  await expect(menu.getByRole("menuitem", { name: /Command palette/ })).toHaveCount(0);
});

test("the checks list reads as the page does, and a check opens zoomed in to read", async ({ page }) => {
  await openTemplate(page, "Simply supported beam");
  const scene = page.locator(".scene");
  const zoom = () => scene.evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).a);
  const fit = await zoom();
  expect(fit).toBeLessThan(0.6);
  await page.getByRole("button", { name: "✗ 1 of 8 failing", exact: true }).tap();
  const failing = page.getByRole("menuitem", { name: /total deflection/ });
  // typeset, not as typed (`δ.tot<=δ.lim.tot`)
  await expect(failing.locator(".cm-math math")).toBeVisible();
  await failing.tap();
  await expect.poll(zoom).toBeGreaterThan(0.9);
  const check = page.locator(".region.math", { hasText: /total deflection/ }).first();
  const box = (await check.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
});

test("a double tap zooms in to full size and back out to the page's width", async ({ page }) => {
  await openTemplate(page, "Simply supported beam");
  const scene = page.locator(".scene");
  const zoom = () => scene.evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).a);
  const fit = await zoom();
  const heading = page.locator(".region.text", { hasText: "Design basis" }).first();
  const b = (await heading.boundingBox())!;
  await page.touchscreen.tap(b.x + 10, b.y + b.height / 2);
  await page.touchscreen.tap(b.x + 10, b.y + b.height / 2);
  await expect.poll(zoom).toBeCloseTo(1, 2);
  await expect(page.locator(".region.selected, .region.editing")).toHaveCount(0);
  await page.touchscreen.tap(150, 400);
  await page.touchscreen.tap(150, 400);
  await expect.poll(zoom).toBeCloseTo(fit, 2);
});

test("Share hands the link to the phone's own share sheet", async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { shared: unknown[] }).shared = [];
    Object.defineProperty(navigator, "share", {
      value: (data: unknown) => {
        (window as unknown as { shared: unknown[] }).shared.push(data);
        return Promise.resolve();
      },
    });
  });
  await openTemplate(page, "Simply supported beam");
  await page.getByRole("button", { name: "Share", exact: true }).tap();
  const dialog = page.getByRole("dialog", { name: "Share link" });
  await dialog.getByRole("button", { name: "Share…" }).tap();
  const shared = await page.evaluate(() => (window as unknown as { shared: { title: string; url: string }[] }).shared);
  expect(shared).toHaveLength(1);
  expect(shared[0].title).toBe("Simply supported beam");
  expect(shared[0].url).toContain("#doc=");
});

test("a slider moves under a finger, and a field opens the sheet and holds its limits", async ({ page }) => {
  const regions = [
    {
      id: "l",
      kind: "math",
      at: [36, 36],
      expr: "L := 6 m",
      control: { type: "slider", min: 2, max: 10, step: 1, unit: "m" },
    },
    { id: "q", kind: "math", at: [36, 90], expr: "q := 5 kN", control: { type: "field", max: 8, unit: "kN" } },
    { id: "s", kind: "math", at: [36, 144], expr: "L*q", show: "value" },
  ];
  const link = deflateRawSync(JSON.stringify({ format: "quire/1", regions })).toString("base64url");
  await page.goto(`/#doc=${link}`);
  const slider = page.getByRole("slider", { name: "L" });
  await expect(slider).toBeVisible();
  const box = (await slider.boundingBox())!;
  await page.touchscreen.tap(box.x + box.width - 3, box.y + box.height / 2);
  await expect(slider).toHaveValue("8");
  await page.locator('[data-region="q"] .control-field').tap();
  const sheet = page.getByRole("dialog", { name: "Change q" });
  await sheet.getByRole("textbox", { name: "Value" }).fill("9 kN");
  await sheet.getByRole("button", { name: "Update" }).tap();
  await expect(sheet).toContainText("The most is 8 kN");
  await sheet.getByRole("textbox", { name: "Value" }).fill("7");
  await sheet.getByRole("button", { name: "Update" }).tap();
  await expect(sheet).toBeHidden();
  await expect(page.locator('[data-region="q"]')).toContainText("7 kN");
});
