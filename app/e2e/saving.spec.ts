// Edits are never lost on the way to disk: a table cell half typed, a save that is slow,
// Save As from a note. Each test works in a fresh folder and checks what lands there.
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "./test";
import { documentJson, entries, entry, zip } from "./bundle";
import { idle } from "./idle";

let dir: string;

test.beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "quire-save-e2e-"));
});

// the app may still be writing the last note as the test ends
test.afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));

const saved = (bundle: string) => documentJson(bundle);

/**
 * A menu shortcut as the native menu sends it: to the window, whatever has focus. (A cell
 * being typed into keeps keys to itself; in the app the menu's accelerator acts anyway.)
 */
async function menuShortcut(page: Page, key: string, shift = false) {
  await page.evaluate(
    ([key, shift]) => window.dispatchEvent(new KeyboardEvent("keydown", { key, metaKey: true, shiftKey: shift })),
    [key, shift] as const,
  );
}

/** Answer the browser setup's "Save as" prompt with `path`. */
function saveTo(page: Page, path: string) {
  page.once("dialog", (d) => void d.accept(path));
}

async function blank(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Blank document/ }).click();
}

/** A new table, with `text` typed into its first cell and still being typed. */
async function typeInNewTable(page: Page, text: string) {
  await page.keyboard.press("ControlOrMeta+Alt+t");
  await expect(page.getByRole("grid")).toBeVisible();
  // the table takes the keys once it has focus: a key typed before that is lost
  await expect(page.locator(".region.editing .sheet-wrap")).toBeFocused();
  await page.keyboard.type(text);
  await expect(page.getByRole("textbox", { name: "Cell A1" })).toHaveValue(text);
}

test("a cell being typed is kept when you click elsewhere on the page", async ({ page }) => {
  await blank(page);
  await typeInNewTable(page, "42");
  await page.mouse.click(700, 600);
  await expect(page.getByRole("grid")).toHaveCount(0);
  await expect(page.locator(".region.table")).toContainText("42");
});

test("Save writes the cell being typed", async ({ page }) => {
  await blank(page);
  await typeInNewTable(page, "42");
  const file = join(dir, "Cells.quire");
  saveTo(page, file);
  await menuShortcut(page, "s");
  await expect(page.locator(".toast")).toHaveText("Saved Cells");
  expect(JSON.parse(saved(file)).regions[0].rows[0][0]).toBe("42");
  await expect(page.locator(".region.table")).toContainText("42");
  await expect(page.locator(".edited")).toHaveCount(0);
});

test("typing during a slow save keeps the document Edited", async ({ page }) => {
  await blank(page);
  await page.mouse.click(700, 250);
  await page.keyboard.type("a:=1");
  await page.keyboard.press("Escape");
  // hold the save on its way to disk until more has been typed
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  await page.route("**/api/save_document", async (route) => {
    await held;
    await route.continue();
  });
  const file = join(dir, "Slow.quire");
  saveTo(page, file);
  const started = page.waitForRequest("**/api/save_document");
  await menuShortcut(page, "s");
  await started;
  await page.mouse.click(700, 400);
  await page.keyboard.type("b:=2");
  await page.keyboard.press("Escape");
  release();
  await expect(page.locator(".toast")).toHaveText("Saved Slow");
  await expect(page.locator(".edited")).toBeVisible();
  expect(saved(file)).toMatch(/a ?:= ?1/);
  expect(saved(file)).not.toMatch(/b ?:=/);
});

test("after Save As from a note, edits go to the copy, not the note", async ({ page }) => {
  const book = join(dir, "Notebook");
  mkdirSync(book);
  await page.goto(`/?notebook=${encodeURIComponent(book)}`);
  const field = page.getByRole("textbox", { name: "Name" });
  await expect(field).toBeFocused();
  await field.fill("Forces");
  await field.press("Enter");
  const note = page.getByRole("treeitem", { name: "Forces" });
  await expect(note).toHaveAttribute("aria-selected", "true");
  await page.mouse.click(900, 300);
  await page.keyboard.type("F:=12 kN");
  await page.keyboard.press("Escape");

  const copy = join(dir, "Copy.quire");
  saveTo(page, copy);
  await menuShortcut(page, "s", true);
  await expect(page.locator(".toast")).toHaveText("Saved Copy");
  // the note has what was typed before Save As, and is no longer the open document
  expect(saved(join(book, "Forces.quirez"))).toMatch(/F ?:= ?12/);
  await expect(note).toHaveAttribute("aria-selected", "false");
  await expect(page.locator(".toolbar .title")).toHaveText("Copy");

  await page.mouse.click(900, 450);
  await page.keyboard.type("G:=3 kN");
  await page.keyboard.press("Escape");
  await expect(page.locator(".edited")).toBeVisible();
  await menuShortcut(page, "s");
  await expect(page.locator(".edited")).toHaveCount(0);
  expect(saved(copy)).toMatch(/G ?:= ?3/);
  expect(saved(join(book, "Forces.quirez"))).not.toMatch(/G ?:=/);
});

/** A notebook folder holding empty notes with these names. */
function notebookWith(...names: string[]) {
  const book = join(dir, "Notebook");
  for (const n of names) {
    mkdirSync(join(book, `${n}.quire`), { recursive: true });
    writeFileSync(
      join(book, `${n}.quire`, "document.json"),
      JSON.stringify({ format: "quire/1", meta: {}, regions: [] }),
    );
  }
  return book;
}

test("a note opened while Save As is writing keeps its own file", async ({ page }) => {
  const book = notebookWith("One", "Two");
  await page.goto(`/?notebook=${encodeURIComponent(book)}`);
  const one = page.getByRole("treeitem", { name: "One" });
  const two = page.getByRole("treeitem", { name: "Two" });
  await one.click();
  await expect(one).toHaveAttribute("aria-selected", "true");
  await page.mouse.click(900, 300);
  await page.keyboard.type("a:=1");
  await page.keyboard.press("Escape");

  // hold the copy on its way to disk until the other note is open
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  await page.route("**/api/save_document", async (route) => {
    if (route.request().postData()?.includes("Copy.quire")) await held;
    await route.continue();
  });
  const copy = join(dir, "Copy.quire");
  saveTo(page, copy);
  const started = page.waitForRequest(
    (r) => r.url().includes("/api/save_document") && !!r.postData()?.includes("Copy"),
  );
  await menuShortcut(page, "s", true);
  await started;
  await two.click();
  await expect(page.locator(".note-title")).toContainText("Two");
  release();
  await expect(page.locator(".toast")).toHaveText("Saved Copy");
  expect(saved(copy)).toMatch(/a ?:= ?1/);

  // Two is still the open note, and what is typed in it goes to its own file
  await expect(two).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(".note-title")).toContainText("Two");
  await page.mouse.click(900, 300);
  await page.keyboard.type("b:=2");
  await page.keyboard.press("Escape");
  await expect.poll(() => saved(join(book, "Two.quire")), { timeout: 5000 }).toMatch(/b ?:= ?2/);
  expect(saved(copy)).not.toMatch(/b ?:=/);
});

test("lines pasted just before another note opens don't edit that note", async ({ page }) => {
  const book = notebookWith("One", "Two");
  await page.goto(`/?notebook=${encodeURIComponent(book)}`);
  const one = page.getByRole("treeitem", { name: "One" });
  await one.click();
  await expect(one).toHaveAttribute("aria-selected", "true");
  await page.mouse.click(900, 300);
  // the results of the paste are held, so its lines are still settling when Two opens
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  await page.route("**/api/report", async (route) => {
    await held;
    await route.continue();
  });
  const writes: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/save_document")) writes.push(r.postData() ?? "");
  });
  await page.evaluate(() => {
    const dt = new DataTransfer();
    dt.setData("text/plain", "q:=12\nL:=6\nM:=q*L^2/8=\n");
    const e = new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true });
    (document.activeElement ?? document.body).dispatchEvent(e);
  });
  await expect(page.locator(".region.math")).toHaveCount(3);
  await page.getByRole("treeitem", { name: "Two" }).click();
  await expect(page.locator(".note-title")).toContainText("Two");
  release();
  // the paste has settled (its results are in) and the autosave after it has run
  await idle(page);
  expect(writes.filter((w) => w.includes("Two.quire"))).toEqual([]);
  expect(saved(join(book, "One.quire"))).toMatch(/M ?:=/);
});

test("a .quire folder zipped by mail opens as a copy, and Save makes one .quirez", async ({ page }) => {
  // what a colleague on a Mac sends: Mail zips the Report.quire folder it attaches
  const mailed = join(dir, "Report.quire.zip");
  const doc = {
    format: "quire/1",
    meta: { title: "Report" },
    regions: [{ id: "aaaaaa", kind: "math", at: [0, 0], expr: "q:=12 kN/m", show: "value" }],
  };
  writeFileSync(
    mailed,
    zip([
      ["__MACOSX/Report.quire/._document.json", "junk"],
      ["Report.quire/document.json", JSON.stringify(doc)],
    ]),
  );
  await page.goto(`/?open=${encodeURIComponent(mailed)}`);
  await expect(page.locator(".region.math")).toHaveCount(1);
  await expect(page.locator(".toolbar .title")).toHaveText("Report");

  // Save asks where, offering one file, and never writes back into the ZIP
  const copy = join(dir, "Report.quirez");
  const offered = new Promise<string>((done) =>
    page.once("dialog", (d) => {
      done(d.defaultValue());
      void d.accept(copy);
    }),
  );
  await menuShortcut(page, "s");
  expect(await offered).toBe("Report.quirez");
  await expect(page.locator(".toast")).toHaveText("Saved Report");
  expect(entries(copy)).toEqual(expect.arrayContaining(["document.json", "results.json"]));
  expect(entry(copy, "document.json")).toMatch(/q ?:= ?12/);
});

test("a new note in a notebook of .quire folders (kept in Git) is a folder too", async ({ page }) => {
  const book = notebookWith("One");
  await page.goto(`/?notebook=${encodeURIComponent(book)}`);
  await page.getByRole("button", { name: "New note", exact: true }).click();
  const field = page.getByRole("textbox", { name: "Name" });
  await expect(field).toBeFocused();
  await field.fill("Two");
  await field.press("Enter");
  await expect.poll(() => existsSync(join(book, "Two.quire", "document.json"))).toBe(true);
  expect(existsSync(join(book, "Two.quirez"))).toBe(false);
});
