// UI polish (#156): the unit's hover cue, pages wider than the window, the console staying quiet.
import { expect, test } from "./test";
import { showView } from "./view";

test("a result's unit says it can be clicked", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Blank document/ }).click();
  await page.mouse.click(700, 250);
  await page.keyboard.type("F := 5 kN");
  await page.keyboard.press("Enter");
  await page.keyboard.type("F + 1 kN =");
  await page.keyboard.press("Escape");
  const unit = page.locator(".region.math:not(.editing) .res .u").last();
  await unit.hover();
  await expect(unit).toHaveAttribute("title", "Click to show in another unit");
  await expect(unit).toHaveCSS("cursor", "pointer");
});

test("pages wider than the window get a scrollbar that drags the clipped edge into view", async ({ page }) => {
  await page.setViewportSize({ width: 1700, height: 700 });
  await page.goto("/");
  await page.getByRole("button", { name: /Simply supported beam/ }).click();
  await showView(page, "Pages");
  const sheet = page.locator(".sheet").first();
  const view = page.locator(".viewport");
  const bar = page.locator(".hscroll-thumb"); /* decorative: the arrow keys scroll */
  // wide enough: no bar
  await expect(sheet).toBeVisible();
  await expect(bar).toHaveCount(0);
  // narrow, with the Inspector taking room: the sheet is made to fit (interface.spec.ts); back at
  // full size it no longer does, so the bar shows
  await page.setViewportSize({ width: 900, height: 700 });
  await page.keyboard.press("Meta+Alt+i");
  await expect(page.locator(".zoom-value")).not.toHaveText("100%");
  await page.keyboard.press("Meta+0");
  await expect(page.locator(".zoom-value")).toHaveText("100%");
  await expect(bar).toHaveCount(1);
  const edge = async () => {
    const s = (await sheet.boundingBox())!;
    const v = (await view.boundingBox())!;
    return s.x + s.width - (v.x + v.width);
  };
  expect(await edge()).toBeGreaterThan(0);
  await view.hover();
  await expect(bar).toHaveCSS("opacity", "1");
  const b = (await bar.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2 + 600, b.y + b.height / 2, { steps: 5 });
  await page.mouse.up();
  expect(await edge()).toBeLessThanOrEqual(1);
  // a horizontal wheel (trackpad) and Shift + the vertical wheel both pan back
  const wheel = (init: WheelEventInit) =>
    view.evaluate(
      (el, i) => el.dispatchEvent(new WheelEvent("wheel", { ...i, bubbles: true, cancelable: true })),
      init,
    );
  await wheel({ deltaX: -150 });
  await expect.poll(edge).toBeGreaterThan(100);
  const before = await edge();
  await wheel({ deltaY: -50, shiftKey: true });
  await expect.poll(edge).toBeGreaterThan(before + 40);
});
