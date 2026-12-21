// End to end: a result field (`{= M}`, #113) in text above where the variable is worked out shows
// its value at the end of the document, kept current as the definition changes; an unknown name
// is marked; Insert ▸ Result of a Variable… puts one in. Shortcuts press Meta: the test browser
// says it is a Mac, also on the Linux CI.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "./test";
import { classicMath } from "./prefs";

let dir = "";
test.beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "quire-fields-e2e-"));
});
test.afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** A summary paragraph at the top, then the moment worked out below it, defined twice. */
async function openDoc(page: Page) {
  const doc = join(dir, "Fields.quire");
  mkdirSync(doc, { recursive: true });
  const regions = [
    { id: "t", kind: "text", at: [36, 36], width: 500, text: "governs the design." },
    { id: "q", kind: "math", at: [36, 144], expr: "q := 12 kN/m" },
    { id: "L", kind: "math", at: [36, 180], expr: "L := 6 m" },
    { id: "V", kind: "math", at: [36, 216], expr: "V_Ed := q*L/2", show: "value" },
    { id: "M", kind: "math", at: [36, 252], expr: "M := q*L^2/8", show: "value" },
    { id: "M2", kind: "math", at: [36, 288], expr: "M := 1.5*M", show: "value" },
  ];
  const settings = { display: { resultUnits: "working" } };
  writeFileSync(join(doc, "document.json"), JSON.stringify({ format: "quire/1", settings, regions }));
  await page.goto(`/?open=${encodeURIComponent(doc)}`);
  await expect(page.locator('[data-region="M2"]')).toContainText("81");
}

const text = (page: Page) => page.locator('[data-region="t"]');
const fields = (page: Page) => text(page).locator(".text-body .qfield");

/** The text region's Djot, as the document holds it. */
const stored = (page: Page) =>
  page.evaluate(() => {
    const q = (window as unknown as { __quire: { state: { doc: { regions: { id: string; text?: unknown }[] } } } })
      .__quire;
    return String(q.state.doc.regions.find((r) => r.id === "t")?.text ?? "");
  });

/** Start editing the text, the caret before its first word. */
async function edit(page: Page) {
  const at = text(page).getByText("governs").first();
  await at.click({ position: { x: 2, y: 6 } });
  await at.click({ position: { x: 2, y: 6 } });
  await expect(page.locator(".rich-editor")).toBeFocused();
}

test("a field above the definition shows the last value and follows the definition", async ({ page }) => {
  await classicMath(page);
  await openDoc(page);
  await edit(page);
  await page.keyboard.type("The moment {= M} ");
  await page.keyboard.press("Escape");
  // kept as typed in the document: nothing escaped
  await expect.poll(() => stored(page)).toBe("The moment {= M} governs the design.");
  // the value at the end of the document (54 × 1.5), typeset as the result is
  await expect(fields(page)).toHaveCount(1);
  await expect(fields(page).first().locator("math")).toHaveCount(1);
  await expect(fields(page).first()).toHaveText(/^81\s*kN·m$/);
  await expect(fields(page).first()).toHaveAttribute("aria-label", /81 kilonewton/);
  // change the definition: the field follows
  await page.locator('[data-region="M"]').click();
  await page.keyboard.press("Enter");
  await page.locator(".math-input").fill("M := q*L^2/4");
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-region="M2"]')).toContainText("162");
  await expect(fields(page).first()).toHaveText(/^162\s*kN·m$/);
});

test("a unit given converts, and an unknown name is marked with the reason", async ({ page }) => {
  await openDoc(page);
  await edit(page);
  await page.keyboard.type("{= M in N*m} and {= Mx} ");
  await page.keyboard.press("Escape");
  await expect(fields(page)).toHaveCount(2);
  await expect(fields(page).first()).toHaveText(/^81000\s*N·m$/);
  const bad = fields(page).nth(1);
  await expect(bad).toHaveClass(/field-error/);
  await expect(bad).toHaveText("Mx");
  await expect(bad).toHaveAttribute("title", /Mx is not defined/);
  // the toolbar counts it with the document's errors
  await expect(page.getByRole("button", { name: /1 error/ })).toBeVisible();
});

test("Insert ▸ Result of a Variable… puts a field at the caret", async ({ page }) => {
  await openDoc(page);
  await edit(page);
  // offered where text is edited: its right-click menu
  await page.locator(".rich-editor").click({ button: "right", position: { x: 2, y: 6 } });
  await expect(page.getByRole("menuitem", { name: "Insert Result of a Variable…" })).toBeVisible();
  await page.keyboard.press("Escape");
  await edit(page);
  // ⌘K: the test browser reports itself as a Mac
  await page.keyboard.press("Meta+k");
  await page.keyboard.type("Result of a Variable");
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Insert the result of a variable" });
  await expect(dialog.getByRole("option")).toHaveText([/^q/, /^L/, /^V_Ed\s*36 kN/, /^M\s*81 kN·m/]);
  await dialog.getByRole("combobox", { name: "Variable" }).fill("V");
  await dialog.getByLabel("Show in").fill("N");
  await page.keyboard.press("Enter");
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".rich-editor")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect.poll(() => stored(page)).toBe("{= V_Ed in N}governs the design.");
  await expect(fields(page).first()).toHaveText(/^36000\s*N$/);
});
