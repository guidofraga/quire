// End to end: the states of the table, find bar and 3D plot that a mouse or Enter can leave wrong.
import { expect, type Page, test } from "./test";

const regions = (page: Page) => page.locator(".region");

/** A blank document with the insertion point on the page. */
async function blank(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Blank document/ }).click();
  await page.mouse.click(700, 250);
}

test("right-clicking another cell while typing keeps the text in its own cell", async ({ page }) => {
  await blank(page);
  await page.keyboard.press("ControlOrMeta+Alt+t");
  await expect(page.getByRole("grid")).toBeVisible();
  // the table takes the keys once it has focus: a key typed before that is lost
  await expect(page.locator(".region.editing .sheet-wrap")).toBeFocused();
  await page.keyboard.type("hello");
  await expect(page.getByRole("textbox", { name: "Cell A1" })).toHaveValue("hello");
  // the cell being typed is A1; a right-click on B2 must not move the text there
  await page.locator('td[data-r="1"][data-c="1"]').click({ button: "right" });
  // the cell's menu opens: close it, or the Enter below would choose its first item
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await page.keyboard.press("Enter");
  await expect(page.locator('td[data-r="0"][data-c="0"]')).toContainText("hello");
  await expect(page.locator('td[data-r="1"][data-c="1"]')).not.toContainText("hello");
});

test("typing in a cell survives the table being measured and placed again", async ({ page }) => {
  // The page measures a region once it is drawn and lays the document out again with its height.
  // Held back here, as a slow machine does, until after the typing below.
  await page.addInitScript(() => {
    const w = window as unknown as {
      held: (() => void)[];
      holding: boolean;
      release: () => number;
    };
    w.held = [];
    w.holding = false;
    w.release = () => {
      w.holding = false;
      const n = w.held.length;
      for (const run of w.held.splice(0)) run();
      return n;
    };
    const Real = window.ResizeObserver;
    window.ResizeObserver = class extends Real {
      constructor(cb: ResizeObserverCallback) {
        super((entries, observer) => {
          if (w.holding) w.held.push(() => cb(entries, observer));
          else cb(entries, observer);
        });
      }
    };
  });
  await blank(page);
  await page.evaluate(() => ((window as unknown as { holding: boolean }).holding = true));
  await page.keyboard.press("ControlOrMeta+Alt+t");
  await expect(page.getByRole("grid")).toBeVisible();
  await expect(page.locator(".region.editing .sheet-wrap")).toBeFocused();
  await page.keyboard.type("hello");
  const cell = page.getByRole("textbox", { name: "Cell A1" });
  await expect(cell).toHaveValue("hello");
  // the measurement is waiting; let it through
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { held: unknown[] }).held.length))
    .toBeGreaterThan(0);
  await page.evaluate(() => (window as unknown as { release: () => number }).release());
  await expect(cell).toHaveValue("hello");
});

test("Enter on Close closes the find bar and leaves the math alone", async ({ page }) => {
  await blank(page);
  await page.keyboard.type("alpha:=2");
  await page.keyboard.press("Escape");
  await page.keyboard.press("ControlOrMeta+Alt+f");
  const bar = page.getByRole("search");
  await expect(bar).toBeVisible();
  // the bar opens with the replace row shown; a click there would close it again
  const toggle = page.getByRole("button", { name: "Show replace" });
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await page.getByRole("textbox", { name: "Find", exact: true }).fill("alpha");
  // the match is the current one, so a replace would change the math
  await expect(page.locator(".find-status")).toHaveText("1 of 1");
  await page.getByRole("textbox", { name: "Replace with" }).fill("zeta");
  await page.getByRole("button", { name: "Close", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(bar).toHaveCount(0);
  await expect(regions(page).first()).toContainText("alpha");
  await expect(regions(page).first()).not.toContainText("zeta");
});

test("the zoom buttons stay put when Reset and Keep appear", async ({ page }) => {
  await blank(page);
  await page.getByRole("button", { name: "Insert" }).click();
  await page.getByRole("menuitem", { name: /^Plot/ }).click();
  const plot = page.locator(".region .plot");
  await expect(plot.getByRole("img", { name: /^Plot of/ })).toBeVisible();
  const zoomIn = plot.getByRole("button", { name: "Zoom in" });
  const ticks = async () => (await plot.locator(".plot-ticks text").allTextContents()).join(" ");
  const box = (await zoomIn.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const start = await ticks();
  // the first click zooms and shows Reset and Keep beside the zoom buttons
  await page.mouse.click(x, y);
  await expect(plot.getByRole("button", { name: "Keep this view" })).toBeVisible();
  await expect.poll(ticks).not.toBe(start);
  // Reset and Keep must not push + − aside: same coordinates, same button
  const moved = (await zoomIn.boundingBox())!;
  expect(Math.abs(moved.x - box.x)).toBeLessThan(1);
  expect(Math.abs(moved.y - box.y)).toBeLessThan(1);
  // clicking the same spot again zooms again
  const once = await ticks();
  await page.mouse.click(x, y);
  await expect.poll(ticks).not.toBe(once);
  const twice = await ticks();
  await page.mouse.click(x, y);
  await expect.poll(ticks).not.toBe(twice);
});

test("a zoom with ⌥ + scroll during a drag is kept when the drag ends", async ({ page }) => {
  await blank(page);
  await page.getByRole("button", { name: "Insert" }).click();
  await page.getByRole("menuitem", { name: "3D Plot" }).click();
  const plot = page.locator(".region.plot3d");
  const canvas = plot.getByRole("img", { name: "3D plot of sin(x)*cos(y)" });
  await expect(canvas).toBeVisible();
  await expect(plot).toHaveClass(/\bselected\b/);
  const distance = () =>
    page.evaluate(
      () =>
        (
          window as unknown as {
            __quire: { state: { doc: { regions: { camera?: { distance: number } }[] } } };
          }
        ).__quire.state.doc.regions.find((r) => r.camera)?.camera?.distance,
    );
  const box = (await canvas.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 40, y, { steps: 5 });
  await page.keyboard.down("Alt");
  await page.mouse.wheel(0, -300);
  await page.keyboard.up("Alt");
  await page.mouse.move(x + 80, y, { steps: 5 });
  await page.mouse.up();
  await expect(plot.getByRole("button", { name: "Back to the standard view" })).toBeVisible();
  // the zoom in (distance 3 is the standard view) is saved with the turn
  await expect.poll(distance).toBeLessThan(3);
});
