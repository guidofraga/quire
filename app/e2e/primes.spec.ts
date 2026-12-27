// End to end: `V'` typed on the page is the variable V′, in both math editors, and `'` before a
// unit's name is still the unit's mark. V itself, defined above, keeps its value.
import { expect, type Page, test } from "./test";
import { classicMath } from "./prefs";

async function blank(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Blank document/ }).click();
  await page.mouse.click(700, 250);
}

/** What the document stores for each line of math. */
const lines = (page: Page) =>
  page.evaluate(() => {
    interface Q {
      state: { doc: { regions: { kind: string; expr?: string }[] } };
    }
    const { state } = (window as unknown as { __quire: Q }).__quire;
    return state.doc.regions.filter((r) => r.kind === "math").map((r) => r.expr);
  });

for (const editor of ["in place", "classic"] as const) {
  test(`V' is a variable of its own, V′ (${editor})`, async ({ page }) => {
    if (editor === "classic") await classicMath(page);
    await blank(page);
    for (const text of ["V:3 kN", "V':5 kN", "V.Ed':=7 kN", "M:V'*2 m", "R:V+V''", "b:10 'm", "W:V'm"]) {
      await page.keyboard.type(text);
      await page.keyboard.press("Enter");
    }
    await page.keyboard.type("M=");
    await page.keyboard.press("Enter");
    await expect
      .poll(async () => (await lines(page)).map((t) => t?.replace(/\s/g, "")))
      .toEqual(["V:=3kN", "V′:=5kN", "V.Ed′:=7kN", "M:=V′*2m", "R:=V+V″", "b:=10'm", "W:=V'm", "M"]);
    // 5 kN, not the 3 kN of V
    await expect(page.locator(".region.math").last()).toContainText("10");
    await expect(page.locator(".region.math").last()).not.toContainText("6");
  });
}

test("the classic editor: a capital unit after V', a second prime, and undo", async ({ page }) => {
  await classicMath(page);
  await blank(page);
  const input = page.locator(".math-input");
  await page.keyboard.type("V'");
  await expect(input).toHaveValue("V′");
  await page.keyboard.press("Shift+N");
  await expect(input).toHaveValue("V'N");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await page.keyboard.type("''");
  await expect(input).toHaveValue("V″");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(input).toHaveValue("V′");
});

test("a ' from a dead key, which comes composed, is a prime too", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "composition is driven through Chromium's protocol");
  await classicMath(page);
  await blank(page);
  const input = page.locator(".math-input");
  await page.keyboard.type("V");
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.imeSetComposition", { text: "'", selectionStart: 1, selectionEnd: 1 });
  await cdp.send("Input.insertText", { text: "'" });
  await expect(input).toHaveValue("V′");
  await page.keyboard.type(":5 kN");
  await expect(input).toHaveValue("V′:=5 kN");
});
