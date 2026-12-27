// How a formula shows its result (#188): formula and result, hide result, result only, omit
// formula, and show all with the values substituted. Set from the right-click menu, the
// Inspector, the document's default and the keyboard; kept on save; printed as drawn.
// Shortcuts press Meta: the test browser says it is a Mac, also on the Linux CI.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "./test";
import { choose } from "./select";
import { idle } from "./idle";
import { pane } from "./pane";

let dir = "";
test.beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "quire-display-e2e-"));
});
test.afterEach(() => rmSync(dir, { recursive: true, force: true }));

const DRAWN = {
  "Formula and Result": "C≔A·B=400mm2",
  "Hide Result": "C≔A·B",
  "Result Only": "400mm2",
  "Omit Formula": "C=400mm2",
  "Show All with Values": "C≔A·B=(20mm)·(20mm)=400mm2",
} as const;
type Label = keyof typeof DRAWN;

/** A document with `C := A*B =`, A and B 20 mm each, results in the units they are written in. */
async function openDoc(page: Page, extra: { mode?: string; display?: Record<string, unknown> } = {}) {
  const doc = join(dir, "Display.quire");
  mkdirSync(doc, { recursive: true });
  const settings = { display: { resultUnits: "working", ...(extra.mode ? { mode: extra.mode } : {}) } };
  const regions = [
    { id: "a", kind: "math", at: [36, 36], expr: "A := 20 mm" },
    { id: "b", kind: "math", at: [36, 72], expr: "B := 20 mm" },
    { id: "c", kind: "math", at: [36, 108], expr: "C := A*B", show: "value", display: extra.display },
  ];
  writeFileSync(join(doc, "document.json"), JSON.stringify({ format: "quire/1", settings, regions }));
  await page.goto(`/?open=${encodeURIComponent(doc)}`);
  await expect(formula(page)).toContainText("400");
  return doc;
}

const formula = (page: Page) => page.locator('[data-region="c"] .math-line > .m');

/** The formula as a reader sees it, spaces aside. */
async function drawn(page: Page) {
  return ((await formula(page).textContent()) ?? "").replace(/\s+/g, "");
}

async function expectDrawn(page: Page, label: Label) {
  await expect.poll(() => drawn(page)).toBe(DRAWN[label]);
}

async function displayFromMenu(page: Page, label: Label) {
  await formula(page).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Display" }).hover();
  await page.getByRole("menuitemcheckbox", { name: label }).click();
}

test("the right-click menu sets each display, checked in its submenu", async ({ page }) => {
  await openDoc(page);
  await expectDrawn(page, "Formula and Result");
  for (const label of Object.keys(DRAWN) as Label[]) {
    await displayFromMenu(page, label);
    await expectDrawn(page, label);
    await formula(page).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Display" }).hover();
    await expect(page.getByRole("menuitemcheckbox", { name: label })).toHaveAttribute("aria-checked", "true");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
  }
});

test("the submenu works from the keyboard", async ({ page }) => {
  await openDoc(page);
  await formula(page).click();
  await page.keyboard.press("Shift+F10");
  const display = page.getByRole("menuitem", { name: "Display" });
  await expect(page.getByRole("menuitem", { name: /^Edit\b/ })).toBeFocused();
  // down to Display, → into it, ↓ twice to Result Only, Enter
  for (let i = 0; i < 10 && !(await display.evaluate((el) => el === document.activeElement)); i++)
    await page.keyboard.press("ArrowDown");
  await expect(display).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("menuitemcheckbox", { name: "Formula and Result" })).toBeFocused();
  // ← back to Display, → again
  await page.keyboard.press("ArrowLeft");
  await expect(display).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expectDrawn(page, "Result Only");
});

test("the Inspector sets the display, and follows the document's default", async ({ page }) => {
  await openDoc(page);
  await formula(page).click();
  await page.keyboard.press("Meta+Alt+i");
  const select = page.getByRole("combobox", { name: "Display" });
  await expect(select).toHaveAttribute("data-value", "document");
  for (const [mode, label] of [
    ["formula", "Hide Result"],
    ["result", "Result Only"],
    ["name-result", "Omit Formula"],
    ["substituted", "Show All with Values"],
    ["formula-result", "Formula and Result"],
  ] as const) {
    await choose(page, select, mode);
    await expectDrawn(page, label);
  }
  // the document's default, in Document Settings
  await choose(page, select, "document");
  await page.evaluate(() =>
    (window as unknown as { __quire: { runCommand: (id: string) => void } }).__quire.runCommand("document_settings"),
  );
  const settings = page.getByRole("dialog", { name: "Document settings" });
  await pane(settings, "Results");
  const docSelect = settings.getByRole("combobox", { name: "Display" });
  await expect(docSelect).toHaveAttribute("data-value", "formula-result");
  await choose(page, docSelect, "substituted");
  await expectDrawn(page, "Show All with Values");
  await choose(page, docSelect, "name-result");
  await expectDrawn(page, "Omit Formula");
});

test("a formula's own display wins over the document's", async ({ page }) => {
  await openDoc(page, { mode: "substituted", display: { mode: "result" } });
  await expectDrawn(page, "Result Only");
  await displayFromMenu(page, "Show All with Values");
  // the document's default is written as no display of its own
  await expectDrawn(page, "Show All with Values");
  // (the menu left the formula selected)
  await page.keyboard.press("Meta+Alt+i");
  await expect(page.getByRole("combobox", { name: "Display" })).toHaveAttribute("data-value", "document");
});

test("the command palette and ⌥⌘R set the display of the selected formula", async ({ page }) => {
  await openDoc(page);
  await formula(page).click();
  await page.keyboard.press("Meta+k");
  await page.keyboard.type("Show All with Values");
  await page.keyboard.press("Enter");
  await expectDrawn(page, "Show All with Values");
  // round the five from there (the formula is still selected): back to the start
  await page.keyboard.press("Meta+Alt+r");
  await expectDrawn(page, "Formula and Result");
  await page.keyboard.press("Meta+Alt+r");
  await expectDrawn(page, "Hide Result");
  await expect(page.locator(".toast")).toHaveText("Hide Result");
});

test("save and reopen keep the display; the file writes mode last", async ({ page }) => {
  const doc = await openDoc(page, { display: { decimals: 2 } });
  await displayFromMenu(page, "Show All with Values");
  await expectDrawn(page, "Show All with Values");
  page.once("dialog", (d) => void d.accept(doc));
  await page.keyboard.press("Meta+s");
  await expect(page.locator(".toast")).toHaveText("Saved Display");
  const saved = readFileSync(join(doc, "document.json"), "utf8");
  expect(saved).toContain('"display": { "decimals": 2, "mode": "substituted" }');
  await page.goto(`/?open=${encodeURIComponent(doc)}`);
  await expectDrawn(page, "Show All with Values");
});

test("while a formula is edited it shows as typed with its result, and its display returns after", async ({ page }) => {
  await openDoc(page, { display: { mode: "result" } });
  await expectDrawn(page, "Result Only");
  await formula(page).dblclick();
  await expect(page.locator('[data-region="c"].editing')).toBeVisible();
  await expect
    .poll(async () => (await page.locator('[data-region="c"] .math-line').textContent())?.replace(/\s+/g, ""))
    .toContain("C≔A·B=400mm2");
  // the edit ends: a click on the page beside it
  await page.mouse.click(900, 700);
  await expect(page.locator('[data-region="c"].editing')).toHaveCount(0);
  await expectDrawn(page, "Result Only");
});

test.describe("edited in place", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      const prefs = JSON.parse(localStorage.getItem("quire.prefs") ?? "{}");
      localStorage.setItem("quire.prefs", JSON.stringify({ ...prefs, mathInPlace: true }));
    });
  });

  test("the formula opens as typed with its result, and its display returns", async ({ page }) => {
    await openDoc(page, { display: { mode: "substituted" } });
    await expectDrawn(page, "Show All with Values");
    await formula(page).dblclick();
    await expect(page.locator('[data-region="c"].editing')).toBeVisible();
    const line = page.locator('[data-region="c"] .math-line');
    await expect.poll(async () => (await line.textContent())?.replace(/\s+/g, "")).toContain("C≔A·B=400mm2");
    await expect.poll(async () => (await line.textContent())?.replace(/\s+/g, "")).not.toContain("(20mm)");
    // the display returns when the edit ends
    await page.mouse.click(900, 700);
    await expect(page.locator('[data-region="c"].editing')).toHaveCount(0);
    await expectDrawn(page, "Show All with Values");
  });
});

test("print and PDF export draw the substituted line", async ({ page }) => {
  await openDoc(page, { display: { mode: "substituted" } });
  await expectDrawn(page, "Show All with Values");
  // the browser setup prints the page view: catch what is drawn when the print dialog opens
  await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    w.print = () => {
      w.__printed = document.querySelector('[data-region="c"] .math-line > .m')?.textContent ?? "";
    };
  });
  await page.evaluate(() =>
    (window as unknown as { __quire: { runCommand: (id: string) => void } }).__quire.runCommand("export_pdf"),
  );
  await expect
    .poll(() => page.evaluate(() => String((window as unknown as Record<string, unknown>).__printed ?? "")))
    .not.toBe("");
  const printed = await page.evaluate(() => String((window as unknown as Record<string, unknown>).__printed));
  expect(printed.replace(/\s+/g, "")).toBe(DRAWN["Show All with Values"]);
});

test("a display changes how lines are drawn, never where regions are or the order they are worked out in", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Simply supported beam/ }).click();
  await expect(page.locator('[data-region="bmdnwh"]')).toContainText(/123\.11\s*kN/);
  const places = () =>
    page.evaluate(() => {
      const q = (window as unknown as { __quire: { state: { doc: unknown } } }).__quire;
      const out: Record<string, number[]> = {};
      const walk = (list: { id: string; at: number[]; regions?: unknown[] }[]) => {
        for (const r of list) {
          out[r.id] = r.at;
          if (r.regions) walk(r.regions as never);
        }
      };
      walk((q.state.doc as { regions: never }).regions);
      return JSON.stringify(out);
    });
  const before = await places();
  const errors = page.getByRole("button", { name: /\d+ errors?/ });
  await page.keyboard.press("Meta+Alt+,");
  await pane(page, "Results");
  const docSelect = page.getByRole("combobox", { name: "Display" });
  for (const mode of ["substituted", "result", "name-result", "formula", "substituted"]) {
    await choose(page, docSelect, mode);
    // the lines take their new room (the substituted ones once the engine has put the values in)
    if (mode === "substituted") await expect(page.locator('[data-region="bmdnwh"] .subst')).toBeVisible();
    // a settled layout: the engine has answered and the growth after measuring has been handled
    await idle(page);
    expect(await places()).toBe(before);
    await expect(errors).toHaveCount(0);
  }
});
