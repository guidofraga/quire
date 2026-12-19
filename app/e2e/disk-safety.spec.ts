// Edits are not lost to the file system: a note renamed on a slow drive while it is edited, a file
// changed by Dropbox or Git while it is open, and what an open or save left out. Each test works in
// a fresh folder and checks what lands there, not only the screen.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { documentJson, zip } from "./bundle";

let dir: string;

test.beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "quire-disk-e2e-"));
});

test.afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const row = (page: Page, name: string | RegExp) => page.getByRole("treeitem", { name });

const mathDoc = (...exprs: string[]) =>
  JSON.stringify({
    format: "quire/1",
    meta: {},
    regions: exprs.map((expr, i) => ({ id: `r${i}aaaa`, kind: "math", at: [40, 40 + i * 40], expr })),
  });

/** A `.quire` folder with these math lines in it. */
function folderDoc(name: string, ...exprs: string[]): string {
  const path = join(dir, `${name}.quire`);
  mkdirSync(path);
  writeFileSync(join(path, "document.json"), mathDoc(...exprs));
  return path;
}

async function openDoc(page: Page, path: string) {
  await page.goto(`/?open=${encodeURIComponent(path)}`);
  await expect(page.locator(".region.math").first()).toBeVisible();
}

/** A notebook with one note, named as you type, with a line in it that has reached the disk. */
async function noteWithLine(page: Page, title: string, line: string) {
  await page.goto(`/?notebook=${encodeURIComponent(dir)}`);
  const field = page.getByRole("textbox", { name: "Name" });
  await expect(field).toBeFocused();
  await field.fill(title);
  await field.press("Enter");
  await expect(row(page, title)).toHaveAttribute("aria-selected", "true");
  await typeLine(page, line, 300);
  await expect.poll(() => readText(join(dir, `${title}.quirez`))).toContain(line.replace(":=", ""));
}

/** The note's `document.json` without the spaces the file puts around `:=`. */
const readText = (path: string) => {
  try {
    return documentJson(path).replace(/ /g, "").replace(/:=/g, "");
  } catch {
    return "";
  }
};

async function typeLine(page: Page, text: string, y: number) {
  await page.mouse.click(900, y);
  await page.keyboard.type(text);
  await page.keyboard.press("Escape");
}

/** Someone else (a sync client, Git, another program) writes the note's file. */
function elsewhere(note: string, ...exprs: string[]) {
  writeFileSync(join(dir, note), zip([["document.json", mathDoc(...exprs)]]));
}

const dialog = (page: Page) => page.getByRole("alertdialog", { name: "This file changed on disk since you opened it" });

test("an edit made while a note is being renamed lands in the renamed note, not in a ghost of the old one", async ({
  page,
}) => {
  await noteWithLine(page, "Alpha", "a:=1");
  // the rename reaches the disk, but its answer comes late (iCloud, OneDrive)
  let release!: () => void;
  const late = new Promise<void>((r) => (release = r));
  await page.route("**/api/notebook", async (route) => {
    if (route.request().postDataJSON()?.op !== "rename") return route.fallback();
    const response = await route.fetch();
    await late;
    await route.fulfill({ response });
  });
  await row(page, "Alpha").focus();
  await page.keyboard.press("F2");
  const field = page.getByRole("textbox", { name: "Name" });
  await field.fill("Beta");
  const asked = page.waitForRequest(
    (r) => r.url().includes("/api/notebook") && r.postData()?.includes('"rename"') === true,
  );
  await field.press("Enter");
  await asked;
  await expect.poll(() => existsSync(join(dir, "Beta.quirez"))).toBe(true);
  // typed while the rename is not answered; leaving the window saves a note straight away
  await typeLine(page, "b:=2", 450);
  await expect(page.locator(".region.math")).toHaveCount(2);
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  release();
  await expect.poll(() => readText(join(dir, "Beta.quirez"))).toContain("b2");
  expect(readText(join(dir, "Beta.quirez"))).toContain("a1");
  expect(existsSync(join(dir, "Alpha.quirez"))).toBe(false);
  await expect(row(page, "Beta")).toHaveAttribute("aria-selected", "true");
});

test.describe("a note changed on disk while it is open", () => {
  /** The note is edited after someone else wrote its file: the autosave finds the change. */
  async function changedBehindOurBack(page: Page) {
    await noteWithLine(page, "Alpha", "a:=1");
    elsewhere("Alpha.quirez", "theirs:=99");
    await typeLine(page, "c:=3", 450);
    await expect(dialog(page)).toBeVisible();
    // nothing was written over what they put there
    expect(readText(join(dir, "Alpha.quirez"))).toContain("theirs99");
  }

  test("Keep mine overwrites it", async ({ page }) => {
    await changedBehindOurBack(page);
    await dialog(page).getByRole("button", { name: "Keep mine (overwrite)" }).click();
    await expect(dialog(page)).toHaveCount(0);
    await expect.poll(() => readText(join(dir, "Alpha.quirez"))).toContain("c3");
    expect(readText(join(dir, "Alpha.quirez"))).toContain("a1");
    expect(readText(join(dir, "Alpha.quirez"))).not.toContain("theirs");
  });

  test("Load theirs asks, then drops what was typed and shows their version", async ({ page }) => {
    await changedBehindOurBack(page);
    const any = page.getByRole("alertdialog");
    await any.getByRole("button", { name: "Load theirs" }).click();
    await expect(any.getByText("The file is loaded as it is on disk", { exact: false })).toBeVisible();
    // a second look: going back leaves everything as it was
    await any.getByRole("button", { name: "Back" }).click();
    await expect(any.getByRole("button", { name: "Keep mine (overwrite)" })).toBeVisible();
    await any.getByRole("button", { name: "Load theirs" }).click();
    await any.getByRole("button", { name: "Discard and load" }).click();
    await expect(page.locator(".region.math")).toHaveCount(1);
    await expect(page.locator(".region.math")).toContainText("theirs");
    expect(readText(join(dir, "Alpha.quirez"))).toContain("theirs99");
    expect(readText(join(dir, "Alpha.quirez"))).not.toContain("c3");
  });

  test("Save mine as a copy leaves their file alone and keeps what was typed in the copy", async ({ page }) => {
    await changedBehindOurBack(page);
    const copy = join(dir, "Copy.quirez");
    // the browser setup asks for the copy's path with a prompt
    page.once("dialog", (d) => void d.accept(copy));
    await dialog(page).getByRole("button", { name: "Save mine as a copy…" }).click();
    await expect.poll(() => existsSync(copy)).toBe(true);
    expect(readText(copy)).toContain("c3");
    expect(readText(copy)).toContain("a1");
    expect(readText(join(dir, "Alpha.quirez"))).toContain("theirs99");
  });

  test("Escape leaves both as they are, and Save asks again", async ({ page }) => {
    await changedBehindOurBack(page);
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toHaveCount(0);
    await expect(page.locator(".region.math")).toHaveCount(2);
    expect(readText(join(dir, "Alpha.quirez"))).toContain("theirs99");
    await page.evaluate(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", metaKey: true })));
    await expect(dialog(page)).toBeVisible();
  });
});

test("a document changed on disk is not saved over without asking, and a banner offers the new version", async ({
  page,
}) => {
  const path = folderDoc("Beam", "a:=1");
  await openDoc(page, path);
  // the window comes back after someone else changed the file: nothing is unsaved, so it is offered
  writeFileSync(join(path, "document.json"), mathDoc("theirs:=7"));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  const banner = page.locator(".disk-banner").filter({ hasText: "Beam changed on disk." });
  await expect(banner).toBeVisible();
  // it never reloads by itself
  await expect(page.locator(".region.math")).toContainText("a");
  await banner.getByRole("button", { name: "Reload" }).click();
  await expect(page.locator(".region.math")).toContainText("theirs");
  await expect(banner).toHaveCount(0);

  // an edit, then another change behind our back: Save finds it
  await page.mouse.click(700, 400);
  await page.keyboard.type("z:=5");
  await page.keyboard.press("Escape");
  writeFileSync(join(path, "document.json"), mathDoc("again:=8"));
  await page.evaluate(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", metaKey: true })));
  await expect(dialog(page)).toBeVisible();
  expect(readFileSync(join(path, "document.json"), "utf8")).toContain("again");
  await dialog(page).getByRole("button", { name: "Keep mine (overwrite)" }).click();
  await expect.poll(() => readFileSync(join(path, "document.json"), "utf8")).toContain("z");
  expect(readFileSync(join(path, "document.json"), "utf8")).not.toContain("again");
});

test("a document opened with a damaged results file says so, and lists what was ignored", async ({ page }) => {
  const path = folderDoc("Damaged", "a:=1");
  writeFileSync(join(path, "results.json"), '{"format":"quire-results/1","results":{"x":"1');
  await openDoc(page, path);
  const banner = page.locator(".disk-banner").filter({ hasText: "Opened with 1 warning" });
  await expect(banner).toBeVisible();
  await banner.getByRole("button", { name: "Details" }).click();
  const list = page.getByRole("dialog", { name: "About Damaged" });
  await expect(list).toContainText("results.json is damaged and was ignored");
  await expect(list).not.toContainText(/smath/i);
  await list.getByRole("button", { name: "Close" }).click();
  await expect(list).toHaveCount(0);
  // a document that opens clean says nothing
  const clean = folderDoc("Clean", "a:=1");
  await openDoc(page, clean);
  await expect(page.locator(".disk-banner")).toHaveCount(0);
});
