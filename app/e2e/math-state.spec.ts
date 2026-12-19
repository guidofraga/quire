// End to end: what the math editors keep between keys ends when it should. A composition cut
// short by the focus leaving doesn't leave the editor deaf, a list closed with Escape stays
// closed, and the caret's place for the next formula is that formula's only.
import { expect, type Page, test } from "@playwright/test";
import { classicMath } from "./prefs";
import { idle } from "./idle";

async function blank(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Blank document/ }).click();
  await page.mouse.click(600, 260);
}

const sink = (page: Page) => page.locator("textarea.mip-sink");
const input = (page: Page) => page.locator(".math-input");
const names = (page: Page) => page.getByRole("listbox", { name: "Names" });
const regions = (page: Page) => page.locator(".region");

/** What the document stores for each math region, in order. */
const stored = (page: Page) =>
  page.evaluate(() => {
    const q = (window as unknown as { __quire: { state: { doc: { regions: { kind: string; expr?: string }[] } } } })
      .__quire;
    return q.state.doc.regions.filter((r) => r.kind === "math").map((r) => r.expr ?? "");
  });

async function typeKeys(page: Page, text: string) {
  for (const ch of text) await page.keyboard.type(ch);
}

test("a composition cut short by the focus leaving: typing goes on when it comes back", async ({ page }) => {
  await blank(page);
  await typeKeys(page, "x:=");
  await sink(page).evaluate((el: HTMLTextAreaElement) => {
    el.dispatchEvent(new CompositionEvent("compositionstart", { data: "" }));
    el.value = "´";
    el.dispatchEvent(new InputEvent("input", { data: "´", inputType: "insertCompositionText", isComposing: true }));
    // to the format bar, which leaves the edit open (no compositionend comes)
    const to = document.createElement("button");
    document.querySelector(".formatbar")!.appendChild(to);
    to.focus();
    to.remove();
    el.focus();
  });
  await expect(sink(page)).not.toHaveClass(/composing/);
  await expect(page.locator(".mip-caret")).not.toHaveCSS("visibility", "hidden");
  await typeKeys(page, "2");
  await expect.poll(() => stored(page)).toEqual(["x := 2"]);
  await page.keyboard.press("Escape");
});

test("the classic editor leaves Enter and Escape to an input method while it composes", async ({ page }) => {
  await classicMath(page);
  await blank(page);
  await page.keyboard.type("x:=1");
  await input(page).evaluate((el) => {
    for (const key of ["Enter", "Escape"])
      el.dispatchEvent(new KeyboardEvent("keydown", { key, isComposing: true, bubbles: true, cancelable: true }));
  });
  await expect(input(page)).toBeFocused();
  await expect(input(page)).toHaveValue("x:=1");
  await expect(regions(page)).toHaveCount(1);
  await page.keyboard.press("Escape");
});

for (const editor of ["in place", "classic"] as const)
  test(`a names list closed with Escape stays closed (${editor})`, async ({ page }) => {
    if (editor === "classic") await classicMath(page);
    await blank(page);
    await typeKeys(page, "width:=3");
    await page.keyboard.press("Enter");
    await typeKeys(page, "wi");
    await expect(names(page)).toBeVisible();
    // the list follows the typing at once, and the engine is asked again a moment later
    await typeKeys(page, "d");
    await page.keyboard.press("Escape");
    await expect(names(page)).toHaveCount(0);
    // the engine's answer to the last key has come back, and the list is still closed
    await idle(page);
    await expect(names(page)).toHaveCount(0);
    await page.keyboard.press("Escape");
  });

test("leaving the last formula with → doesn't put the caret at the start of the next one opened", async ({ page }) => {
  await blank(page);
  await typeKeys(page, "a+b");
  await page.keyboard.press("ArrowRight");
  await expect(sink(page)).toHaveCount(0);
  // the formula selected, Enter opens it: the caret at its end, as always
  await page.keyboard.press("Escape");
  await regions(page)
    .first()
    .click({ modifiers: ["Shift"] });
  await page.keyboard.press("Enter");
  await expect(sink(page)).toBeFocused();
  await typeKeys(page, "c");
  await page.keyboard.press("Escape");
  await expect.poll(() => stored(page)).toEqual(["a + bc"]);
});
