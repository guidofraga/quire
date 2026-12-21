// End to end: the format bar's Font menu sets the selected words, or the paragraph at the caret, in
// another family, and Document font takes it off again.
import { expect, type Page, test } from "./test";

/** A blank document with a text region holding this Djot, pasted as another Quire window would. */
async function withText(page: Page, text: string) {
  await page.goto("/");
  await page.getByRole("button", { name: /Blank document/ }).click();
  await page.mouse.click(700, 250);
  const clip = { quire: 1, regions: [{ id: "t1", kind: "text", at: [0, 0], text }] };
  const b64 = Buffer.from(JSON.stringify(clip)).toString("base64");
  await page.evaluate((html) => {
    const dt = new DataTransfer();
    dt.setData("text/html", html);
    const e = new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true });
    (document.activeElement ?? document.body).dispatchEvent(e);
  }, `<div data-quire-clip="${b64}"><p>text</p></div>`);
  await expect(page.locator(".region.text")).toHaveCount(1);
}

/** The stored Djot of the only region. */
const stored = (page: Page) =>
  page.evaluate(() => {
    const q = (window as unknown as { __quire: { state: { doc: { regions: { text?: string }[] } } } }).__quire;
    return q.state.doc.regions[0].text;
  });

/** The computed family of the element holding this text in the editor (or the shown region). */
const familyOf = (page: Page, text: string) =>
  page.evaluate((t) => {
    const el = [...document.querySelectorAll(".region.text p, .region.text span")]
      .filter((e) => e.textContent?.trim() === t)
      .pop();
    if (!el) throw new Error(`no element with "${t}"`);
    return getComputedStyle(el).fontFamily;
  }, text);

const SANS = /^"?Quire Sans"?,/;
const SERIF = /^"?Quire Text"?,/;
const fontButton = (page: Page) => page.getByRole("button", { name: /^Font(: .*)?$/ });

test("the Font menu sets a word, then the paragraph, in Sans, and Document font clears it", async ({ page }) => {
  await withText(page, "The beam carries a load");
  const region = page.locator(".region.text");
  await region.getByText("beam").click();
  await region.getByText("beam").click();
  await expect(page.locator(".rich-editor")).toBeFocused();

  // a word selected: only it, as a span
  const beam = await page.evaluate(() => {
    const p = document.querySelector(".rich-editor p")!;
    const text = p.firstChild!;
    const r = document.createRange();
    r.setStart(text, 4);
    r.setEnd(text, 8);
    const b = r.getBoundingClientRect();
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  });
  await page.mouse.dblclick(beam.x, beam.y);
  expect(await page.evaluate(() => getSelection()!.toString().trim())).toBe("beam");
  await expect(fontButton(page)).toHaveAccessibleName("Font");
  await fontButton(page).click();
  const menu = page.getByRole("menu");
  const items = menu.getByRole("menuitemradio");
  await expect(items).toHaveText(["Document font", "Serif (Quire Text)", "Sans (Quire Sans)", "Custom…"]);
  await expect(menu.getByRole("menuitemradio", { name: "Document font" })).toHaveAttribute("aria-checked", "true");
  // each choice is shown in its own face
  expect(
    await menu
      .getByRole("menuitemradio", { name: "Sans (Quire Sans)" })
      .evaluate((e) => getComputedStyle(e).fontFamily),
  ).toMatch(SANS);
  await menu.getByRole("menuitemradio", { name: "Sans (Quire Sans)" }).click();
  await expect(menu).toBeHidden();
  await expect(fontButton(page)).toHaveAccessibleName("Font: Sans");
  await expect.poll(() => familyOf(page, "beam")).toMatch(SANS);
  const para = page.locator(".rich-editor p").first();
  expect(await para.evaluate((e) => getComputedStyle(e).fontFamily)).toMatch(SERIF);

  // caret only: the paragraph; from the keyboard this time
  await page.locator(".rich-editor").getByText("carries").click();
  await expect(fontButton(page)).toHaveAccessibleName("Font");
  await fontButton(page).focus();
  await page.keyboard.press("Enter");
  await expect(items.first()).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(items.nth(2)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(menu).toBeHidden();
  await expect.poll(() => para.evaluate((e) => getComputedStyle(e).fontFamily)).toMatch(SANS);

  // Escape closes the menu and changes nothing
  await fontButton(page).click();
  await expect(menu.getByRole("menuitemradio", { name: "Sans (Quire Sans)" })).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();

  await page.keyboard.press("Escape");
  await expect(page.locator(".rich-editor")).toHaveCount(0);
  expect(await stored(page)).toBe('{font="Quire Sans"}\nThe [beam]{font="Quire Sans"} carries a load');
  // the region as shown, out of the editor, is the same
  await expect.poll(() => familyOf(page, "The beam carries a load")).toMatch(SANS);

  // Document font, with a caret, puts the whole paragraph back: its font and the word's
  await region.getByText("carries").click();
  await region.getByText("carries").click();
  await expect(page.locator(".rich-editor")).toBeFocused();
  await fontButton(page).click();
  await menu.getByRole("menuitemradio", { name: "Document font" }).click();
  await expect.poll(() => para.evaluate((e) => getComputedStyle(e).fontFamily)).toMatch(SERIF);
  await expect(page.locator(".rich-editor p span")).toHaveCount(0);
  await expect(fontButton(page)).toHaveAccessibleName("Font");
  await page.keyboard.press("Escape");
  await expect(page.locator(".rich-editor")).toHaveCount(0);
  await expect.poll(() => stored(page)).toBe("The beam carries a load");
  // shown again once the text is rendered anew
  await expect.poll(() => familyOf(page, "The beam carries a load")).toMatch(SERIF);
});
