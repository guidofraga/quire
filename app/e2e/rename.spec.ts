// End to end: a variable renamed where it is defined is offered its new name where it is used.
import { audit } from "./axe";
import { idle } from "./idle";
import { classicMath } from "./prefs";
import { expect, type Page, test } from "./test";

const math = (page: Page) => page.locator(".region.math");
const hint = (page: Page) => page.locator(".rename-hint");
const errors = (page: Page) => page.locator(".region .err");

/** A blank document with `lines`, one under the other. */
async function lines(page: Page, all: string[]) {
  await page.goto("/");
  await page.getByRole("button", { name: /Blank document/ }).click();
  await page.mouse.click(700, 250);
  for (const line of all) {
    await page.keyboard.type(line);
    await page.keyboard.press("Enter");
  }
  await expect(math(page)).toHaveCount(all.length);
  await idle(page);
}

/** Add `.total` to the name of one letter that the first line defines. */
async function toTotal(page: Page, leave = "Enter") {
  await math(page).first().dblclick();
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.type(".total");
  await page.keyboard.press(leave);
}

const said = (page: Page, i: number) => math(page).nth(i).locator(".sr-only").first().textContent();

test("the new name of a definition is offered to its uses, and Tab takes it, in one undo step", async ({ page }) => {
  await lines(page, ["z:=2 m", "A:=z*3 m", "z.vao:=z/2", "A="]);
  const before = await said(page, 1);
  await toTotal(page);
  await expect(hint(page)).toHaveText(/Change z to z\.total in 2 places\s*Tab/);
  await expect(errors(page).first()).toBeVisible();
  await audit(page, "rename offer", [".rename-hint"]);
  await page.keyboard.press("Tab");
  await expect(hint(page)).toHaveCount(0);
  await expect(errors(page)).toHaveCount(0);
  expect(await said(page, 1)).toContain("total");
  // the definition and its uses go back together
  await page.keyboard.press("ControlOrMeta+z");
  await idle(page);
  expect(await said(page, 1)).toBe(before);
  await expect(errors(page)).toHaveCount(0);
  await expect(math(page).first()).not.toContainText("total");
});

test("a click takes it; Esc and going on working leave the uses as they are", async ({ page }) => {
  await lines(page, ["z:=2 m", "A:=z*3 m"]);
  await toTotal(page);
  await expect(hint(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(hint(page)).toHaveCount(0);
  await expect(errors(page)).toHaveCount(1);
  // changed again, the offer still starts from the name the uses have
  await math(page).first().dblclick();
  await page.keyboard.press("End");
  await page.keyboard.press("Home");
  for (let i = 0; i < 12; i++) await page.keyboard.press("Delete");
  await page.keyboard.type("z.t:=2 m");
  await page.keyboard.press("Enter");
  await expect(hint(page)).toContainText("Change z to z.t in 1 place");
  await page.keyboard.type("b");
  await expect(hint(page)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.keyboard.press("ControlOrMeta+z");
  await page.keyboard.press("ControlOrMeta+z");
  await page.keyboard.press("ControlOrMeta+z");
  await idle(page);
  await expect(errors(page)).toHaveCount(0);
  await toTotal(page);
  await hint(page).getByRole("button").click();
  await expect(errors(page)).toHaveCount(0);
  await expect(math(page).nth(1)).toContainText("total");
});

test("leaving with Esc makes the offer too", async ({ page }) => {
  await lines(page, ["L:=2 m", "A:=L*3 m"]);
  await toTotal(page, "Escape");
  await expect(hint(page)).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(math(page).nth(1)).toContainText("total");
});

test("a name already defined is not taken over", async ({ page }) => {
  await lines(page, ["L:=2 m", "A:=L*3 m", "L.total:=5 m"]);
  await toTotal(page);
  await expect(hint(page)).toContainText("L.total is already defined; what uses L stays as it is");
  await hint(page).getByRole("button", { name: "Show" }).click();
  await expect(math(page).nth(2)).toHaveClass(/\bselected\b/);
  await expect(hint(page)).toHaveCount(0);
});

test("nothing is offered when nothing used the name, or only the value changed", async ({ page }) => {
  await lines(page, ["L:=2 m", "A:=3 m"]);
  await toTotal(page);
  await idle(page);
  await expect(hint(page)).toHaveCount(0);
});

test("Rename Variable… asks for the name, says why one can't be, and renames everything", async ({ page }) => {
  await lines(page, ["L:=2 m", "A:=L*L", "f(x):=x*L", "b:=1"]);
  await math(page).first().click({ button: "right" });
  await page.getByRole("menuitem", { name: "Rename Variable…" }).click();
  const field = page.getByRole("textbox", { name: "New name for L" });
  await expect(field).toBeFocused();
  await expect(hint(page)).toContainText("Rename in 3 places");
  await audit(page, "rename field", [".rename-hint"]);
  await field.fill("2x");
  await expect(hint(page)).toContainText("2x can’t be a variable’s name");
  await field.fill("b");
  await expect(hint(page)).toContainText("b is already defined");
  await field.fill("x");
  await expect(hint(page)).toContainText("x already means something else where L is used");
  // ↩ at once, before the engine has counted
  await field.press("ControlOrMeta+a");
  await page.keyboard.type("L.total");
  await expect(field).toHaveValue("L.total");
  await page.keyboard.press("Enter");
  await expect(hint(page)).toHaveCount(0);
  for (const i of [0, 1, 2]) await expect(math(page).nth(i)).toContainText("total");
  await expect(errors(page)).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+z");
  for (const i of [0, 1, 2]) await expect(math(page).nth(i)).not.toContainText("total");
});

test("a table given another name in the Inspector is offered to the formulas that read it", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Blank document/ }).click();
  await page.mouse.click(500, 250);
  await page.keyboard.press("ControlOrMeta+Alt+t");
  await expect(page.locator(".region.table")).toHaveCount(1);
  await page.keyboard.type("5");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.locator(".region.table").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Properties…" }).click();
  const name = page.locator(".inspector").getByRole("textbox", { name: "Name" });
  await name.fill("loads");
  await name.press("Enter");
  await page.mouse.click(500, 700);
  await page.keyboard.type("q:=loads[1,1]");
  await page.keyboard.press("Enter");
  await page.locator(".region.table").click();
  await name.fill("actions");
  await name.press("Enter");
  await expect(hint(page)).toContainText("Change loads to actions in 1 place");
  await hint(page).getByRole("button").click();
  await expect(math(page).first()).toContainText("actions");
  await idle(page);
  await expect(errors(page)).toHaveCount(0);
});

for (const editor of ["in place", "classic"]) {
  test.describe(`${editor} editor`, () => {
    test.beforeEach(async ({ page }) => {
      if (editor === "classic") await classicMath(page);
    });

    /** Type `text` after the first letter of the first line, which stays open. */
    async function afterFirstLetter(page: Page, text: string) {
      await math(page).first().dblclick();
      const field = page.locator("input.math-input");
      if (editor === "classic") await field.evaluate((el: HTMLInputElement) => el.setSelectionRange(1, 1));
      else {
        await page.keyboard.press("Home");
        await page.keyboard.press("ArrowRight");
      }
      await page.keyboard.type(text);
    }

    test("Tab out of the line, Tab to take the offer; undo and redo move all of it", async ({ page }) => {
      await lines(page, ["z:=2 m", "A:=z*3 m", "B:=z"]);
      await afterFirstLetter(page, ".total");
      // Tab may first step through the formula
      for (let i = 0; i < 4 && !(await hint(page).count()); i++) {
        await page.keyboard.press("Tab");
        await idle(page);
      }
      await expect(hint(page)).toContainText("Change z to z.total in 2 places");
      await page.keyboard.press("Tab");
      for (const i of [0, 1, 2]) await expect(math(page).nth(i)).toContainText("total");
      await idle(page);
      await page.keyboard.press("ControlOrMeta+z");
      for (const i of [0, 1, 2]) await expect(math(page).nth(i)).not.toContainText("total");
      await page.keyboard.press("ControlOrMeta+Shift+z");
      for (const i of [0, 1, 2]) await expect(math(page).nth(i)).toContainText("total");
    });

    test("a click elsewhere leaves the line and makes the offer", async ({ page }) => {
      await lines(page, ["z:=2 m", "A:=z*3 m"]);
      await afterFirstLetter(page, ".total");
      await page.mouse.click(500, 600);
      await expect(hint(page)).toContainText("in 1 place");
      await page.keyboard.press("Tab");
      await expect(math(page).nth(1)).toContainText("total");
    });

    test("a function is offered to its calls, in the other view too", async ({ page }) => {
      await lines(page, ["f(x):=x^2", "f(3)="]);
      await page.keyboard.press("ControlOrMeta+Shift+p");
      await idle(page);
      await afterFirstLetter(page, "q");
      await page.keyboard.press("Enter");
      await expect(hint(page)).toContainText("Change f to fq in 1 place");
      await page.keyboard.press("Tab");
      await expect(math(page).nth(1)).toContainText("fq");
      await expect(errors(page)).toHaveCount(0);
    });
  });
}
