// End to end: Insert ▸ Solve Block, edit a constraint, the values it finds used below it, an
// error in plain words, and undo.
import { expect, type Page, test } from "./test";
import { idle } from "./idle";
import { classicMath } from "./prefs";

async function insertBlock(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Blank document/ }).click();
  await page.getByRole("button", { name: "Insert" }).click();
  await page.getByRole("menuitem", { name: "Solve Block" }).click();
  const block = page.getByRole("group", { name: "Solve block for x, y" });
  await expect(block).toBeVisible();
  return block;
}

test("a solve block finds values the math below it uses, and undo puts it back", async ({ page }) => {
  await classicMath(page);
  const block = await insertBlock(page);
  const find = block.locator('[data-line$=":f"]');
  // the example is solved at once: x² + y² = 4 with y = 2x gives x = 2/√5, y = 4/√5
  await expect(find.locator(".res")).toContainText("0.8944");
  await expect(block.locator(".solve-check.pass")).toHaveCount(2);

  // it opens on its first constraint, where `=` is the equation sign
  const input = block.locator("input.math-input");
  await expect(input).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("x^2 + y^2 = 5");
  await expect(input).toHaveValue("x^2 + y^2 == 5");
  // Tab goes on to the next line of the block
  await page.keyboard.press("Tab");
  await expect(input).toHaveValue("y == 2*x");
  await page.keyboard.press("Escape");
  await expect(block.locator("input.math-input")).toHaveCount(0);
  // x² + 4x² = 5: x = 1, y = 2
  await expect(find.locator(".res")).toContainText("1");
  await expect(find.locator(".res")).toContainText("2");
  await expect(block.locator(".solve-check.pass")).toHaveCount(2);

  // the variables it defines are there below it
  const box = await block.boundingBox();
  if (!box) throw new Error("no block");
  await page.mouse.click(box.x + 20, box.y + box.height + 40);
  await page.keyboard.type("x*y + x =");
  await page.keyboard.press("Escape");
  const below = page.locator(".region.math");
  await expect(below).toHaveCount(1);
  await expect(below.locator(".res")).toHaveText("3");

  // undo: the line below goes, then the constraint is as it was
  await page.keyboard.press("ControlOrMeta+z");
  await expect(below).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(find.locator(".res")).toContainText("0.8944");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(block).toHaveCount(0);
});

test("a block with no solution says so in plain words and marks what fails", async ({ page }) => {
  const block = await insertBlock(page);
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("x^2 + y^2 = -1");
  await page.keyboard.press("Escape");
  const error = block.locator('[data-line$=":f"] .err');
  await expect(error).toContainText("No solution near the guess values");
  await expect(error).toContainText("minerr");
  await expect(block.locator(".solve-check.fail")).not.toHaveCount(0);
  // a screen reader hears the block and its error when it is selected from the keyboard
  await expect(block.locator("[aria-live]")).toContainText("Error: No solution");
});

test("a block makes something least within its constraints, and says when nothing stops it", async ({ page }) => {
  await classicMath(page);
  const block = await insertBlock(page);
  const find = block.locator('[data-line$=":f"]');
  const input = block.locator("input.math-input");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("x*y >= 4");
  await page.keyboard.press("Tab");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("x > 0");
  await page.keyboard.press("Tab");
  await expect(input).toHaveValue("[x; y] := find(x, y) =");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("[x; y] := minimize(x + 4*y, x, y) =");
  await page.keyboard.press("Escape");
  // x = 4y and x·y = 4: x = 4, y = 1
  await expect(find.locator(".res")).toContainText("4");
  await expect(find.locator(".res")).toContainText("1");
  await expect(block.locator(".solve-check.pass")).toHaveCount(2);
  await expect(page.getByRole("group", { name: "Solve block for x, y" })).toBeVisible();

  await find.dblclick();
  await expect(input).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("[x; y] := maximize(x + 4*y, x, y) =");
  await page.keyboard.press("Escape");
  await expect(find.locator(".err")).toContainText("It has no greatest value here");
});

// ---- by hand: the mouse and the plain keys, in either math editor ----

const given = (page: Page) =>
  page.evaluate(() => {
    type R = { kind: string; guesses?: string[]; given?: string[]; find?: string };
    const rs = (window as unknown as { __quire: { state: { doc: { regions: R[] } } } }).__quire.state.doc.regions;
    const r = rs.find((x) => x.kind === "solve")!;
    return { guesses: r.guesses ?? [], given: r.given ?? [], find: r.find };
  });

// the test browser says it is a Mac, also on the Linux CI; the classic editor is a field of the browser's own
const all = (editor: string) => (editor === "classic" ? "ControlOrMeta+a" : "Meta+a");

for (const editor of ["in place", "classic"]) {
  test(`the mouse goes to the line and the place clicked, ${editor}`, async ({ page }) => {
    if (editor === "classic") await classicMath(page);
    const block = await insertBlock(page);
    await page.keyboard.press("Escape");
    const line = (id: string) => block.locator(`[data-line$=":${id}"]`);
    const open = block.locator(".solve-line.editing");
    const place = async (id: string, x: number) => {
      await idle(page);
      const m = (await line(id).locator(".math-line > *:not(.sr-only)").first().boundingBox())!;
      return [m.x + m.width * x, m.y + m.height / 2] as const;
    };
    const blank = async (id: string) => {
      await idle(page);
      const [frame, l] = [(await block.boundingBox())!, (await line(id).boundingBox())!];
      return [frame.x + frame.width - 6, l.y + l.height / 2] as const;
    };

    // opening it doesn't move the line under the pointer
    const before = (await line("c1").boundingBox())!.y;
    await page.mouse.dblclick(...(await place("c1", 0.02)));
    await expect(line("c1")).toHaveClass(/editing/);
    if (editor === "in place") expect((await line("c1").boundingBox())!.y).toBeCloseTo(before, 0);
    await page.keyboard.type("3*");
    await expect.poll(async () => (await given(page)).given[1].replace(/\s/g, "")).toBe("3*y==2*x");

    // one click on another line, at its start; and beside a line, at its end, still in the block
    await page.mouse.click(...(await place("g0", 0.02)));
    await expect(line("g0")).toHaveClass(/editing/);
    await page.mouse.click(...(await blank("g0")));
    await page.keyboard.type("5");
    await expect.poll(async () => (await given(page)).guesses[0]).toBe("x := 15");
    await page.mouse.click(...(await blank("c1")));
    await page.keyboard.type("+1");
    await expect.poll(async () => (await given(page)).given[1].replace(/\s/g, "")).toBe("3*y==2*x+1");
    await expect(open).toHaveCount(1);

    // beside a line of a block that isn't open yet: that line, not the first constraint
    await page.keyboard.press("Escape");
    await page.waitForTimeout(600);
    await page.mouse.dblclick(...(await blank("g1")));
    await expect(line("g1")).toHaveClass(/editing/);
  });

  test(`a least section is written from the example, ${editor}`, async ({ page }) => {
    if (editor === "classic") await classicMath(page);
    await insertBlock(page);
    const block = page.locator(".solve-block"); // its name follows what it finds
    const over = async (text: string) => {
      await page.keyboard.press(all(editor));
      await page.keyboard.type(text);
    };
    await block.locator('[data-line$=":g0"]').click();
    await over("b:100 mm");
    await page.keyboard.press("Escape"); // a list of units, or the edit
    await block.locator('[data-line$=":g1"]').dblclick();
    await over("h:300 mm ");
    await page.keyboard.press("Tab");
    await over("20 kN*m/(b*h^2/6)<=14 MPa ");
    await page.keyboard.press("Tab");
    await over("h<=3*b");
    for (const line of ["b>0 mm ", "h>0 mm "]) {
      await page.keyboard.press("Enter");
      await page.keyboard.type(line);
    }
    await page.keyboard.press("Tab");
    // over the line and the result it shows
    await over("[b;h]:minimize(b*h,b,h)=");
    await expect.poll(async () => (await given(page)).find?.replace(/\s/g, "")).toBe("[b;h]:=minimize(b*h,b,h)");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(block.locator(".solve-check.pass")).toHaveCount(4);
    // b³ = 2M/(3σ), h = 3b
    await expect(block.locator('[data-line$=":f"] .res')).toContainText("98.3868");
    expect((await given(page)).guesses.map((g) => g.replace(/\s/g, ""))).toEqual(["b:=100mm", "h:=300mm"]);
  });

  test(`lines are added and taken out by hand, ${editor}`, async ({ page }) => {
    if (editor === "classic") await classicMath(page);
    const block = await insertBlock(page);
    const line = (id: string) => block.locator(`[data-line$=":${id}"]`);
    await page.keyboard.press("Escape");
    // the block is selected: its buttons are there
    await block.getByRole("button", { name: "+ Constraint" }).click();
    await expect(line("c2")).toHaveClass(/editing/);
    await page.keyboard.type("x > 0");
    await expect.poll(async () => (await given(page)).given).toEqual(["x^2 + y^2 == 4", "y == 2*x", "x > 0"]);

    // Backspace in an empty line takes it out and goes on in the one before
    await page.keyboard.press(all(editor));
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Backspace");
    await expect(line("c1")).toHaveClass(/editing/);
    expect((await given(page)).given).toEqual(["x^2 + y^2 == 4", "y == 2*x"]);

    // the first line of all: the one after takes its place, with its own text
    await line("g0").click();
    await page.keyboard.press(all(editor));
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Backspace");
    await page.keyboard.press("End");
    await page.keyboard.type("5");
    await expect.poll(async () => (await given(page)).guesses).toEqual(["y := 15"]);
    await page.keyboard.press("Escape");

    // the right-click menu works on the line under the pointer, and undo puts it back
    await line("c0").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Delete Line" }).click();
    await expect.poll(async () => (await given(page)).given).toEqual(["y == 2*x"]);
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(async () => (await given(page)).given).toEqual(["x^2 + y^2 == 4", "y == 2*x"]);
    await line("c0").click({ button: "right" });
    await page.getByRole("menuitem", { name: "New Line Below" }).click();
    await expect(line("c1")).toHaveClass(/editing/);
    await page.keyboard.type("x < 3");
    await expect.poll(async () => (await given(page)).given).toEqual(["x^2 + y^2 == 4", "x < 3", "y == 2*x"]);
    // the last line has nothing to delete
    await page.keyboard.press("Escape");
    await line("f").click({ button: "right" });
    await expect(page.getByRole("menuitem", { name: /^Edit/ })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "Delete Line" })).toHaveCount(0);
  });
}

test("a guess is solved for too, with a click", async ({ page }) => {
  const block = await insertBlock(page);
  await block.getByRole("button", { name: "+ Guess value" }).click();
  await page.keyboard.type("z:1");
  await block.getByRole("button", { name: "+ Constraint" }).click();
  await page.keyboard.type("z = 2*x + y");
  await block.getByRole("button", { name: "+ z in the solution" }).click();
  await page.keyboard.press("Escape");
  const find = await page.evaluate(() => {
    const q = (window as unknown as { __quire: { state: { doc: { regions: { find: string }[] } } } }).__quire;
    return q.state.doc.regions[0].find;
  });
  expect(find).toBe("[x; y; z] := find(x, y, z)");
  await expect(page.locator('[data-line$=":f"] .res')).toContainText("3.5777");
  await expect(page.locator(".solve-check.pass")).toHaveCount(3);
  await expect(page.getByRole("button", { name: /in the solution/ })).toHaveCount(0);
});
