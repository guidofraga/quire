// Choices (#166): a variable picked from a list on the page. Picked with the mouse and the
// keyboard, filtered by typing, recomputing the math below, kept on save, printed as text, and
// inserted from the Insert menu. The section table is made up for the test.
// Shortcuts press Meta: the test browser says it is a Mac, also on the Linux CI.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "./test";
import { choose } from "./select";

let dir = "";
test.beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "quire-choice-e2e-"));
});
test.afterEach(() => rmSync(dir, { recursive: true, force: true }));

const ROWS = [
  ["Section", "A", "d"],
  ["W200×20", "2500 mm^2", "200 mm"],
  ["W250×33", "4200 mm^2", "258 mm"],
  ["W310×52", "6600 mm^2", "317 mm"],
  ["W360×64", "8100 mm^2", "347 mm"],
  ["W410×60", "7600 mm^2", "407 mm"],
];

async function openDoc(page: Page) {
  const doc = join(dir, "Choice.quire");
  mkdirSync(doc, { recursive: true });
  const regions = [
    { id: "table1", kind: "table", at: [36, 36], name: "W", header: { row: true }, rows: ROWS },
    { id: "choose", kind: "choice", at: [36, 252], name: "sec", source: "W", value: "W310×52" },
    { id: "area01", kind: "math", at: [36, 306], expr: "A := sec[2]", show: "value", display: { unit: "mm^2" } },
    { id: "bars01", kind: "choice", at: [36, 360], name: "d", options: ["10 mm", "12 mm", "16 mm"] },
    { id: "bara01", kind: "math", at: [36, 414], expr: "2*d", show: "value", display: { unit: "mm" } },
  ];
  writeFileSync(join(doc, "document.json"), JSON.stringify({ format: "quire/1", regions }));
  await page.goto(`/?open=${encodeURIComponent(doc)}`);
  await expect(area(page)).toContainText("6600");
  return doc;
}

const field = (page: Page, id = "choose") => page.locator(`[data-region="${id}"] .choice-field`);
const area = (page: Page) => page.locator('[data-region="area01"] .res');
const list = (page: Page) => page.getByRole("listbox");
const filter = (page: Page) => page.locator(".choice-search input");

test("the mouse opens the list and picks a section; the math below follows", async ({ page }) => {
  await openDoc(page);
  await expect(field(page)).toHaveAttribute("aria-expanded", "false");
  await field(page).click();
  await expect(list(page)).toBeVisible();
  await expect(field(page)).toHaveAttribute("aria-expanded", "true");
  // the table's header titles its columns, and is not an option
  await expect(list(page).getByRole("option")).toHaveCount(5);
  await expect(page.locator(".choice-head")).toContainText("Section");
  await expect(list(page).getByRole("option", { selected: true })).toContainText("W310×52");
  await list(page)
    .getByRole("option", { name: /W410×60/ })
    .click();
  await expect(list(page)).toHaveCount(0);
  await expect(field(page)).toContainText("W410×60");
  await expect(area(page)).toContainText("7600");
  // a written list: values with units
  await field(page, "bars01").click();
  await list(page).getByRole("option", { name: /16/ }).click();
  await expect(page.locator('[data-region="bara01"] .res')).toContainText("32");
  // one undo step puts the section back
  await page.keyboard.press("Meta+z");
  await page.keyboard.press("Meta+z");
  await expect(area(page)).toContainText("6600");
});

test("the keyboard opens the list, moves through it, picks, and Esc leaves it as it was", async ({ page }) => {
  await openDoc(page);
  // select the choice (its name, not the field) and open it with Enter
  await page.locator('[data-region="choose"] .choice-line > .m').click();
  await page.keyboard.press("Enter");
  await expect(filter(page)).toBeFocused();
  await expect(filter(page)).toHaveAttribute("role", "combobox");
  const active = async () =>
    page.evaluate(() => {
      const input = document.querySelector(".choice-search input");
      const id = input?.getAttribute("aria-activedescendant");
      return id ? (document.getElementById(id)?.textContent ?? "") : "";
    });
  await expect.poll(active).toContain("W310×52");
  await page.keyboard.press("ArrowDown");
  await expect.poll(active).toContain("W360×64");
  await page.keyboard.press("Enter");
  await expect(list(page)).toHaveCount(0);
  await expect(area(page)).toContainText("8100");
  // Space and ⌥↓ open it too; Esc closes it without a change
  await page.keyboard.press(" ");
  await expect(list(page)).toBeVisible();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Escape");
  await expect(list(page)).toHaveCount(0);
  await expect(area(page)).toContainText("8100");
  await page.keyboard.press("Alt+ArrowDown");
  await expect(list(page)).toBeVisible();
  await page.keyboard.press("Escape");
  // a screen reader hears the choice when it is selected
  await expect(page.locator('[data-region="choose"] .sr-only')).toContainText("Choice sec: W360×64, 4 of 5");
});

test("typing filters the list: × typed as x, the best match first", async ({ page }) => {
  await openDoc(page);
  await field(page).click();
  await page.keyboard.type("w2");
  await expect(list(page).getByRole("option")).toHaveCount(2);
  await page.keyboard.type("50x");
  await expect(list(page).getByRole("option")).toHaveCount(1);
  await expect(list(page).getByRole("option")).toContainText("W250×33");
  await expect(list(page).locator("mark")).toHaveText("W250×");
  // a cell's value finds its row too
  await filter(page).fill("8100");
  await expect(list(page).getByRole("option")).toHaveCount(1);
  await expect(list(page).getByRole("option")).toContainText("W360×64");
  await filter(page).fill("nothing like it");
  await expect(list(page)).toContainText("No option matches");
  await filter(page).fill("41");
  await page.keyboard.press("Enter");
  await expect(area(page)).toContainText("7600");
});

test("save keeps the pick, and it opens again as it was saved", async ({ page }) => {
  const doc = await openDoc(page);
  await field(page).click();
  await list(page)
    .getByRole("option", { name: /W200×20/ })
    .click();
  await expect(area(page)).toContainText("2500");
  await page.keyboard.press("Meta+s");
  await expect.poll(() => readFileSync(join(doc, "document.json"), "utf8")).toContain('"value": "W200×20"');
  const saved = readFileSync(join(doc, "document.json"), "utf8");
  expect(saved).toContain('"kind": "choice"');
  expect(saved).toContain('"source": "W"');
  await page.goto(`/?open=${encodeURIComponent(doc)}`);
  await expect(field(page)).toContainText("W200×20");
  await expect(area(page)).toContainText("2500");
});

test("printed, a choice is its definition as text, with no field around it", async ({ page }) => {
  await openDoc(page);
  await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    w.print = () => {
      const line = document.querySelector('[data-region="choose"] .choice-line');
      const caret = document.querySelector('[data-region="choose"] .choice-caret');
      const f = document.querySelector('[data-region="choose"] .choice-field');
      w.__printed = JSON.stringify({
        text: (line?.querySelector(".m")?.textContent ?? "") + (f?.querySelector(".choice-value")?.textContent ?? ""),
        caret: caret ? getComputedStyle(caret).display : "",
        border: f ? getComputedStyle(f).borderTopColor : "",
      });
    };
  });
  await page.evaluate(() =>
    (window as unknown as { __quire: { runCommand: (id: string) => void } }).__quire.runCommand("export_pdf"),
  );
  await expect
    .poll(() => page.evaluate(() => String((window as unknown as Record<string, unknown>).__printed ?? "")))
    .not.toBe("");
  const printed = JSON.parse(
    await page.evaluate(() => String((window as unknown as Record<string, unknown>).__printed)),
  ) as { text: string; caret: string; border: string };
  expect(printed.text.replace(/\s+/g, "")).toBe("sec≔W310×52");
  expect(printed.caret).toBe("none");
  expect(printed.border).toMatch(/rgba\(0, 0, 0, 0\)|transparent/);
});

test("Insert ▸ Choice adds one from the table above, and the Inspector edits it", async ({ page }) => {
  await openDoc(page);
  await page.mouse.click(700, 700);
  await page.getByRole("button", { name: "Insert" }).click();
  await page.getByRole("menuitem", { name: "Choice", exact: true }).click();
  const inserted = page.locator(".region.choice").nth(2);
  await expect(inserted).toBeVisible();
  await expect(inserted.locator(".choice-field")).toContainText("W200×20");
  const name = page.locator(".insp-field", { hasText: "Name" }).locator("input");
  await name.fill("pick");
  await name.press("Enter");
  await expect(inserted.locator(".choice-line > .m")).toContainText("pick");
  // a written list instead: one option per line
  await choose(page, page.getByRole("combobox", { name: "Options from" }), "list");
  const options = page.locator(".choice-options-field");
  await options.fill("1.5\n2.5");
  await options.blur();
  await expect(inserted.locator(".choice-field")).toContainText("1.5");
});
