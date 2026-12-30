// Notebooks: a folder of sections and notes in the sidebar, saved as you write.
// Each test works in a fresh folder and checks what lands on disk, not only the screen.
import { mkdtempSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "./test";
import { documentJson } from "./bundle";
import { idle } from "./idle";

let dir: string;

test.beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "quire-nb-e2e-"));
});

// the app may still be saving into it as the page closes: removing it waits for that
test.afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

// not there yet reads as empty: a poll goes on after that, but not after an error
const doc = (rel: string) => (existsSync(join(dir, rel)) ? documentJson(join(dir, rel)) : "");
const row = (page: Page, name: string | RegExp) => page.getByRole("treeitem", { name });

async function openBook(page: Page) {
  await page.goto(`/?notebook=${encodeURIComponent(dir)}`);
  await expect(page.getByRole("navigation", { name: "Notebook" })).toBeVisible();
}

/** Type a name into the rename field that a new note or section opens with. */
async function name(page: Page, text: string) {
  const field = page.getByRole("textbox", { name: "Name" });
  await expect(field).toBeFocused();
  await field.fill(text);
  await field.press("Enter");
}

test("an empty folder becomes a notebook with a first note, named as you type", async ({ page }) => {
  await openBook(page);
  await name(page, "Kinematics");
  await expect(row(page, "Kinematics")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(".note-title")).toContainText("Kinematics");
  await expect.poll(() => existsSync(join(dir, "Kinematics.quirez"))).toBe(true);
  expect(existsSync(join(dir, "Untitled.quirez"))).toBe(false);
});

test("what you write is saved by itself, without Edited", async ({ page }) => {
  await openBook(page);
  await name(page, "Forces");
  await page.mouse.click(900, 300);
  await page.keyboard.type("F:=12 kN");
  await page.keyboard.press("Escape");
  await expect(page.locator(".region.math")).toHaveCount(1);
  await expect(page.locator(".edited")).toHaveCount(0);
  await expect.poll(() => doc("Forces.quirez"), { timeout: 5000 }).toMatch(/F ?:= ?12 ?'?kN/);
  // the file name is the document's title, for headers and PDFs
  expect(JSON.parse(doc("Forces.quirez")).meta.title).toBe("Forces");
});

test("⌘S writes the note there and then, the line being typed included", async ({ page }) => {
  await openBook(page);
  await name(page, "Forces");
  await page.mouse.click(900, 300);
  await page.keyboard.type("F:=12 kN");
  await page.keyboard.press("Meta+s");
  // sooner than it saves itself, 600 ms after the last key
  await expect.poll(() => doc("Forces.quirez"), { timeout: 5000, intervals: [50] }).toMatch(/F ?:= ?12 ?'?kN/);
  await expect(page.locator(".toast")).toContainText("Forces");
});

test("sections hold notes; dragging a note into one moves its file", async ({ page }) => {
  await openBook(page);
  await name(page, "Newton");
  await page.getByRole("button", { name: "New section" }).click();
  await name(page, "Mechanics");
  await expect(row(page, "Mechanics, section")).toBeVisible();
  await expect.poll(() => existsSync(join(dir, "Mechanics"))).toBe(true);

  await row(page, "Newton").dragTo(row(page, "Mechanics, section"));
  await expect.poll(() => existsSync(join(dir, "Mechanics", "Newton.quirez"))).toBe(true);
  expect(existsSync(join(dir, "Newton.quirez"))).toBe(false);
  // the open note follows its file
  await expect(page.locator(".note-title")).toContainText("Mechanics");
  await expect(page.locator(".note-title")).toContainText("Newton");
  await expect(row(page, "Newton")).toHaveAttribute("aria-level", "2");
});

test("a note made in a section goes into it, and switching notes switches the page", async ({ page }) => {
  await openBook(page);
  await name(page, "Syllabus");
  await page.mouse.click(900, 300);
  await page.keyboard.type("Problem sets are due on Fridays ");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "New section" }).click();
  await name(page, "Thermo");
  await page.getByRole("button", { name: "New note in Thermo" }).click({ force: true });
  await name(page, "Ideal gas");
  await expect.poll(() => existsSync(join(dir, "Thermo", "Ideal gas.quirez"))).toBe(true);
  await expect(page.locator(".region")).toHaveCount(0);
  await row(page, "Syllabus").click();
  await expect(page.locator(".region").first()).toContainText("Problem sets are due on Fridays");
});

test("search finds a note by its content, ignoring accents, and opens it", async ({ page }) => {
  await openBook(page);
  await name(page, "Cálculo");
  await page.mouse.click(900, 300);
  await page.keyboard.type("The bending moment of a beam ");
  await page.keyboard.press("Escape");
  await page.locator(".nb-new-note").click();
  await name(page, "Other");
  await expect(page.locator(".region")).toHaveCount(0);

  const search = page.getByRole("searchbox", { name: "Search notes" });
  await search.fill("bending");
  const hit = page.getByRole("option", { name: /Cálculo/ });
  await expect(hit).toContainText("bending moment");
  await hit.click();
  await expect(page.locator(".note-title")).toContainText("Cálculo");
  await search.fill("calculo");
  await expect(page.getByRole("option", { name: /Cálculo/ })).toBeVisible();
  await search.press("Escape");
  await expect(page.getByRole("tree")).toBeVisible();
});

test("clicking the title renames the note and its file", async ({ page }) => {
  await openBook(page);
  await name(page, "Draft");
  await page.locator(".crumb-note").click();
  await name(page, "Lab 1 — Pendulum");
  await expect(row(page, "Lab 1 — Pendulum")).toBeVisible();
  await expect.poll(() => existsSync(join(dir, "Lab 1 — Pendulum.quirez"))).toBe(true);
  expect(existsSync(join(dir, "Draft.quirez"))).toBe(false);
});

test("the tree works from the keyboard", async ({ page }) => {
  await openBook(page);
  await name(page, "A");
  await page.locator(".nb-new-note").click();
  await name(page, "B");
  await row(page, "B").focus();
  await page.keyboard.press("ArrowUp");
  await expect(row(page, "A")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(row(page, "A")).toHaveAttribute("aria-current", "page");
  await expect(row(page, "A")).toBeFocused();
  await page.keyboard.press("F2");
  await name(page, "Alpha");
  await expect.poll(() => existsSync(join(dir, "Alpha.quirez"))).toBe(true);
});

test("a second name being typed while the first is written keeps its field, and is the one kept", async ({ page }) => {
  await openBook(page);
  await page.route("**/api/notebook", async (route) => {
    if (route.request().postData()?.includes('"rename"')) await new Promise((r) => setTimeout(r, 500));
    await route.continue();
  });
  await name(page, "Draft");
  await page.locator(".nb-row.note, [role=treeitem]").filter({ hasText: "Untitled" }).first().focus();
  await page.keyboard.press("F2");
  const field = page.getByRole("textbox", { name: "Name" });
  await expect(field).toBeFocused();
  await page.keyboard.type("Rep");
  await expect.poll(() => existsSync(join(dir, "Draft.quirez"))).toBe(true);
  await idle(page);
  await expect(field).toBeFocused();
  await page.keyboard.type("ort");
  await page.keyboard.press("Enter");
  await expect.poll(() => existsSync(join(dir, "Report.quirez"))).toBe(true);
  expect(existsSync(join(dir, "Rep.quirez"))).toBe(false);
});

test("F2 right after Enter keeps the rename field, however long the note takes to open", async ({ page }) => {
  await openBook(page);
  await name(page, "A");
  await page.locator(".nb-new-note").click();
  await name(page, "B");
  // opening a note answers late, as on a busy machine
  await page.route("**/api/open_document", async (route) => {
    await new Promise((r) => setTimeout(r, 600));
    await route.continue();
  });
  await row(page, "A").focus();
  const opened = page.waitForResponse("**/api/open_document");
  await page.keyboard.press("Enter");
  await page.keyboard.press("F2");
  const field = page.getByRole("textbox", { name: "Name" });
  await expect(field).toBeFocused();
  // the note has opened by now, and the field still has the keyboard
  await opened;
  await idle(page);
  await expect(field).toBeFocused();
  await field.fill("Alpha");
  await field.press("Enter");
  await expect.poll(() => existsSync(join(dir, "Alpha.quirez"))).toBe(true);
});

test("keys on a focused note stay in the tree and leave the page alone", async ({ page }) => {
  await openBook(page);
  await name(page, "A");
  await page.mouse.click(900, 300);
  await page.keyboard.type("x:=1");
  await page.keyboard.press("Escape");
  const region = page.locator(".region.math");
  await expect(region).toHaveCount(1);
  // the result and the selection Esc leaves come first: the region moves by a few pixels with them
  await idle(page);
  if (!(await region.evaluate((el) => el.classList.contains("selected")))) await region.click();
  await expect(region).toHaveClass(/selected/);
  // where the region sits on screen, to the pixel or the next one (results arriving shift it by fractions)
  const at = async () => {
    const box = (await region.boundingBox())!;
    return [Math.round(box.x), Math.round(box.y)];
  };
  const before = await at();

  await row(page, "A").focus();
  // keys the tree has no use for on a top-level note, and Backspace, which asks before the
  // note goes to the Trash (Esc keeps it)
  for (const key of ["ArrowRight", "ArrowLeft", "Backspace"]) {
    await page.keyboard.press(key);
    if (key === "Backspace") {
      await expect(page.getByRole("alertdialog", { name: "Move “A” to the Trash?" })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("alertdialog")).toHaveCount(0);
    }
    await expect(row(page, "A")).toBeFocused();
    await expect(region).toHaveCount(1);
    await expect(region).toHaveClass(/selected/);
    const now = await at();
    for (const i of [0, 1]) expect(Math.abs(now[i] - before[i]), key).toBeLessThanOrEqual(1);
  }

  // Tab leaves the tree instead of stepping through the page's regions
  await page.keyboard.press("Tab");
  await expect(row(page, "A")).not.toBeFocused();
  expect(await page.evaluate(() => !!document.activeElement?.closest("[role=tree]"))).toBe(false);
  await expect(region).toHaveClass(/selected/);

  // back on the page, the same keys act on the selection as before
  await page.mouse.click(900, 500);
  await page.keyboard.press("Tab");
  await expect(region).toHaveClass(/selected/);
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await at())[0]).toBeGreaterThan(before[0]);
  await page.keyboard.press("Backspace");
  await expect(region).toHaveCount(0);
});

for (const scheme of ["light", "dark"] as const)
  test(`the sidebar passes axe in ${scheme}`, async ({ page }) => {
    const { default: AxeBuilder } = await import("@axe-core/playwright");
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
    await openBook(page);
    await name(page, "Kinematics");
    await page.getByRole("button", { name: "New section" }).click();
    await name(page, "Mechanics");
    await row(page, "Mechanics, section").click({ button: "right" });
    await page.getByRole("menuitemradio", { name: "Blue" }).click();
    const audit = async (state: string) => {
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      const { violations } = await new AxeBuilder({ page }).include(".sidebar").include(".toolbar").analyze();
      const bad = violations.filter((v) => v.impact === "serious" || v.impact === "critical");
      expect(bad.map((v) => `${state}: ${v.id} ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
    };
    await audit("tree");
    await page.getByRole("searchbox", { name: "Search notes" }).fill("kin");
    await expect(page.getByRole("option", { name: /Kinematics/ })).toBeVisible();
    await audit("search results");
  });

test("typing while a note goes to the Trash does not write it back", async ({ page }) => {
  await openBook(page);
  await name(page, "Scrap");
  await page.mouse.click(900, 300);
  await page.keyboard.type("Not needed ");
  await page.keyboard.press("Escape");
  await expect.poll(() => doc("Scrap.quirez"), { timeout: 5000 }).toMatch(/Not needed/);
  // the system's Trash is stubbed (the real call hangs in this environment): the folder goes
  // away at once, and the answer comes back late, as on a slow disk
  await page.route("**/api/notebook", async (route) => {
    const body = JSON.parse(route.request().postData() ?? "{}");
    if (body.op !== "trash") return route.continue();
    rmSync(join(dir, body.args.rel), { recursive: true, force: true });
    await new Promise((done) => setTimeout(done, 800));
    await route.fulfill({ status: 200, contentType: "application/json", body: "null" });
  });
  await row(page, "Scrap").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Move to Trash…" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Move to Trash" }).click();
  await page.mouse.click(900, 300);
  await page.keyboard.type(" and more");
  await expect(row(page, "Scrap")).toHaveCount(0);
  // the bug is a write that should never come: wait until the autosave (600 ms after the last
  // key) has had its turn, and any write it made has finished
  await idle(page);
  expect(existsSync(join(dir, "Scrap.quirez"))).toBe(false);
});

test("Select All in the search field selects its text, not the page's regions", async ({ page }) => {
  await openBook(page);
  await name(page, "Selecting");
  await page.mouse.click(900, 300);
  await page.keyboard.type("a:=1");
  await page.keyboard.press("Enter");
  await page.keyboard.type("b:=2");
  await page.keyboard.press("Escape");
  await expect(page.locator(".region.math")).toHaveCount(2);
  await page.keyboard.press("Escape");
  const search = page.getByRole("searchbox", { name: "Search notes" });
  await search.fill("bending");
  const selection = () => search.evaluate((el: HTMLInputElement) => [el.selectionStart, el.selectionEnd]);
  await search.press("ControlOrMeta+a");
  expect(await selection()).toEqual([0, 7]);
  await expect(page.locator(".region.selected")).toHaveCount(0);
  // the native menu's Select All arrives as a command, not as a key
  await search.evaluate((el: HTMLInputElement) => el.setSelectionRange(7, 7));
  await page.evaluate(() =>
    (window as unknown as { __quire: { runCommand(id: string): void } }).__quire.runCommand("select_all"),
  );
  expect(await selection()).toEqual([0, 7]);
  await expect(page.locator(".region.selected")).toHaveCount(0);
});

test("the app's shortcuts work while a note is being named, and leave the notes alone", async ({ page }) => {
  await openBook(page);
  await name(page, "Kept");
  await page.getByRole("button", { name: "New note" }).first().click();
  const field = page.getByRole("textbox", { name: "Name" });
  await expect(field).toBeFocused();
  await page.keyboard.press("Alt+ControlOrMeta+i");
  await expect(page.getByRole("complementary", { name: "Inspector" })).toBeVisible();
  // in the field these are about its text, not about the rows
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("ControlOrMeta+Backspace");
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(page.getByRole("treeitem")).toHaveCount(2);
});

test("Backspace on a toolbar button is kept from the browser, and still deletes in a field", async ({ page }) => {
  await openBook(page);
  await name(page, "Keys");
  // what the page's own handler left of the key, seen after it ran
  await page.evaluate(() => {
    window.addEventListener("keydown", (e) => ((window as unknown as { __kept: boolean }).__kept = e.defaultPrevented));
  });
  const kept = () => page.evaluate(() => (window as unknown as { __kept: boolean }).__kept);
  await page.getByRole("button", { name: "New section" }).focus();
  await page.keyboard.press("Backspace");
  expect(await kept()).toBe(true);
  const search = page.getByRole("searchbox", { name: "Search notes" });
  await search.fill("abc");
  await page.keyboard.press("Backspace");
  await expect(search).toHaveValue("ab");
});

test("a narrow window keeps the name of a note, not of the sections it is in", async ({ page }) => {
  await openBook(page);
  await name(page, "Newton");
  await page.getByRole("button", { name: "New section" }).click();
  await name(page, "Mechanics");
  await row(page, "Newton").dragTo(row(page, "Mechanics, section"));
  await expect(page.locator(".note-title")).toContainText("Mechanics");
  await page.setViewportSize({ width: 480, height: 700 });
  await expect(page.locator(".note-title .crumb")).toBeHidden();
  const note = page.locator(".crumb-note");
  // its few pixels of padding are cut, its letters are not
  await expect(note).toBeInViewport({ ratio: 0.85 });
  expect(await note.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
});
