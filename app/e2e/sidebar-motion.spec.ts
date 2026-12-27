// The two sidebars move alike: the notebook (left) and the Inspector (right) slide with the
// same duration and easing, and with Reduce motion on both switch at once.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Locator, type Page, test } from "./test";

let dir: string;

test.beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "quire-motion-e2e-"));
});

test.afterEach(() => rmSync(dir, { recursive: true, force: true }));

async function open(page: Page) {
  await page.goto(`/?notebook=${encodeURIComponent(dir)}`);
  await expect(page.getByRole("navigation", { name: "Notebook" })).toBeVisible();
  await page.getByRole("button", { name: "Inspector" }).click();
  await expect(page.getByRole("complementary", { name: "Inspector" })).toBeVisible();
}

/** The transition of the property that moves a sidebar, as the browser computes it. */
const slide = (el: Locator, side: "left" | "right") =>
  el.evaluate((node, prop) => {
    const s = getComputedStyle(node);
    const props = s.transitionProperty.split(",").map((x) => x.trim());
    const i = props.indexOf(prop);
    const at = (list: string) => list.split(/,(?![^(]*\))/).map((x) => x.trim())[i];
    return i < 0 ? null : { duration: at(s.transitionDuration), easing: at(s.transitionTimingFunction) };
  }, `margin-${side}`);

test("the Inspector slides like the notebook sidebar", async ({ page }) => {
  await open(page);
  const left = await slide(page.locator(".sidebar"), "left");
  const right = await slide(page.locator(".inspector"), "right");
  expect(left).not.toBeNull();
  expect(left?.duration).toBe("0.2s");
  expect(right).toEqual(left);
});

test("with Reduce motion on, neither sidebar animates", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page);
  for (const sel of [".sidebar", ".inspector"])
    expect(await page.locator(sel).evaluate((n) => getComputedStyle(n).transitionProperty), sel).toBe("none");
});

test("the Inspector slides, then can't be reached, and gives the page its room back", async ({ page }) => {
  await open(page);
  const insp = page.locator(".inspector");
  const pane = page.locator(".canvas-pane");
  const width = (l: Locator) => l.evaluate((n) => n.getBoundingClientRect().width);
  // opened, once the slide is over
  // (where it is, not its margin: that reads 0 for a moment before the slide starts too)
  await expect.poll(() => insp.evaluate((n) => innerWidth - n.getBoundingClientRect().right)).toBe(0);
  const openWidth = await width(pane);

  await page.keyboard.press("Alt+Meta+i");
  // part way: still taking room, not yet gone
  await expect.poll(async () => (await width(pane)) > openWidth).toBe(true);
  await expect(insp).toHaveClass(/collapsed/);
  await expect(insp).toHaveAttribute("inert", "");
  await expect(insp).toHaveAttribute("aria-hidden", "true");
  await expect(insp).toBeHidden();
  // once shut, nothing inside is kept up to date
  await expect(insp.locator(".insp-body")).toHaveCount(0);
  // the page fills the room after the slide
  await expect.poll(async () => (await width(pane)) - openWidth).toBeGreaterThan(285);

  await page.keyboard.press("Alt+Meta+i");
  await expect(insp).toBeVisible();
  // content is there from the first frame
  await expect(insp.locator(".insp-body")).toHaveCount(1);
  await expect(insp).not.toHaveAttribute("inert");
  await expect.poll(async () => Math.abs((await width(pane)) - openWidth)).toBeLessThan(2);
  // the panel kept its width the whole way: nothing squashed
  expect(await width(insp)).toBe(288);
});

test("the two sidebars are the same height and surface, and neither moves the toolbar", async ({ page }) => {
  await open(page);
  const box = (sel: string) =>
    page.locator(sel).evaluate((n) => {
      const r = n.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, left: r.left, colour: getComputedStyle(n).backgroundColor };
    });
  const edges = async () => {
    const [left, right] = [await box(".sidebar"), await box(".inspector")];
    return { top: right.top - left.top, bottom: right.bottom - left.bottom, same: left.colour === right.colour };
  };
  expect(await edges()).toEqual({ top: 0, bottom: 0, same: true });
  const controls = () =>
    page.locator(".toolbar button, .toolbar h1").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().left));
  const before = await controls();
  const toggles = {
    sidebar: page.getByRole("button", { name: "Sidebar", exact: true }),
    inspector: page.getByRole("button", { name: "Inspector", exact: true }),
  };
  for (const [name, button] of Object.entries(toggles)) {
    await expect(button).toHaveAttribute("aria-pressed", "true");
    await button.click();
    await expect(button).toHaveAttribute("aria-pressed", "false");
    await expect(page.locator(`.${name}`)).toBeHidden();
    expect(await controls(), name).toEqual(before);
  }
});
