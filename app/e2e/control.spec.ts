// End to end: a slider and a field on a definition change its number, and what is below follows.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { audit } from "./axe";
import { expect, type Page, test } from "./test";

let dir = "";
test.beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "quire-control-e2e-"));
});
test.afterEach(() => rmSync(dir, { recursive: true, force: true }));

const REGIONS = [
  {
    id: "l",
    kind: "math",
    at: [36, 36],
    expr: "L := 6 m",
    control: { type: "slider", min: 2, max: 10, step: 0.5, unit: "m" },
    note: "span",
  },
  { id: "q", kind: "math", at: [36, 72], expr: "q := 5 kN/m", control: { type: "field", min: 0, unit: "kN/m" } },
  { id: "m", kind: "math", at: [36, 108], expr: "M := q*L^2/8", show: "value", display: { unit: "kN*m" } },
];

async function open(page: Page, regions: object[] = REGIONS) {
  const doc = join(dir, "Beam.quire");
  mkdirSync(doc, { recursive: true });
  writeFileSync(join(doc, "document.json"), JSON.stringify({ format: "quire/1", page: { view: "canvas" }, regions }));
  await page.goto(`/?open=${encodeURIComponent(doc)}`);
  await expect(page.locator(`[data-region="${(regions[0] as { id: string }).id}"]`)).toBeVisible();
}

const region = (page: Page, id: string) => page.locator(`[data-region="${id}"]`);
const slider = (page: Page) => region(page, "l").getByRole("slider");
const field = (page: Page) => region(page, "q").locator(".control-field");
const doc = (page: Page) =>
  page.evaluate(() => {
    type Q = { state: { doc: { regions: { id: string; expr?: string; control?: unknown }[] } } };
    const rs = (window as unknown as { __quire: Q }).__quire.state.doc.regions;
    return JSON.parse(JSON.stringify(rs)) as { id: string; expr?: string; control?: unknown }[];
  });
const expr = async (page: Page, id: string) => (await doc(page)).find((r) => r.id === id)?.expr;

test("a slider changes the number of its line, in one undo step a drag", async ({ page }) => {
  await open(page);
  await expect(region(page, "m")).toContainText("22.5");
  const box = (await slider(page).boundingBox())!;
  const y = box.y + box.height / 2;
  // from the thumb, half way along, to the end, through many values
  await page.mouse.move(box.x + box.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.8, y, { steps: 8 });
  await expect.poll(() => expr(page, "l")).toMatch(/^L := (8|9)\.\d m$/);
  await page.mouse.move(box.x + box.width + 40, y, { steps: 4 });
  await page.mouse.up();
  expect(await expr(page, "l")).toBe("L := 10.0 m");
  await expect(region(page, "m")).toContainText("62.5");
  // the region stayed where it was
  expect((await doc(page)).find((r) => r.id === "l")).toMatchObject({ at: [36, 36] });
  await page.keyboard.press("Meta+z");
  await expect.poll(() => expr(page, "l")).toBe("L := 6 m");
  await expect(slider(page)).toHaveValue("8");
  await expect(region(page, "m")).toContainText("22.5");
});

test("a slider goes by the keyboard, from the selected line and back", async ({ page }) => {
  await open(page);
  await region(page, "l").locator(".m").click();
  await page.keyboard.press("Space");
  await expect(slider(page)).toBeFocused();
  await expect(slider(page)).toHaveAttribute("aria-valuetext", "6 m");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => expr(page, "l")).toBe("L := 7.0 m");
  await expect(slider(page)).toBeFocused();
  await page.keyboard.press("Home");
  await expect.poll(() => expr(page, "l")).toBe("L := 2.0 m");
  await page.keyboard.press("Escape");
  await expect(slider(page)).not.toBeFocused();
  // the arrows are the page's again
  await page.keyboard.press("ArrowDown");
  expect(await expr(page, "l")).toBe("L := 2.0 m");
});

test("a field takes a number, keeps the unit and holds its limits", async ({ page }) => {
  await open(page);
  await field(page).click();
  await page.keyboard.type("7,5");
  await page.keyboard.press("Enter");
  await expect.poll(() => expr(page, "q")).toBe("q := 7.5 kN/m");
  await expect(region(page, "m")).toContainText("33.75");
  // what can't be taken is said, and Esc leaves the line as it was
  await field(page).click();
  await page.keyboard.type("-1");
  await page.keyboard.press("Enter");
  await expect(region(page, "q").getByText("The least is 0 kN/m")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(region(page, "q").locator(".control-refused")).toHaveCount(0);
  expect(await expr(page, "q")).toBe("q := 7.5 kN/m");
  // by the keyboard, and a click elsewhere takes what was typed
  await page.keyboard.press("Space");
  await page.keyboard.type("9");
  await region(page, "m").click();
  await expect.poll(() => expr(page, "q")).toBe("q := 9 kN/m");
  // the formula can still be edited as any other
  await region(page, "q").locator(".m").first().dblclick();
  await expect(field(page)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(field(page)).toBeVisible();
});

test("a control is given, limited and taken off", async ({ page }) => {
  await open(page, [{ id: "x", kind: "math", at: [36, 36], expr: "x := 6 m" }]);
  await region(page, "x").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Control", exact: true }).hover();
  await page.getByRole("menuitemcheckbox", { name: "Slider" }).click();
  await expect
    .poll(async () => (await doc(page))[0].control)
    .toEqual({ type: "slider", min: 0, max: 10, step: 0.5, unit: "m" });
  const inspector = page.locator(".inspector");
  if (!(await inspector.isVisible())) await page.getByRole("button", { name: "Inspector" }).click();
  await inspector.getByLabel("To (m)").fill("20");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await doc(page))[0].control).toMatchObject({ max: 20 });
  await expect(region(page, "x").getByRole("slider")).toHaveAttribute("max", "40");
  // limits in metres say nothing about a line in centimetres
  await region(page, "x").locator(".m").dblclick();
  await page.keyboard.press("Meta+a");
  await page.keyboard.type("x := 600 cm");
  await page.keyboard.press("Enter");
  await expect(region(page, "x").getByRole("slider")).toBeDisabled();
  await expect(region(page, "x").getByRole("slider")).toHaveAttribute("title", "The limits are in m");
  await page.keyboard.press("Escape");
  await region(page, "x").click({ button: "right", position: { x: 5, y: 5 } });
  await page.getByRole("menuitem", { name: "Control", exact: true }).hover();
  await page.getByRole("menuitemcheckbox", { name: "None" }).click();
  await expect.poll(async () => (await doc(page))[0].control).toBeUndefined();
  await expect(page.getByRole("slider")).toHaveCount(0);
});

test("Insert puts a slider on a new line, with a name nothing has", async ({ page }) => {
  await open(page, [{ id: "x", kind: "math", at: [36, 36], expr: "a := 6 m" }]);
  await page.getByRole("button", { name: "Insert", exact: true }).click();
  await page.getByRole("menuitem", { name: "Slider" }).click();
  await expect.poll(async () => (await doc(page)).map((r) => r.expr)).toEqual(["a := 6 m", "b := 5"]);
  await expect(page.getByRole("slider")).toHaveValue("5");
  await page.keyboard.press("Meta+z");
  await expect.poll(async () => (await doc(page)).length).toBe(1);
});

test("odd controls in a file change nothing, and are kept", async ({ page }) => {
  const odd = [
    5,
    { type: "knob" },
    { type: "slider" },
    { type: "slider", min: 5, max: 1 },
    { type: "field", min: "x" },
  ];
  await open(page, [
    ...odd.map((control, i) => ({
      id: `r${i}`,
      kind: "math",
      at: [36, 36 + 36 * i],
      expr: `v${i} := ${i} m`,
      control,
    })),
    { id: "f", kind: "math", at: [36, 252], expr: "w := v1 + 1 m", show: "value", control: { type: "slider" } },
  ]);
  await expect(region(page, "f")).toContainText("2 m");
  await expect(page.locator(".draw-failed")).toHaveCount(0);
  for (const s of await page.getByRole("slider").all()) await expect(s).toBeDisabled();
  expect((await doc(page)).slice(0, 5).map((r) => r.control)).toEqual(odd);
});

test("controls read well with a screen reader, and print as the definition", async ({ page }) => {
  await open(page);
  await audit(page, "a page with a slider and a field");
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  // beside its formula also with a note under it
  await open(page, [{ ...REGIONS[0], notePosition: "below" }, ...REGIONS.slice(1)]);
  const formula = (await region(page, "l").locator(".m").first().boundingBox())!;
  const beside = (await slider(page).boundingBox())!;
  expect(beside.y).toBeLessThan(formula.y + formula.height);
  await field(page).click();
  await audit(page, "a field being typed in");
  await page.keyboard.press("Escape");
  await page.emulateMedia({ media: "print" });
  await expect(slider(page)).toBeHidden();
  await expect(field(page)).toHaveCSS("border-top-color", "rgba(0, 0, 0, 0)");
});

test("a slider sizes a beam again: the least section, and the checks of it in a table", async ({ page }) => {
  const m = (s: string) => `$\`${s}\``;
  await open(page, [
    {
      id: "l",
      kind: "math",
      at: [36, 36],
      expr: "M := 20 kN*m",
      control: { type: "slider", min: 5, max: 80, step: 5, unit: "kN*m" },
    },
    {
      id: "s",
      kind: "solve",
      at: [36, 90],
      guesses: ["b := 100 mm", "h := 100 mm"],
      given: ["M/(b*h^2/6) <= 10 MPa", "h <= 3*b", "b > 0 m", "h > 0 m"],
      find: "[b; h] := minimize(b*h, b, h)",
      show: "value",
    },
    {
      id: "t",
      kind: "table",
      at: [36, 420],
      header: { row: true },
      rows: [
        ["Size", "Value", "Fits"],
        ["b", m("b ="), m("b <= 400 mm")],
        ["h", m("h ="), m("h <= 400 mm")],
      ],
    },
  ]);
  const table = region(page, "t");
  await expect(table).toContainText("0.3302");
  await expect(table.locator(".check-badge.pass")).toHaveCount(2);
  const slider = region(page, "l").getByRole("slider");
  await slider.focus();
  await page.keyboard.press("End");
  // b³ = 2M/(3σ), h = 3b
  await expect(table).toContainText("0.5241");
  await expect(table.locator(".check-badge.fail")).toHaveCount(1);
  await expect(region(page, "s").locator(".solve-check.pass")).toHaveCount(4);
  await page.keyboard.press("Home");
  await expect(table).toContainText("0.208");
  await expect(table.locator(".check-badge.fail")).toHaveCount(0);
});
