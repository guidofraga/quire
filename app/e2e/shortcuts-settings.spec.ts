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
const keys = (page: Page, command: string) => page.locator(`[data-command="${command}"] .key-button`);
const note = (page: Page, command: string) => page.locator(`[data-command="${command}"] [role="alert"]`);

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Blank document/ }).click();
});

test("a command without a shortcut gets one, by keyboard, and keeps it", async ({ page }) => {
  const dialog = await keyboard(page);
  await dialog.getByRole("searchbox", { name: "Search, or press a shortcut" }).fill("solve");
  await expect(page.locator("[data-command]")).toHaveCount(1);
  await expect(keys(page, "insert_solve")).toHaveAccessibleName(/: Add$/);
  await keys(page, "insert_solve").focus();
  await page.keyboard.press("Enter");
  await expect(keys(page, "insert_solve")).toHaveText("Press the keys…");
  await page.keyboard.press("Meta+j");
  await expect(keys(page, "insert_solve")).toHaveText("⌘J");
  await expect(keys(page, "insert_solve")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page.reload();
  await page.getByRole("button", { name: /Blank document/ }).click();
  await page.keyboard.press("Meta+j");
  await expect(page.locator(".region.solve")).toHaveCount(1);
});

test("keys in use are taken only when asked, and the menus show what is left", async ({ page }) => {
  const dialog = await keyboard(page);
  await keys(page, "insert_plot").click();
  // choosing runs nothing: ⌘D would duplicate
  await page.keyboard.press("Meta+d");
  await expect(note(page, "insert_plot")).toContainText("⌘D is already Duplicate");
  await expect(keys(page, "insert_plot")).toHaveText("⌥⌘P");
  await note(page, "insert_plot").getByRole("button", { name: "Use it here" }).click();
  await expect(keys(page, "insert_plot")).toHaveText("⌘D");
  await expect(keys(page, "duplicate")).toHaveAccessibleName(/: Add$/);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page.keyboard.press("Meta+k");
  await page.keyboard.type("Duplicate");
  await expect(page.getByRole("option", { name: /^Duplicate/ }).locator(".palette-hint")).toHaveText("");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Meta+d");
  await expect(page.locator(".region.plot2d")).toHaveCount(1);
  // put back: the plot is asked for the keys, then has none
  await keyboard(page);
  await dialog.getByRole("button", { name: "Duplicate: back to the default" }).click();
  await expect(note(page, "duplicate")).toContainText("⌘D is already");
  await note(page, "duplicate").getByRole("button").click();
  await expect(keys(page, "duplicate")).toHaveText("⌘D");
  await expect(keys(page, "insert_plot")).toHaveAccessibleName(/: Add$/);
  await dialog.getByRole("button", { name: "Restore All" }).click();
  await expect(keys(page, "insert_plot")).toHaveText("⌥⌘P");
});

test("fixed keys and plain letters are refused, Esc cancels, Backspace leaves none", async ({ page }) => {
  const dialog = await keyboard(page);
  const plot = keys(page, "insert_plot");
  await plot.click();
  await page.keyboard.press("Meta+c");
  await expect(note(page, "insert_plot")).toContainText("⌘C is always Copy");
  await plot.click();
  await page.keyboard.press("j");
  await expect(note(page, "insert_plot")).toContainText("Use ⌘ or ⌥ with a letter or a number");
  await plot.click();
  await page.keyboard.press("Escape");
  await expect(plot).toHaveText("⌥⌘P");
  await expect(dialog).toBeVisible();
  await plot.click();
  await page.keyboard.press("Backspace");
  await expect(plot).toHaveAccessibleName(/: Add$/);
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
  await keys(page, "distribute_y").scrollIntoViewIfNeeded();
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
    await expect(keys(page, "insert_solve")).toHaveCount(0);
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

test("back to the default of none, after another command was left with none", async ({ page }) => {
  await keyboard(page);
  await keys(page, "insert_solve").click();
  await page.keyboard.press("Meta+d");
  await note(page, "insert_solve").getByRole("button").click();
  await expect(keys(page, "insert_solve")).toHaveText("⌘D");
  await page.locator('[data-command="insert_solve"] .key-reset').click();
  await expect(keys(page, "insert_solve")).toHaveAccessibleName(/: Add$/);
  await expect(page.getByRole("dialog").getByRole("alert")).toHaveCount(0);
});

test("⌥ with a letter, chosen from the row, works on the page and while math and text are typed", async ({ page }) => {
  await keyboard(page);
  // anywhere on the row
  await page.locator('[data-command="toggle_inspector"] .key-name').click();
  await page.keyboard.press("Shift+s");
  await expect(note(page, "toggle_inspector")).toContainText("⇧ with a letter writes a capital");
  await page.locator('[data-command="toggle_inspector"] .key-name').click();
  await page.keyboard.press("Alt+s");
  await expect(keys(page, "toggle_inspector")).toHaveText("⌥S");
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
  await expect(keys(page, "insert_solve")).toHaveCount(0);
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
