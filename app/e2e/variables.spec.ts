// The list of the document's variables in the sidebar (#334): values changed from there, results
// that follow, and the lists of the open note under a notebook's notes.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { audit } from "./axe";
import { documentJson } from "./bundle";
import { expect, type Page, test } from "./test";

let dir: string;
test.beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "quire-vars-e2e-"));
});
test.afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const math = (id: string, y: number, expr: string, more = {}) => ({ id, kind: "math", at: [0, y], expr, ...more });
const REGIONS = [
  { id: "h", kind: "text", at: [0, 0], text: "# Beam" },
  math("l", 40, "L := 6 m", { note: "span" }),
  math("q", 80, "q := 12 kN/m", { note: "load" }),
  math("k", 120, "k := 5", { control: { type: "slider", min: 0, max: 10, step: 1 } }),
  { id: "c", kind: "choice", at: [0, 160], name: "side", options: ["1 m", "2 m"], value: "1 m" },
  math("m", 200, "M := q*L^2/8"),
  math("l2", 260, "L := 8 m"),
  {
    id: "t",
    kind: "table",
    at: [0, 300],
    rows: [
      ["Width", "$`b.w := 20 cm`"],
      ["Area", "$`A.c := b.w*L =`"],
    ],
  },
];

function write(rel: string, regions: object[] = REGIONS) {
  mkdirSync(join(dir, rel), { recursive: true });
  writeFileSync(join(dir, rel, "document.json"), JSON.stringify({ format: "quire/1", regions }));
  return join(dir, rel);
}

const nav = (page: Page) => page.locator(".sidebar");
const row = (page: Page, id: string) => nav(page).locator(`[data-var="${id}"]`);
const value = (page: Page, id: string) => row(page, id).locator(".var-value");
const field = (page: Page) => nav(page).locator(".var-input");
const line = (page: Page, id: string) => page.locator(`[data-region="${id}"]`);

async function openList(page: Page, path = write("beam.quire")) {
  await page.goto(`/?open=${encodeURIComponent(path)}`);
  await page.getByRole("button", { name: "Sidebar", exact: true }).click();
  await page.getByRole("tab", { name: /^Variables/ }).click();
  await expect(row(page, "l")).toBeVisible();
}

test("a value changed in the list changes its line and every result, and can be undone", async ({ page }) => {
  await openList(page);
  await expect(nav(page).getByRole("list", { name: "Given" }).getByRole("listitem")).toHaveCount(6);
  await expect(nav(page).getByRole("list", { name: "Calculated" }).getByRole("listitem")).toHaveCount(2);
  await expect(row(page, "l")).toContainText("1 of 2");
  await expect(row(page, "l")).toContainText("span");
  await expect(row(page, "m")).toContainText("54000");
  await value(page, "l").click();
  await expect(field(page)).toHaveValue("6 m");
  // the number is selected: typing takes its place and keeps the unit
  await page.keyboard.type("3");
  await expect(field(page)).toHaveValue("3 m");
  await page.keyboard.press("Enter");
  await expect(line(page, "l")).toContainText("3");
  await expect(row(page, "m")).toContainText("13500");
  await expect(value(page, "l")).toBeFocused();
  await page.keyboard.press("Meta+z");
  await expect(row(page, "m")).toContainText("54000");
});

test("a unit typed with the number takes the place of the one there was", async ({ page }) => {
  await openList(page);
  await value(page, "l").click();
  await page.keyboard.type("300 cm");
  await expect(field(page)).toHaveValue("300 cm");
  await page.keyboard.press("Enter");
  await expect(value(page, "l")).toContainText("300");
  await expect(row(page, "m")).toContainText("13500");
});

test("Tab goes through the values, Esc gives one up, and a mistake is said and stays to be put right", async ({
  page,
}) => {
  await openList(page);
  await value(page, "l").click();
  await page.keyboard.type("4");
  await page.keyboard.press("Tab");
  await expect(field(page)).toHaveValue("12 kN/m");
  await page.keyboard.type("x");
  await page.keyboard.press("Enter");
  await expect(field(page)).toHaveAttribute("aria-invalid", "true");
  await expect(row(page, "q")).toContainText("Write one number");
  await page.keyboard.press("Escape");
  await expect(value(page, "q")).toBeFocused();
  await expect(value(page, "q")).toContainText("12");
  await expect(value(page, "l")).toContainText("4");
  // the limits of a slider hold here too
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await page.keyboard.type("11");
  await page.keyboard.press("Enter");
  await expect(field(page)).toHaveAttribute("aria-invalid", "true");
  await field(page).fill("7");
  await page.keyboard.press("Shift+Tab");
  await expect(field(page)).toHaveValue("12 kN/m");
  await page.keyboard.press("Escape");
  await expect(value(page, "k")).toContainText("7");
});

test("choices and table cells change from the list, and a name goes to its line", async ({ page }) => {
  await openList(page);
  await row(page, "c").getByRole("combobox").click();
  await page.getByRole("option", { name: "2 m" }).click();
  await expect(line(page, "c")).toContainText("2");
  await value(page, "t:m0").click();
  await page.keyboard.type("50");
  // a click elsewhere puts it in
  await row(page, "t:m1").click();
  await expect(line(page, "t")).toContainText("50");
  await expect(row(page, "t:m1")).toContainText("4");
  await expect(line(page, "t")).toHaveClass(/selected/);
  await expect(row(page, "t:m1")).toHaveClass(/selected/);
  await row(page, "m").getByRole("button").click();
  await expect(line(page, "m")).toHaveClass(/selected/);
});

test("saving takes what is being typed", async ({ page }) => {
  await openList(page);
  await value(page, "l").click();
  await page.keyboard.type("9");
  await page.keyboard.press("Meta+s");
  await expect.poll(() => documentJson(join(dir, "beam.quire"))).toContain("L := 9 m");
});

test("a long list has a search, by name or note", async ({ page }) => {
  const many = Array.from({ length: 12 }, (_, i) => math(`v${i}`, 400 + i * 30, `v.${i} := ${i} m`, { note: `n${i}` }));
  await openList(page, write("long.quire", [...REGIONS, ...many]));
  const search = nav(page).getByRole("searchbox", { name: "Search variables" });
  await search.fill("N11");
  await expect(nav(page).locator(".var-row")).toHaveCount(1);
  await search.press("ArrowDown");
  await expect(value(page, "v11")).toBeFocused();
  await search.fill("nothing");
  await expect(nav(page)).toContainText("No variable matches “nothing”");
  await search.press("Escape");
  await expect(nav(page).locator(".var-row")).toHaveCount(20);
});

test("the command shows the list, and the list chosen is kept", async ({ page }) => {
  await page.goto(`/?open=${encodeURIComponent(write("beam.quire"))}`);
  await page.keyboard.press("Meta+k");
  await page.keyboard.type("show variables");
  await page.keyboard.press("Enter");
  await expect(row(page, "l")).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Sidebar", exact: true }).click();
  await expect(row(page, "l")).toBeVisible();
});

test("no value is cut, however narrow the sidebar is", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("quire.sidebar.width", "190"));
  const long = [
    math("e", 400, "E.steel := 2.1*10^5 MPa", { note: "Young's modulus" }),
    math("s", 440, "sigma.max := 123456.789 kN/m^2"),
  ];
  await openList(page, write("narrow.quire", [...REGIONS, ...long]));
  const cut = await nav(page)
    .locator(".var-worth, .var-math")
    .evaluateAll((all) => all.filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent));
  expect(cut).toEqual([]);
});

for (const colorScheme of ["light", "dark"] as const)
  test(`no serious accessibility problems (${colorScheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await openList(page);
    await audit(page, "variables", ".sidebar");
    await value(page, "l").click();
    await page.keyboard.type("x");
    await page.keyboard.press("Enter");
    await expect(field(page)).toHaveAttribute("aria-invalid", "true");
    await audit(page, "a value refused", ".sidebar");
  });

test("in a notebook the open note's lists are under the notes, closed until asked for", async ({ page }) => {
  write("A.quire");
  write("B.quire", [math("l", 0, "L := 1 m"), math("z", 40, "z := 2")]);
  await page.goto(`/?notebook=${encodeURIComponent(dir)}`);
  const head = nav(page).getByRole("button", { name: "In this note" });
  await expect(head).toHaveAttribute("aria-expanded", "false");
  await expect(nav(page).getByRole("tab")).toHaveCount(0);
  await head.click();
  await nav(page)
    .getByRole("tab", { name: /^Variables/ })
    .click();
  await expect(row(page, "l")).toContainText("span");
  const divider = nav(page).getByRole("separator", { name: "Resize the lists of this note" });
  const part = nav(page).locator(".note-lists");
  const before = (await part.boundingBox())!.height;
  const at = (await divider.boundingBox())!;
  await page.mouse.move(at.x + 60, at.y + at.height / 2);
  await page.mouse.down();
  await page.mouse.move(at.x + 60, at.y + at.height / 2 - 80, { steps: 4 });
  await page.mouse.up();
  expect((await part.boundingBox())!.height).toBeCloseTo(before + 80, -1);
  await divider.press("ArrowDown");
  expect((await part.boundingBox())!.height).toBeCloseTo(before + 64, -1);
  // the notes stay in sight however far it is dragged
  for (let i = 0; i < 60; i++) await divider.press("ArrowUp");
  await expect(page.getByRole("treeitem", { name: "A" })).toBeInViewport();
  // a field left open belongs to the note it was opened in, though the other has a line of the same id
  await value(page, "l").click();
  await page.keyboard.type("7");
  await page.getByRole("treeitem", { name: "B" }).click();
  await expect(row(page, "z")).toBeVisible();
  await expect(value(page, "l")).toContainText("1");
  await expect(nav(page).locator(".var-row")).toHaveCount(2);
  await expect(field(page)).toHaveCount(0);
  await expect.poll(() => documentJson(join(dir, "A.quire"))).toContain("L := 7 m");
  expect(documentJson(join(dir, "B.quire"))).toContain("L := 1 m");
  await page.reload();
  await expect(row(page, "z")).toBeVisible();
  await head.click();
  await expect(nav(page).locator(".var-row")).toHaveCount(0);
});
