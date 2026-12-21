// Editing that keeps up: undo with the selection, arrow-key nudges, paste, tables.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { classicMath } from "./prefs";

const regions = (page: Page) => page.locator(".region");

async function blank(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Blank document/ }).click();
  await page.mouse.click(700, 250);
}

async function typeLines(page: Page, ...lines: string[]) {
  for (const [i, line] of lines.entries()) {
    await page.keyboard.type(line);
    await page.keyboard.press(i < lines.length - 1 ? "Enter" : "Escape");
  }
}

async function copied(page: Page): Promise<Record<string, string>> {
  return page.evaluate(() => {
    const e = new ClipboardEvent("copy", { clipboardData: new DataTransfer(), bubbles: true, cancelable: true });
    (document.activeElement ?? document.body).dispatchEvent(e);
    return Object.fromEntries([...e.clipboardData!.types].map((t) => [t, e.clipboardData!.getData(t)]));
  });
}

async function paste(page: Page, data: Record<string, string>) {
  await page.evaluate((data) => {
    const dt = new DataTransfer();
    for (const [type, value] of Object.entries(data)) dt.setData(type, value);
    const e = new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true });
    (document.activeElement ?? document.body).dispatchEvent(e);
  }, data);
}

test("U2: after undoing a paste, Delete leaves Redo alone and no ghost stays selected", async ({ page }) => {
  await blank(page);
  await typeLines(page, "a:=2");
  await page.keyboard.press("ControlOrMeta+a");
  const data = await copied(page);
  await page.keyboard.press("Escape");
  await page.mouse.click(700, 500);
  await paste(page, data);
  await expect(regions(page)).toHaveCount(2);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(regions(page)).toHaveCount(1);
  await expect(page.locator(".region.selected")).toHaveCount(0);
  await page.keyboard.press("Delete");
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(regions(page)).toHaveCount(2);
});

test("U3: holding an arrow key is one undo step", async ({ page }) => {
  await blank(page);
  await typeLines(page, "a:=2");
  const r = regions(page).first();
  await r.click({ position: { x: 2, y: 2 } });
  await page.keyboard.press("Escape");
  await page.keyboard.press("ControlOrMeta+a");
  const x0 = (await r.boundingBox())!.x;
  for (let i = 0; i < 8; i++) await page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await r.boundingBox())!.x).toBeGreaterThan(x0 + 60);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await r.boundingBox())!.x).toBeCloseTo(x0, 0);
});

test("U4: several lines pasted into a math line: the first stays, the rest go below, one undo step", async ({
  page,
}) => {
  await classicMath(page);
  await blank(page);
  await page.keyboard.type("x:=");
  await paste(page, { "text/plain": "1\ny:=2\nz:=3" });
  await expect(regions(page)).toHaveCount(3);
  await expect(page.locator("body")).toContainText("Pasted 2 more lines");
  await page.keyboard.press("Escape");
  await page.keyboard.press("ControlOrMeta+z");
  // one step: the line is back to what was typed before the paste
  await expect(regions(page)).toHaveCount(1);
  await expect(regions(page).first()).toContainText("x:=");
  await expect(regions(page).first()).not.toContainText("x:=1");
});

test("several lines pasted into a line of an area stay in the area, and it grows to hold them", async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), "quire-area-paste-"));
  try {
    const bundle = join(dir, "a.quire");
    mkdirSync(bundle);
    const doc = {
      format: "quire/1",
      regions: [
        {
          id: "ar",
          kind: "area",
          at: [0, 0],
          height: 72,
          title: "Loads",
          regions: [{ id: "in", kind: "math", at: [18, 27], expr: "p := 1" }],
        },
        { id: "after", kind: "math", at: [0, 90], expr: "last := 9" },
      ],
    };
    writeFileSync(join(bundle, "document.json"), JSON.stringify(doc));
    await classicMath(page);
    await page.goto(`/?open=${encodeURIComponent(bundle)}`);
    const after = page.locator('[data-region="after"]');
    const y0 = (await after.boundingBox())!.y;
    await page.locator('[data-region="in"]').dblclick();
    await page.keyboard.press("ControlOrMeta+a");
    await paste(page, { "text/plain": "p := 1\nq := 2\nr := 3\ns := 4" });
    await expect(page.locator("body")).toContainText("Pasted 3 more lines");
    type R = { id: string; at: [number, number]; height?: number; expr?: string; regions?: R[] };
    const top = () =>
      page.evaluate(() => {
        const q = (window as unknown as { __quire: { state: { doc: { regions: unknown[] } } } }).__quire;
        return JSON.parse(JSON.stringify(q.state.doc.regions));
      }) as Promise<R[]>;
    const now = await top();
    expect(now.map((r) => r.id)).toEqual(["ar", "after"]);
    expect(now[0].regions!.map((r) => r.expr?.replaceAll(" ", ""))).toEqual(["p:=1", "q:=2", "r:=3", "s:=4"]);
    expect(now[0].height!).toBeGreaterThan(Math.max(...now[0].regions!.map((r) => r.at[1])));
    expect((await after.boundingBox())!.y).toBeGreaterThan(y0);
    // one undo step takes back the lines, the area's size and the place of what follows
    await page.keyboard.press("Escape");
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(async () => (await top())[0]).toMatchObject({ height: 72 });
    expect((await top())[1].at).toEqual([0, 90]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("U5: repeated pastes cascade and land in view", async ({ page }) => {
  await blank(page);
  await typeLines(page, "a:=2");
  await page.keyboard.press("ControlOrMeta+a");
  const data = await copied(page);
  await page.keyboard.press("Escape");
  await page.mouse.click(1, 1);
  await page.keyboard.press("Escape");
  const viewport = page.locator(".viewport");
  await paste(page, data);
  await paste(page, data);
  await expect(regions(page)).toHaveCount(3);
  const vb = (await viewport.boundingBox())!;
  const boxes = await Promise.all([1, 2].map(async (i) => (await regions(page).nth(i).boundingBox())!));
  for (const b of boxes) {
    expect(b.x).toBeGreaterThanOrEqual(vb.x);
    expect(b.y).toBeGreaterThanOrEqual(vb.y);
    expect(b.x).toBeLessThan(vb.x + vb.width);
  }
  expect(boxes[0].x !== boxes[1].x || boxes[0].y !== boxes[1].y).toBe(true);
});

test("U6: pasting a table is one undo step", async ({ page }) => {
  await blank(page);
  await paste(page, { "text/plain": "a\tb\n1\t2" });
  await expect(page.locator(".region.table")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.locator(".region.table")).toHaveCount(0);
});

test("U7: cells copied in Quire keep their meaning when pasted lower", async ({ page }) => {
  await blank(page);
  await paste(page, { "text/plain": "1\t2\n=A1*2\t=B1*2\nx\ty" });
  const wrap = page.locator(".region .sheet-wrap");
  await expect(page.locator(".region.table")).toHaveCount(1);
  await expect(wrap).toBeFocused();
  // select A2:B2 and copy
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Shift+ArrowRight");
  const data = await copied(page);
  expect(data["application/x-quire-cells"]).toBeTruthy();
  expect(data["text/html"]).toContain("<table>");
  await page.keyboard.press("ArrowDown");
  await paste(page, data);
  await expect(page.locator(".sheet-raw")).toHaveText("=A2*2");
  await page.keyboard.press("ArrowRight");
  await expect(page.locator(".sheet-raw")).toHaveText("=B2*2");
});

test("U8: Home, End, Page keys and Ctrl+arrows move around a table", async ({ page }) => {
  await blank(page);
  await page.keyboard.press("ControlOrMeta+Alt+t");
  await expect(page.locator(".region.editing .sheet-wrap")).toBeFocused();
  const ref = page.locator(".sheet-ref");
  await page.keyboard.press("End");
  await expect(ref).toHaveText("C1");
  await page.keyboard.press("Home");
  await expect(ref).toHaveText("A1");
  await page.keyboard.press("ControlOrMeta+End");
  await expect(ref).toHaveText("C4");
  await page.keyboard.press("ControlOrMeta+Home");
  await expect(ref).toHaveText("A1");
  await page.keyboard.press("ControlOrMeta+ArrowDown");
  await expect(ref).toHaveText("A4");
  await page.keyboard.press("PageUp");
  await expect(ref).toHaveText("A1");
  await page.keyboard.press("Shift+End");
  await expect(ref).toHaveText("A1:C1");
});
