// Document settings and Page setup are dialogs (#159): opened from the palette, the right-click
// menu and the empty Inspector; edits apply as they are made.
import { expect, type Page, test } from "./test";
import { choose } from "./select";
import { pane } from "./pane";

async function blank(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Blank document/ }).click();
  await page.mouse.click(700, 250);
  await page.keyboard.press("Escape");
}

type Snapshot = { meta?: { title?: unknown }; page?: { orientation?: string } };
const doc = (page: Page) =>
  page.evaluate(() => (window as unknown as { __quire: { state: { doc: Snapshot } } }).__quire.state.doc);

test("Document settings from the palette changes the title and closes with Escape", async ({ page }) => {
  await blank(page);
  await page.keyboard.press("Meta+k");
  await page.getByRole("dialog", { name: "Command palette" }).getByRole("combobox").fill("document settings");
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Document settings" });
  await expect(dialog).toBeVisible();
  const title = dialog.getByLabel("Title", { exact: true });
  await title.fill("Beam report");
  await title.press("Enter");
  await expect.poll(async () => JSON.stringify((await doc(page)).meta?.title)).toContain("Beam report");
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toHaveCount(0);
  await page.keyboard.press("Alt+Meta+,");
  await expect(dialog.getByLabel("Title", { exact: true })).toHaveValue("Beam report");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
});

test("Page setup from the right-click menu changes the orientation", async ({ page }) => {
  await blank(page);
  await page.mouse.click(700, 300, { button: "right" });
  await page.getByRole("menuitem", { name: "Page Setup…" }).click();
  const dialog = page.getByRole("dialog", { name: "Page setup" });
  await expect(dialog).toBeVisible();
  await pane(dialog, "Header");
  await expect(dialog.getByRole("button", { name: "Edit header and footer" })).toBeVisible();
  await pane(dialog, "Paper");
  await choose(page, dialog.getByRole("combobox", { name: "Orientation" }), "landscape");
  await expect.poll(async () => (await doc(page)).page?.orientation).toBe("landscape");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
});

test("the Inspector with nothing selected offers both dialogs", async ({ page }) => {
  await blank(page);
  const insp = page.locator(".inspector");
  if (!(await insp.getByText("Select a region to see its properties.").isVisible()))
    await page.getByRole("button", { name: "Inspector" }).click();
  await expect(insp.getByRole("tab")).toHaveCount(0);
  await expect(insp.getByText("Select a region to see its properties.")).toBeVisible();
  // WebKit doesn't focus a clicked button, so open it from the keyboard
  await insp.getByRole("button", { name: "Page setup…" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "Page setup" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(insp.getByRole("button", { name: "Page setup…" })).toBeFocused();
  await insp.getByRole("button", { name: "Document settings…" }).click();
  await expect(page.getByRole("dialog", { name: "Document settings" })).toBeVisible();
});
