// Settings ▸ Keyboard: a command is given other keys, which then run it and are shown everywhere.
import { pane } from "./pane";
import { expect, type Page, test } from "./test";

// Shortcuts press Meta: the test browser says it is a Mac, also on the Linux CI.
async function keyboard(page: Page) {
  await page.keyboard.press("Meta+,");
  const dialog = page.getByRole("dialog", { name: "Settings" });
  await expect(dialog).toBeVisible();
  await pane(dialog, "Keyboard");
  return dialog;
}
const row = (page: Page, command: string) => page.locator(`[data-command="${command}"]`);
/** The shortcuts of a command, each a button. */
const keys = (page: Page, command: string) => row(page, command).locator(".key-set .key-button");
const add = (page: Page, command: string) => row(page, command).locator(".key-add");
const note = (page: Page, command: string) => page.locator(`[data-command="${command}"] [role="alert"]`);

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Blank document/ }).click();
});

test("the sidebar and the Inspector are found by where they are", async ({ page }) => {
  const dialog = await keyboard(page);
  const search = dialog.getByRole("searchbox", { name: "Search, or press a shortcut" });
  await search.fill("right");
  await expect(row(page, "toggle_inspector")).toBeVisible();
  await expect(row(page, "toggle_sidebar")).toHaveCount(0);
  await search.fill("left");
  await expect(row(page, "toggle_sidebar")).toBeVisible();
  await expect(row(page, "toggle_inspector")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page.keyboard.press("Meta+k");
  await page.keyboard.type("right sidebar");
  await expect(page.getByRole("option").first()).toHaveAccessibleName(/Show or Hide Inspector/);
  await page.keyboard.press("Enter");
  await expect(page.locator(".inspector")).toBeVisible();
});

test("an arrow with ⌥⌘ is a shortcut, on the page, in a formula and with something selected", async ({ page }) => {
  await keyboard(page);
  await add(page, "toggle_inspector").click();
  await page.keyboard.press("Meta+ArrowRight");
  await expect(note(page, "toggle_inspector")).toContainText(
    "⌘→ already moves the cursor or what is selected. ⌥⌘→ is free.",
  );
  await add(page, "toggle_inspector").click();
  await page.keyboard.press("Alt+Meta+ArrowRight");
  await expect(keys(page, "toggle_inspector")).toHaveText(["⌥⌘I", "⌥⌘→"]);
  await page.keyboard.press("Escape");
  const inspector = page.locator(".inspector");
  await expect(inspector).toHaveClass(/collapsed/);
  await page.keyboard.press("Alt+Meta+ArrowRight");
  await expect(inspector).not.toHaveClass(/collapsed/);
  await page.mouse.click(500, 300);
  await page.keyboard.type("a:=12");
  await page.keyboard.press("Alt+Meta+ArrowRight");
  await expect(inspector).toHaveClass(/collapsed/);
  await page.keyboard.press("Escape");
  const region = page.locator(".region.math");
  await expect(region).toHaveClass(/selected/);
  // where it is in the document: on the screen the page moves as the Inspector slides
  const place = () => region.evaluate((el) => [(el as HTMLElement).style.left, (el as HTMLElement).style.top]);
  const before = await place();
  await page.keyboard.press("Alt+Meta+ArrowRight");
  await expect(inspector).not.toHaveClass(/collapsed/);
  await page.keyboard.press("Alt+Meta+ArrowRight");
  await expect(inspector).toHaveClass(/collapsed/);
  // the arrow moved nothing
  expect(await place()).toEqual(before);
});

test("a command without a shortcut gets one, by keyboard, and keeps it", async ({ page }) => {
  const dialog = await keyboard(page);
  await dialog.getByRole("searchbox", { name: "Search, or press a shortcut" }).fill("solve");
  await expect(page.locator("[data-command]")).toHaveCount(1);
  await expect(add(page, "insert_solve")).toHaveAccessibleName(/: Add$/);
  await add(page, "insert_solve").focus();
  await page.keyboard.press("Enter");
  await expect(add(page, "insert_solve")).toHaveText("Press the keys…");
  await page.keyboard.press("Meta+j");
  await expect(keys(page, "insert_solve")).toHaveText("⌘J");
  await expect(add(page, "insert_solve")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page.reload();
  await page.getByRole("button", { name: /Blank document/ }).click();
  await page.keyboard.press("Meta+j");
  await expect(page.locator(".region.solve")).toHaveCount(1);
});

test("a command has as many shortcuts as wanted, each changed or taken away on its own", async ({ page }) => {
  const dialog = await keyboard(page);
  await add(page, "insert_plot").click();
  await page.keyboard.press("Meta+j");
  await add(page, "insert_plot").click();
  await page.keyboard.press("F5");
  await expect(keys(page, "insert_plot")).toHaveText(["⌥⌘P", "⌘J", "F5"]);
  // a press on the keys changes those
  await keys(page, "insert_plot").nth(1).click();
  await expect(row(page, "insert_plot").locator(".key-choosing")).toBeFocused();
  await page.keyboard.press("Alt+j");
  await expect(keys(page, "insert_plot")).toHaveText(["⌥⌘P", "⌥J", "F5"]);
  await dialog.getByRole("button", { name: /remove F5$/ }).click();
  await expect(keys(page, "insert_plot")).toHaveText(["⌥⌘P", "⌥J"]);
  await page.keyboard.press("Escape");
  for (const [n, press] of ["Alt+j", "Alt+Meta+p"].entries()) {
    await page.keyboard.press(press);
    await expect(page.locator(".region.plot2d")).toHaveCount(n + 1);
    await page.keyboard.press("Escape");
  }
  await page.keyboard.press("F5");
  await expect(page.locator(".region.plot2d")).toHaveCount(2);
  await keyboard(page);
  await row(page, "insert_plot").locator(".key-reset").click();
  await expect(keys(page, "insert_plot")).toHaveText(["⌥⌘P"]);
});

test("keys of two commands are in red on both, say which one they run, and are found together", async ({ page }) => {
  const dialog = await keyboard(page);
  const conflicts = dialog.getByRole("button", { name: /^Conflicts/ });
  await expect(conflicts).toHaveCount(0);
  await add(page, "insert_plot").click();
  // choosing runs nothing: ⌘D would duplicate
  await page.keyboard.press("Meta+d");
  await expect(keys(page, "insert_plot")).toHaveText(["⌥⌘P", "⌘D"]);
  await expect(note(page, "insert_plot")).toContainText(/⌘D is also Duplicate\. It runs .*Plot/);
  await expect(page.locator(".key-set.conflict")).toHaveCount(2);
  await expect(keys(page, "duplicate")).toHaveAttribute("title", /⌘D is also .*Plot.* It runs .*Plot/);
  await conflicts.click();
  await expect(conflicts).toHaveText(/2/);
  await expect(page.locator(".key-item")).toHaveCount(2);
  // the keys in red list every command that has them
  await keys(page, "duplicate").click();
  await expect(dialog.getByRole("searchbox")).toHaveValue("⌘D");
  await expect(page.locator(".key-set.conflict")).toHaveCount(2);
  // one that loses them is still seen without, though the search is for them
  await row(page, "duplicate").locator(".key-remove").click();
  await expect(page.locator(".key-set.conflict")).toHaveCount(0);
  await expect(add(page, "duplicate")).toBeFocused();
  await row(page, "duplicate").locator(".key-reset").click();
  await expect(page.locator(".key-set.conflict")).toHaveCount(2);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Meta+k");
  await page.keyboard.type("Duplicate");
  await expect(page.getByRole("option", { name: /^Duplicate/ }).locator(".palette-hint")).toHaveText("");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Meta+d");
  await expect(page.locator(".region.plot2d")).toHaveCount(1);
  // its first field takes the keyboard, and the app still hears its shortcuts there
  await expect(page.getByRole("textbox", { name: "Plot" })).toBeFocused();
  // taken away from the plot, they are Duplicate's again
  await keyboard(page);
  await dialog.getByRole("button", { name: /Plot.*: remove ⌘D$/ }).click();
  await expect(page.locator(".key-set.conflict")).toHaveCount(0);
  await expect(conflicts).toHaveCount(0);
  // or from the other, in one press
  await add(page, "insert_solve").click();
  await page.keyboard.press("Meta+d");
  await note(page, "insert_solve").getByRole("button", { name: "Use it only here" }).click();
  await expect(keys(page, "duplicate")).toHaveCount(0);
  await expect(page.locator(".key-set.conflict")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Restore All" }).click();
  await expect(keys(page, "duplicate")).toHaveText("⌘D");
  await expect(keys(page, "insert_solve")).toHaveCount(0);
});

test("the list shows the commands with a shortcut, without one, or changed", async ({ page }) => {
  const dialog = await keyboard(page);
  const show = (name: string) => dialog.getByRole("button", { name, exact: true });
  await expect(show("All")).toHaveAttribute("aria-pressed", "true");
  await show("Changed").click();
  await expect(dialog.getByText("No command found")).toBeVisible();
  await show("Unassigned").click();
  await expect(keys(page, "duplicate")).toHaveCount(0);
  await expect(page.locator(".key-set")).toHaveCount(0);
  await add(page, "insert_solve").click();
  await page.keyboard.press("Meta+j");
  // what was just given one is still there to be seen
  await expect(keys(page, "insert_solve")).toHaveText("⌘J");
  await show("Assigned").click();
  await expect(row(page, "duplicate")).toBeVisible();
  await expect(row(page, "distribute_y")).toHaveCount(0);
  await show("Changed").click();
  await expect(page.locator(".key-item")).toHaveCount(1);
  await dialog.getByRole("searchbox").fill("duplicate");
  await expect(page.locator(".key-item")).toHaveCount(0);
});

test("⌘K goes to the keys of a command", async ({ page }) => {
  const open = async () => {
    await page.keyboard.press("Meta+k");
    await page.keyboard.type("Duplicate");
  };
  const dialog = page.getByRole("dialog", { name: "Settings" });
  await open();
  await page.keyboard.press("Alt+Enter");
  await expect(add(page, "duplicate")).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Meta+j");
  await expect(keys(page, "duplicate")).toHaveText(["⌘D", "⌘J"]);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await open();
  await page.locator(".palette-item.active .palette-keys").click();
  await expect(add(page, "duplicate")).toBeFocused();
  await page.keyboard.press("Escape");
  await open();
  await page.getByRole("option", { name: /^Duplicate/ }).click({ button: "right" });
  await expect(add(page, "duplicate")).toBeFocused();
});

test("fixed keys and plain letters are refused, Esc cancels, Backspace takes away", async ({ page }) => {
  const dialog = await keyboard(page);
  const plot = keys(page, "insert_plot");
  await plot.click();
  await page.keyboard.press("Meta+c");
  await expect(note(page, "insert_plot")).toContainText("⌘C is always Copy");
  await plot.click();
  await page.keyboard.press("j");
  await expect(note(page, "insert_plot")).toContainText("Use ⌘ or ⌥ with a letter or a number");
  await add(page, "insert_plot").click();
  await page.keyboard.press("Backspace");
  await expect(plot).toHaveText("⌥⌘P");
  await plot.click();
  await page.keyboard.press("Escape");
  await expect(plot).toHaveText("⌥⌘P");
  await expect(dialog).toBeVisible();
  await plot.click();
  await page.keyboard.press("Backspace");
  await expect(plot).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Alt+Meta+p");
  await expect(page.locator(".region.plot2d")).toHaveCount(0);
});

test("a shortcut of one's own works while math is typed, and Help says the keys in use", async ({ page }) => {
  await keyboard(page);
  await keys(page, "toggle_inspector").click();
  await page.keyboard.press("F5");
  await expect(keys(page, "toggle_inspector")).toHaveText("F5");
  await page.keyboard.press("Escape");
  await page.keyboard.type("a:=2");
  const button = page.getByRole("button", { name: "Inspector", exact: true });
  await expect(button).toHaveAttribute("title", /F5/);
  const was = await button.getAttribute("aria-pressed");
  await page.keyboard.press("F5");
  await expect(button).toHaveAttribute("aria-pressed", was === "true" ? "false" : "true");
  await page.keyboard.press("Shift+Meta+/");
  await expect(
    page.locator(".help-table tr", { hasText: "inspector" }).locator("kbd", { hasText: /^F5$/ }),
  ).toHaveCount(1);
});

test("the search finds commands by their words and by their keys, and stays in view", async ({ page }) => {
  const dialog = await keyboard(page);
  const search = dialog.getByRole("searchbox");
  await add(page, "distribute_y").scrollIntoViewIfNeeded();
  await expect(search).toBeInViewport();
  // and no row shows over it
  const over = await page.locator(".pane-body").evaluate((el) => {
    const r = el.getBoundingClientRect();
    return !!document.elementFromPoint(r.left + r.width / 2, r.top + 3)?.closest(".pane-title, .key-head");
  });
  expect(over).toBe(true);
  for (const typed of ["⌘D", "cmd d dupl"]) {
    await search.fill(typed);
    await expect(keys(page, "duplicate")).toBeVisible();
    await expect(row(page, "insert_solve")).toHaveCount(0);
  }
  await search.fill("");
  // a row cut by the bottom of the list: what is said under it is seen
  await page.locator(".pane-body").evaluate((el) => {
    const bottom = el.getBoundingClientRect().bottom;
    const row = [...el.querySelectorAll(".key-row")].filter((r) => r.getBoundingClientRect().bottom < bottom).at(-1)!;
    (row.querySelector(".key-name") as HTMLElement).click();
  });
  await expect(page.locator(".key-note").last()).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Escape");
  await search.fill("nothing like this");
  await expect(dialog.getByText("No command found")).toBeVisible();
});

test("⌥ with a letter, chosen from the row, works on the page and while math and text are typed", async ({ page }) => {
  await keyboard(page);
  // anywhere on the row
  await page.locator('[data-command="toggle_inspector"] .key-name').click();
  await page.keyboard.press("Shift+s");
  await expect(note(page, "toggle_inspector")).toContainText("⇧ with a letter writes a capital");
  await page.locator('[data-command="toggle_inspector"] .key-name').click();
  await page.keyboard.press("Alt+s");
  await expect(keys(page, "toggle_inspector")).toHaveText(["⌥⌘I", "⌥S"]);
  await page.keyboard.press("Escape");
  const button = page.getByRole("button", { name: "Inspector", exact: true });
  let on = (await button.getAttribute("aria-pressed")) === "true";
  const press = async () => {
    await page.keyboard.press("Alt+s");
    on = !on;
    await expect(button).toHaveAttribute("aria-pressed", String(on));
  };
  await press();
  await page.locator(".viewport").click({ position: { x: 300, y: 300 } });
  await page.keyboard.type("a:=2");
  await press();
  await page.keyboard.type("5");
  await page.keyboard.press("Enter");
  await expect(page.locator(".region.math").first()).toContainText("25");
  await expect(page.locator(".region.math").first()).not.toContainText("ß");
  await page.keyboard.type('"some words');
  await press();
  await expect(page.locator(".region.text")).toHaveText("some words");
});

test("a shortcut pressed in the search finds what has it, alone or with more keys, and runs nothing", async ({
  page,
}) => {
  const dialog = await keyboard(page);
  const search = dialog.getByRole("searchbox");
  await search.fill("");
  await search.press("Meta+r");
  await expect(search).toHaveValue("⌘R");
  // ⇧⌘R and ⌥⌘R; not every command with an r
  await expect(page.locator(".key-item")).toHaveCount(2);
  await expect(keys(page, "insert_ref")).toHaveText("⇧⌘R");
  await expect(keys(page, "display_next")).toHaveText("⌥⌘R");
  // the next press looks for others, and the next words start a new search
  await search.press("Meta+Alt+r");
  await expect(page.locator(".key-item")).toHaveCount(1);
  await search.press("Meta+s");
  await expect(keys(page, "save")).toBeVisible();
  await expect(keys(page, "save_as")).toBeVisible();
  await search.press("Meta+k");
  await expect(dialog.getByText("⌘K is always Command Palette.")).toBeVisible();
  await search.press("Meta+j");
  await expect(dialog.getByText("No command has ⌘J.")).toBeVisible();
  await page.keyboard.type("command option r");
  await expect(search).toHaveValue("command option r");
  await expect(page.locator(".key-item")).toHaveCount(1);
  // so do the keys that edit text everywhere else; what was found is selected, so Backspace clears it
  await search.press("Meta+a");
  await expect(search).toHaveValue("⌘A");
  await expect(dialog.getByText("⌘A is always Select All.")).toBeVisible();
  await search.press("Backspace");
  await expect(search).toHaveValue("");
  // off the search, a shortcut is one again
  await search.press("Escape");
  await expect(dialog).toHaveCount(0);
  await page.keyboard.press("Alt+Meta+i");
  await expect(page.getByRole("button", { name: "Inspector", exact: true })).toHaveAttribute(
    "aria-pressed",
    /true|false/,
  );
});

test("the keys held in the search narrow the list one by one, and it is back when they are let go", async ({
  page,
}) => {
  const dialog = await keyboard(page);
  const search = dialog.getByRole("searchbox");
  await search.fill("table");
  const rows = page.locator(".key-item");
  const before = await rows.count();
  const live = page.locator(".key-held kbd");
  await page.keyboard.down("Meta");
  await expect(live).toHaveText(["⌘"]);
  await expect(keys(page, "save")).toBeVisible();
  await expect(row(page, "insert_solve")).toHaveCount(0);
  await page.keyboard.down("Alt");
  await expect(live).toHaveText(["⌥", "⌘"]);
  await expect(keys(page, "save")).toHaveCount(0);
  await expect(keys(page, "insert_table")).toBeVisible();
  // let go without a last key: the words typed before
  await page.keyboard.up("Alt");
  await expect(keys(page, "save")).toBeVisible();
  await page.keyboard.up("Meta");
  await expect(live).toHaveCount(0);
  await expect(search).toHaveValue("table");
  await expect(rows).toHaveCount(before);
  // with one: it stays, in whatever order the keys are let go
  await page.keyboard.down("Alt");
  await page.keyboard.down("Meta");
  await page.keyboard.down("r");
  await expect(search).toHaveValue("⌥⌘R");
  await page.keyboard.up("Meta");
  await page.keyboard.up("r");
  await page.keyboard.up("Alt");
  await expect(rows).toHaveCount(1);
  await expect(live).toHaveCount(0);
  // capitals are only typed
  await page.keyboard.down("Shift");
  await expect(live).toHaveCount(0);
  await page.keyboard.up("Shift");
});

test("many shortcuts of one command leave the + in its place", async ({ page }) => {
  await keyboard(page);
  for (const press of ["Meta+j", "Alt+Shift+Meta+j", "Alt+Shift+Meta+9", "F5", "Shift+F7"]) {
    await add(page, "insert_plot").click();
    await page.keyboard.press(press);
  }
  await expect(keys(page, "insert_plot")).toHaveCount(6);
  const right = (command: string) => add(page, command).evaluate((el) => el.getBoundingClientRect().right);
  expect(await right("insert_plot")).toBeCloseTo(await right("insert_solve"), 0);
  expect(await page.locator(".pane-body").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test("Esc closes the dialog on top, not the one behind it", async ({ page }) => {
  await page.reload();
  const welcome = page.getByRole("button", { name: /Blank document/ });
  await expect(welcome).toBeVisible();
  const dialog = await keyboard(page);
  await page.keyboard.press("Meta+k");
  await expect(page.locator(".palette")).toBeVisible();
  for (const [n, gone] of [page.locator(".palette"), dialog, welcome].entries()) {
    await page.keyboard.press("Escape");
    await expect(gone).toHaveCount(0);
    if (n < 2) await expect(page.locator(".welcome")).toHaveCount(1);
    if (n < 1) await expect(page.locator(".settings")).not.toHaveCount(0);
  }
});

test("the + and the × are in the middle of what the mouse lights up", async ({ page }) => {
  await keyboard(page);
  for (const button of [add(page, "insert_plot"), row(page, "insert_plot").locator(".key-remove")]) {
    const off = await button.evaluate((el) => {
      const [out, sign] = [el, el.querySelector("svg")!].map((n) => n.getBoundingClientRect());
      return [out.left + out.right - sign.left - sign.right, out.top + out.bottom - sign.top - sign.bottom];
    });
    for (const d of off) expect(Math.abs(d)).toBeLessThan(1);
  }
});

test("keys given to Save join the ones it has, and work while a field is typed in", async ({ page }) => {
  await keyboard(page);
  await add(page, "save").click();
  await page.keyboard.press("Alt+j");
  await expect(keys(page, "save")).toHaveText(["⌘S", "⌥J"]);
  // a page break has ⌘↩, which no other command can have: it can be taken away and given back
  await row(page, "insert_pagebreak").locator(".key-remove").click();
  await expect(keys(page, "insert_pagebreak")).toHaveCount(0);
  await add(page, "insert_pagebreak").click();
  await page.keyboard.press("Meta+Enter");
  await expect(keys(page, "insert_pagebreak")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await page.mouse.click(500, 300);
  await page.keyboard.type("\\choice ");
  const asked: string[] = [];
  page.on("dialog", (d) => (asked.push(d.message()), d.dismiss()));
  await expect(page.locator(".choice-source input")).toBeFocused();
  await page.keyboard.press("Alt+j");
  await expect.poll(() => asked.length).toBe(1);
  await page.keyboard.press("Meta+s");
  await expect.poll(() => asked.length).toBe(2);
});
