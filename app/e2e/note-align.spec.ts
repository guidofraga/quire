// End to end: notes beside stacked formulas start at the same x (#210).
import { expect, type Locator, test } from "./test";

const box = async (l: Locator) => (await l.boundingBox())!;

test("notes beside stacked formulas start at the same x; a formula elsewhere keeps its own", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Blank document/ }).click();
  const add = async (x: number, y: number, text: string, note: string) => {
    await page.mouse.click(x, y);
    await page.keyboard.type(text);
    await page.keyboard.press("Escape");
    const last = page
      .locator(".region")
      .filter({ has: page.locator(".math-line") })
      .last();
    // a locator that stays on this region, not "the last one" as more are added
    const region = page.locator(`[data-region="${await last.getAttribute("data-region")}"]`);
    await region.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Add Note…" }).click();
    await expect(page.locator('[data-field="note"]')).toBeFocused();
    await page.keyboard.type(note);
    await page.keyboard.press("Enter");
    await expect(region.locator(".note")).toHaveText(note);
    // the same left edge, whatever the page did while the Inspector opened
    await region.click({ button: "right" });
    await page.keyboard.press("Escape");
    // X is in the Inspector's Position section, which starts closed
    const position = page.locator(".inspector").getByRole("button", { name: "Position" });
    if ((await position.getAttribute("aria-expanded")) === "false") await position.click();
    await page.getByLabel("X", { exact: true }).fill(String(x));
    await page.keyboard.press("Enter");
    return region;
  };
  const a = await add(300, 150, "A:=2=", "short");
  const b = await add(300, 250, "Bwide:=(1234+5678)*3=", "longer formula");
  const c = await add(300, 350, "C:=10=", "third");
  const far = await add(600, 550, "F:=7=", "alone");
  const noteX = async (r: Locator) => (await box(r.locator(".note"))).x;
  await expect
    .poll(async () =>
      Math.max(Math.abs((await noteX(a)) - (await noteX(b))), Math.abs((await noteX(c)) - (await noteX(b)))),
    )
    .toBeLessThan(1);
  // editing the widest one doesn't move the others' notes
  const before = await noteX(a);
  await b.locator(".math-line").dblclick();
  await expect(b.locator(".note")).toHaveCount(0);
  expect(Math.abs((await noteX(a)) - before)).toBeLessThan(1);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(b.locator(".note")).toBeVisible();
  // the usual 14px gap after the widest formula
  const fb = await box(b.locator(".math-line > .m"));
  expect(Math.abs((await noteX(b)) - (fb.x + fb.width) - 14)).toBeLessThan(1.5);
  // a formula elsewhere keeps the gap after its own end
  const ff = await box(far.locator(".math-line > .m"));
  expect(Math.abs((await noteX(far)) - (ff.x + ff.width) - 14)).toBeLessThan(1.5);
});
