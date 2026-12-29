// `k := \choice`, `L := 6 m \slider` and `\field`: a line of math becomes a choice or gets a control
// with the keyboard alone, and Esc and Undo leave nothing half made.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { audit } from "./axe";
import { expect, type Page, test } from "./test";

let dir = "";
test.beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "quire-choicekb-e2e-"));
});
test.afterEach(() => rmSync(dir, { recursive: true, force: true }));

const rows = [
  ["Name", "k", "d"],
  ["M1", "10 kN/m", "20 mm"],
  ["M2", "15 kN/m", "25 mm"],
  ["M3", "22 kN/m", "32 mm"],
];
const table = (id: string, x: number, name?: string) => ({
  id,
  kind: "table",
  at: [x, 36],
  header: { row: true },
  rows,
  ...(name ? { name } : {}),
});

async function open(page: Page, regions: object[]) {
  const doc = join(dir, "Springs.quire");
  mkdirSync(doc, { recursive: true });
  const last = { id: "last", kind: "math", at: [36, 252], expr: "a := 1" };
  writeFileSync(join(doc, "document.json"), JSON.stringify({ format: "quire/1", regions: [...regions, last] }));
  await page.goto(`/?open=${encodeURIComponent(doc)}`);
  await page.locator('[data-region="last"]').click();
  await page.keyboard.press("Enter");
  // the insertion point is under the last line
  await page.keyboard.press("Enter");
}
const panel = (page: Page) => page.locator(".choice-source");
const choice = (page: Page) => page.locator(".region.choice");
const lines = (page: Page) => page.locator(".region.math");

test("a choice from a table, made and picked with the keyboard, and the next line follows", async ({ page }) => {
  await open(page, [table("t1", 36, "springs"), table("t2", 400, "others")]);
  await page.keyboard.type("s:=\\choi");
  await page.keyboard.press("Enter");
  await expect(panel(page)).toContainText("springs");
  await page.keyboard.type("spr");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("listbox").getByRole("option")).toHaveCount(3);
  await page.keyboard.type("M2");
  await page.keyboard.press("Enter");
  await expect(choice(page)).toContainText("M2");
  await page.keyboard.type("x:=s[2]=");
  await page.keyboard.press("Enter");
  await expect(lines(page).last()).toContainText("15");
  // the line, its source and its first pick are one step
  await page.keyboard.press("Meta+z");
  await page.keyboard.press("Meta+z");
  await expect(choice(page)).toHaveCount(0);
  await expect(lines(page)).toHaveCount(1);
  await page.keyboard.press("Meta+Shift+z");
  await expect(choice(page)).toContainText("M2");
});

test("options typed there, a decimal comma and words among them", async ({ page }) => {
  await open(page, []);
  await page.keyboard.type("d:=\\choice ");
  await expect(panel(page)).toBeVisible();
  // not finished yet, and so not counted as an error once it has been worked out
  await page.waitForTimeout(600);
  await expect(page.locator("button.errors")).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(panel(page).getByRole("alert")).toBeVisible();
  await page.keyboard.type("12,5 mm; 16 mm");
  await expect(panel(page)).toContainText("12.5 mm · 16 mm");
  await audit(page, "the source of a choice", ".choice-source");
  await page.keyboard.press("Enter");
  // the list opens to pick one, as from a table
  await expect(page.getByRole("listbox")).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(choice(page)).toContainText("16");
  await page.keyboard.type("y:=2*d=");
  await page.keyboard.press("Enter");
  await expect(lines(page).last()).toContainText("0.032");
  await page.keyboard.type("g:=\\choice ");
  await page.keyboard.type("S235; S355");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("listbox")).toBeVisible();
  // Esc keeps them, with the first, and goes on below
  await page.keyboard.press("Escape");
  await expect(choice(page).last()).toContainText("S235");
  // ↑ goes back to it, and Enter opens its list again
  await page.keyboard.press("ArrowUp");
  await expect(choice(page).last()).toHaveClass(/selected/);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("listbox")).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(choice(page).last()).toContainText("S355");
  await expect(choice(page).locator(".err")).toHaveCount(0);
});

test("Esc goes back to the line at each step, to go on typing", async ({ page }) => {
  await open(page, [table("t1", 36, "springs")]);
  await page.keyboard.type("s:=\\choice ");
  await page.keyboard.press("Escape");
  await expect(panel(page)).toHaveCount(0);
  await page.keyboard.type("\\choice ");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("listbox").getByRole("option")).toHaveCount(3);
  await page.keyboard.press("Escape");
  await expect(choice(page)).toHaveCount(0);
  await page.keyboard.type("7=");
  await page.keyboard.press("Enter");
  await expect(lines(page).last()).toContainText("7");
  await expect(lines(page)).toHaveCount(2);
});

test("an empty line asks for the name, and a table without one is given one", async ({ page }) => {
  await open(page, [table("t1", 36)]);
  await page.keyboard.type("\\choice ");
  await page.keyboard.type("2x");
  await page.keyboard.press("Enter");
  await expect(panel(page).getByRole("alert")).toBeVisible();
  for (let i = 0; i < 2; i++) await page.keyboard.press("Backspace");
  await page.keyboard.type("s");
  await page.keyboard.press("Enter");
  await expect(panel(page)).toContainText("Table without a name");
  await page.keyboard.press("Enter");
  await page.keyboard.type("springs");
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(choice(page)).toContainText("M2");
  // another source, from the list itself
  await choice(page).locator(".choice-line > .m").click();
  await page.keyboard.press("Enter");
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(panel(page)).toBeVisible();
  await page.keyboard.type("1; 2");
  await page.keyboard.press("Enter");
  await expect(choice(page).locator(".choice-field")).toContainText("1");
});

test("a slider and a field go on the line with its number, in one step", async ({ page }) => {
  await open(page, []);
  await page.keyboard.type("L:=6 m\\slider ");
  await expect(lines(page).last().locator('[role="slider"], input[type="range"]')).toHaveCount(1);
  await page.keyboard.type("b:=20 cm\\field ");
  await expect(lines(page)).toHaveCount(3);
  await page.keyboard.press("Meta+z");
  await expect(lines(page)).toHaveCount(2);
  await page.keyboard.press("Meta+z");
  await expect(lines(page)).toHaveCount(1);
  // without a number there is nothing to slide: it says so, and the line goes on
  await page.keyboard.type("c:=\\slider ");
  await expect(page.getByText("Write a number first")).toBeVisible();
  await page.keyboard.type("3=");
  await page.keyboard.press("Enter");
  await expect(lines(page).last()).toContainText("3");
});

for (const [lang, choiceWord, sliderWord] of [
  ["pt-BR", "lista", "deslizante"],
  ["es", "lista", "deslizante"],
])
  test.describe(lang, () => {
    test.use({ locale: lang });
    test(`the words of ${lang} work, and the English ones too`, async ({ page }) => {
      await open(page, [table("t1", 36, "molas")]);
      for (const word of [choiceWord, "choice"]) {
        await page.keyboard.type(`s:=\\${word} `);
        await expect(panel(page)).toBeVisible();
        await page.keyboard.press("Escape");
        await page.keyboard.press("Escape");
        await page.keyboard.press("Backspace");
        await page.locator('[data-region="last"]').click();
        await page.keyboard.press("Enter");
        await page.keyboard.press("Enter");
      }
      for (const word of [sliderWord, "slider"]) {
        await page.keyboard.type(`p:=5\\${word} `);
      }
      await expect(page.locator('.region [role="slider"], .region input[type="range"]')).toHaveCount(2);
    });
  });

test("letters that began a symbol still do: the new commands come after them", async ({ page }) => {
  await open(page, []);
  for (const typed of ["c", "s", "f", "l", "d"]) {
    await page.keyboard.type(`\\${typed}`);
    const rows = page.locator(".completion-item");
    await expect(rows.first()).toBeVisible();
    await expect(rows.first()).not.toContainText(/choice|slider|field/);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Backspace");
  }
});

test.describe("the name of a choice", () => {
  const named = [
    { id: "ch", kind: "choice", at: [36, 36], name: "d", options: ["10 mm", "12 mm"], value: "10 mm" },
    { id: "use", kind: "math", at: [36, 90], expr: "w := 2*d", show: "value" },
    { id: "z", kind: "math", at: [36, 140], expr: "z := 1" },
  ];
  const open = async (page: Page) => {
    const doc = join(dir, "Name.quire");
    mkdirSync(doc, { recursive: true });
    writeFileSync(join(doc, "document.json"), JSON.stringify({ format: "quire/1", regions: named }));
    await page.goto(`/?open=${encodeURIComponent(doc)}`);
    await expect(page.locator('[data-region="use"]')).toContainText("0.02");
  };
  const ways: Record<string, (page: Page) => Promise<void>> = {
    "F2 on it": async (page) => {
      await page.locator('[data-region="z"]').click();
      await page.keyboard.press("Alt+ArrowUp");
      await page.keyboard.press("Alt+ArrowUp");
      await page.keyboard.press("F2");
    },
    "F2 in its list": async (page) => {
      await page.locator('[data-region="ch"] .choice-field').click();
      await page.keyboard.press("F2");
    },
    "the list's own row": async (page) => {
      await page.locator('[data-region="ch"] .choice-field').click();
      await expect(page.getByRole("listbox")).toBeVisible();
      for (let i = 0; i < 2; i++) await page.keyboard.press("ArrowDown");
      await expect(page.locator("#choice-rename")).toHaveClass(/on/);
      await page.keyboard.press("Enter");
    },
    "a double-click on it": async (page) => page.locator('[data-region="ch"] .choice-name').dblclick(),
    "a click on it, selected": async (page) => {
      await page.locator('[data-region="ch"] .choice-name').click();
      await expect(page.locator(".rename-input")).toHaveCount(0);
      await page.locator('[data-region="ch"] .choice-name').click();
    },
  };
  for (const [way, go] of Object.entries(ways))
    test(`${way}: another name, everywhere it is used`, async ({ page }) => {
      await open(page);
      await go(page);
      await expect(page.locator(".rename-input")).toBeFocused();
      await expect(page.getByRole("listbox")).toHaveCount(0);
      await page.keyboard.type("bar");
      await page.keyboard.press("Enter");
      await expect(page.locator(".rename-input")).toHaveCount(0);
      await expect(page.locator('[data-region="ch"] .choice-name')).toContainText("bar");
      await expect(page.locator('[data-region="use"]')).toContainText("0.02");
      // still selected: Enter opens the list, Esc goes on under it
      await page.keyboard.press("Enter");
      await expect(page.getByRole("listbox")).toBeVisible();
    });

  test("one used nowhere is renamed too, and Esc leaves the name as it was", async ({ page }) => {
    named.splice(1, 1, { id: "use", kind: "math", at: [36, 90], expr: "w := 0.02", show: "value" });
    await open(page);
    await page.locator('[data-region="ch"] .choice-name').dblclick();
    await page.keyboard.type("bar");
    await page.keyboard.press("Escape");
    await expect(page.locator('[data-region="ch"] .choice-name')).toContainText("d");
    await page.keyboard.press("F2");
    await page.keyboard.type("bar");
    await page.keyboard.press("Enter");
    await expect(page.locator('[data-region="ch"] .choice-name')).toContainText("bar");
  });
});
