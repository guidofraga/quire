// Tall tables and text split across pages in the page view, on screen and in print (#10).
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "./test";
import { idle } from "./idle";

// page sheets only: a spreadsheet table is a <table class="sheet"> too
const sheet = (page: Page, k: number) => page.locator("div.sheet").nth(k);

let dir = "";
test.afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = "";
});

/** Open a document written for the test, in the page view. */
async function openDoc(page: Page, regions: unknown[]) {
  dir = mkdtempSync(join(tmpdir(), "quire-split-e2e-"));
  const doc = join(dir, "split.quire");
  mkdirSync(doc);
  await page.setViewportSize({ width: 1280, height: 1400 });
  writeFileSync(join(doc, "document.json"), JSON.stringify({ format: "quire/1", page: { view: "pages" }, regions }));
  await page.goto(`/?open=${encodeURIComponent(doc)}`);
}

const ROWS = 120;
const table = {
  id: "t",
  kind: "table",
  at: [0, 54],
  header: { row: true },
  rows: [["Item", "Load", "Note"], ...Array.from({ length: ROWS }, (_, i) => [`r${i + 1}`, `${(i + 1) * 3}`, "ok"])],
};

/** Every row label drawn on a sheet, by sheet, and whatever is drawn outside a sheet's content area. */
function placement() {
  const out: { pages: string[][]; outside: string[]; header: boolean[] } = { pages: [], outside: [], header: [] };
  for (const s of document.querySelectorAll<HTMLElement>("div.sheet")) {
    const box = s.querySelector(".content-box")?.getBoundingClientRect() ?? s.getBoundingClientRect();
    const labels: string[] = [];
    for (const td of s.querySelectorAll<HTMLElement>("td")) {
      const text = td.textContent?.trim() ?? "";
      if (!/^r\d+$/.test(text) || getComputedStyle(td).visibility === "hidden") continue;
      // drawn: not clipped away by its region's first part
      const region = td.closest<HTMLElement>(".region")!;
      const rc = td.getBoundingClientRect();
      const clip = /inset\([^ ]+ [^ ]+ ([\d.]+)px/.exec(getComputedStyle(region).clipPath);
      const shown =
        region.getBoundingClientRect().bottom - (clip ? Number(clip[1]) : 0) * (rc.height / td.offsetHeight);
      if (rc.top >= shown - 0.5) continue;
      labels.push(text);
      if (rc.top < box.top - 1 || rc.bottom > box.bottom + 1) out.outside.push(text);
    }
    out.pages.push(labels);
    out.header.push(
      [...s.querySelectorAll<HTMLElement>("tr")].some(
        (tr) => tr.textContent?.startsWith("Item") && getComputedStyle(tr).visibility !== "hidden",
      ),
    );
  }
  return out;
}

test("a tall table splits across pages, its header row repeated on each, on screen and in print", async ({ page }) => {
  await openDoc(page, [{ id: "a", kind: "math", at: [0, 0], expr: "a:=1" }, table]);
  await expect(sheet(page, 1).locator('[data-part-of="t"]')).toBeVisible();
  const header = sheet(page, 1).locator('[data-part-of="t"] tr.repeat');
  await expect(header).toContainText("Item");
  await expect(header).toBeVisible();

  const check = (p: ReturnType<typeof placement>) => {
    // every row once, in order, on the paper
    expect(p.pages.flat()).toEqual(Array.from({ length: ROWS }, (_, i) => `r${i + 1}`));
    expect(p.outside).toEqual([]);
    expect(p.pages.filter((labels) => labels.length).length).toBeGreaterThan(1);
    // the header row on the first page and every page the table goes on to
    p.pages.forEach((labels, k) => labels.length && expect(p.header[k], `header on page ${k + 1}`).toBe(true));
  };
  check(await page.evaluate(placement));

  // print and PDF export draw the page view: the same split, measured when the print dialog opens
  await page.evaluate((fn) => {
    const w = window as unknown as Record<string, unknown>;
    w.print = () => (w.__printed = new Function(`return (${fn})()`)());
  }, placement.toString());
  await page.evaluate(() =>
    (window as unknown as { __quire: { runCommand: (id: string) => void } }).__quire.runCommand("export_pdf"),
  );
  await expect.poll(() => page.evaluate(() => !!(window as unknown as Record<string, unknown>).__printed)).toBe(true);
  const printed = (await page.evaluate(() => (window as unknown as Record<string, unknown>).__printed)) as ReturnType<
    typeof placement
  >;
  check(printed);
  expect(printed.header[1]).toBe(true);
  // without a caption there is no "continued" line
  await expect(page.locator(".caption-cont")).toHaveCount(0);
});

/** The "continued" lines drawn on each sheet, and whether each sits above its part's repeated header row. */
function continued() {
  return [...document.querySelectorAll<HTMLElement>("div.sheet")].map((s) => {
    const line = s.querySelector<HTMLElement>(".caption-cont");
    const head = s.querySelector<HTMLElement>("tr.repeat");
    return {
      text: line?.textContent ?? null,
      above: !!line && !!head && line.getBoundingClientRect().bottom <= head.getBoundingClientRect().top + 0.5,
    };
  });
}

test("a captioned table says it is continued on the pages it runs on to, on screen and in print", async ({ page }) => {
  await openDoc(page, [
    { id: "a", kind: "math", at: [0, 0], expr: "a:=1" },
    { ...table, caption: { text: "Loads on the beam" } },
  ]);
  await expect(sheet(page, 1).locator(".caption-cont")).toHaveText("Table 1 (continued)");
  await expect(sheet(page, 0).locator(".caption-cont")).toHaveCount(0);
  const onScreen = await page.evaluate(continued);
  onScreen.slice(1).forEach((c, k) => {
    if (c.text) expect(c.above, `above the header row on page ${k + 2}`).toBe(true);
  });
  // the rows still fit their pages, the line taken into account
  const rows = await page.evaluate(placement);
  expect(rows.outside).toEqual([]);
  expect(rows.pages.flat()).toEqual(Array.from({ length: ROWS }, (_, i) => `r${i + 1}`));
  // the full caption once, under the table's last part
  await expect(page.locator(".caption:not(.caption-cont)").filter({ visible: true })).toHaveCount(1);

  await page.evaluate((fn) => {
    const w = window as unknown as Record<string, unknown>;
    w.print = () => (w.__printed = new Function(`return (${fn})()`)());
  }, `() => ({ rows: (${placement.toString()})(), cont: (${continued.toString()})() })`);
  await page.evaluate(() =>
    (window as unknown as { __quire: { runCommand: (id: string) => void } }).__quire.runCommand("export_pdf"),
  );
  await expect.poll(() => page.evaluate(() => !!(window as unknown as Record<string, unknown>).__printed)).toBe(true);
  const printed = (await page.evaluate(() => (window as unknown as Record<string, unknown>).__printed)) as {
    rows: ReturnType<typeof placement>;
    cont: ReturnType<typeof continued>;
  };
  expect(printed.rows.outside).toEqual([]);
  expect(printed.cont[0].text).toBeNull();
  expect(printed.cont[1]).toEqual({ text: "Table 1 (continued)", above: true });
});

test("a cell of a split table edits in place on its later page", async ({ page }) => {
  await openDoc(page, [table]);
  // a row on the second page
  const row = sheet(page, 1)
    .locator('[data-part-of="t"] tr')
    // while the table is edited, a cell also reads its name to screen readers ("A60 r60")
    .filter({ has: page.locator("td").filter({ hasText: /(^| )r60$/ }) });
  await expect(row).toBeVisible();
  // the cell beside it, "180"
  const value = row.locator("td").nth(1);
  await expect(value).toHaveText("180");
  await value.dblclick();
  await page.keyboard.type("999");
  await page.keyboard.press("Enter");
  // typed into that cell, on that page: once, with the table still split
  await expect(value).toHaveText(/(^| )999$/);
  await expect(
    page
      .locator("td")
      .filter({ hasText: /(^| )999$/ })
      .filter({ visible: true }),
  ).toHaveCount(1);
  // the next row's cell is the active one now, on the same page
  await expect(sheet(page, 1).locator('[data-part-of="t"] td.active')).toHaveText(/(^| )183$/);
});

test("split text edits in place on its later page, the caret moving across the break (#206)", async ({ page }) => {
  const paragraphs = Array.from({ length: 80 }, (_, i) => `Paragraph ${i + 1} ends here.`).join("\n\n");
  await openDoc(page, [{ id: "x", kind: "text", at: [0, 0], text: paragraphs }]);
  const later = sheet(page, 1).locator('[data-part-of="x"]');
  const line = later.locator("p").filter({ hasText: /^Paragraph 70 ends here\.$/ });
  await expect(line).toBeVisible();
  // a double-click on page 2, at the start of a line, opens the editor with the caret there;
  // the text stays split
  const box = (await line.boundingBox())!;
  await line.dblclick({ position: { x: 1, y: box.height / 2 } });
  await expect(page.locator('[data-region="x"] .ProseMirror')).toBeFocused();
  await expect(later.locator(".part-mirror")).toBeVisible();
  await page.keyboard.type("Typed: ");
  // drawn there as it is typed, in that paragraph
  await expect(later.locator("p").filter({ hasText: /^Typed: Paragraph 70 ends here\.$/ })).toBeVisible();
  // up from the first line of page 2 goes on to the last line of page 1
  const first = (await later.locator(".part-window").boundingBox())!;
  await page.mouse.click(first.x + 1, first.y + 6);
  await page.keyboard.press("ArrowUp");
  await page.keyboard.type("Above: ");
  const above = page.locator('[data-region="x"] .ProseMirror p').filter({ hasText: /^Above: / });
  await expect(above).toHaveCount(1);
  expect((await above.boundingBox())!.y).toBeLessThan((await sheet(page, 1).boundingBox())!.y);
  // a drag from page 1 onto page 2 selects across the break, up to where it ends
  const from = (await above.boundingBox())!;
  const to = (await later
    .locator("p")
    .filter({ hasText: /^Typed: / })
    .boundingBox())!;
  await page.mouse.move(from.x + 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + 30, to.y + to.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect
    .poll(() => page.evaluate(() => getSelection()!.toString()))
    .toMatch(/^Above: [\s\S]*Paragraph 69 ends here\.\s+Ty[\w:]*$/);
  await expect(later.locator(".mirror-selection").first()).toBeVisible();
  // left, the text keeps its paragraphs apart
  await page.keyboard.press("Escape");
  await expect(later).toContainText("Typed: Paragraph 70 ends here.");
  await expect(page.locator('[data-region="x"] p')).toHaveCount(80);
});

const sentences = Array.from(
  { length: 240 },
  (_, i) => `Sentence ${i + 1} of one long paragraph, written to wrap over many lines.`,
).join(" ");

/** Lines of the text region `id`: those drawn on each part, and those a part's edge cuts through. */
function lines(id: string) {
  const rects = (root: Element) => {
    const range = document.createRange();
    const out: DOMRect[] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      range.selectNodeContents(n);
      for (const rc of range.getClientRects()) if (rc.height) out.push(rc);
    }
    return out;
  };
  const primary = document.querySelector(`[data-region="${id}"]`)!;
  const box = primary.getBoundingClientRect();
  const z = box.height / (primary as HTMLElement).offsetHeight;
  const clip = /inset\([^ ]+ [^ ]+ ([\d.]+)px/.exec(getComputedStyle(primary).clipPath);
  const windows: [Element, number, number][] = [[primary, box.top, box.bottom - (clip ? Number(clip[1]) : 0) * z]];
  for (const w of document.querySelectorAll(`[data-part-of="${id}"] .part-window`)) {
    const rc = w.getBoundingClientRect();
    windows.push([w, rc.top, rc.bottom]);
  }
  const all = new Set(rects(primary).map((r) => Math.round(r.top - box.top)));
  // how the text breaks into lines: where each line ends, from the left of its text
  const shape = (root: Element) => {
    const left = root.getBoundingClientRect().left;
    const all = rects(root);
    return all.map((r) => `${Math.round(r.top - all[0].top)}:${Math.round(r.right - left)}`);
  };
  const ownShape = shape(primary.querySelector(".text-body")!);
  const sameLines = [...document.querySelectorAll(`[data-part-of="${id}"] .text-body`)].every(
    (t) => shape(t).join() === ownShape.join(),
  );
  let drawn = 0;
  const cut: string[] = [];
  for (const [root, top, bottom] of windows) {
    const tops = new Set<number>();
    for (const r of rects(root)) {
      if (r.bottom <= top + 1.1 || r.top >= bottom - 1.1) continue;
      // the font's box is taller than the line, by up to 1 px a side in Chromium, with nothing drawn there
      if (r.top < top - 1.1 || r.bottom > bottom + 1.1) cut.push(`${Math.round(r.top)}..${Math.round(r.bottom)}`);
      tops.add(Math.round(r.top));
    }
    drawn += tops.size;
  }
  return { lines: all.size, drawn, cut, parts: windows.length, sameLines };
}

test("a tall text region splits between two lines", async ({ page }) => {
  await openDoc(page, [{ id: "x", kind: "text", at: [0, 0], text: sentences }]);
  await expect(sheet(page, 1).locator('[data-part-of="x"]')).toBeVisible();
  await expect(sheet(page, 1).locator('[data-part-of="x"]')).toContainText("Sentence 240");
  const seen = await page.evaluate(lines, "x");
  expect(seen.parts).toBeGreaterThan(1);
  // no line cut through, and every line drawn once
  expect(seen.cut).toEqual([]);
  expect(seen.drawn).toBe(seen.lines);
  // and each later part breaks the text into the same lines as the first
  expect(seen.sameLines).toBe(true);
});

/** How many lines of the text region `id` each of its parts draws, first part first, and in all. */
function linesPerPart(id: string) {
  const count = (root: Element, top: number, bottom: number) => {
    const range = document.createRange();
    range.selectNodeContents(root);
    const mid = (r: DOMRect) => (r.top + r.bottom) / 2;
    const tops = [...range.getClientRects()]
      .filter((r) => r.height && mid(r) > top && mid(r) < bottom)
      .map((r) => r.top)
      .sort((a, b) => a - b);
    // the pieces of one line start within a few px of each other
    return tops.filter((t, i) => i === 0 || t - tops[i - 1] > 3).length;
  };
  const primary = document.querySelector<HTMLElement>(`[data-region="${id}"]`)!;
  const box = primary.getBoundingClientRect();
  const z = box.height / primary.offsetHeight;
  const clip = /inset\([^ ]+ [^ ]+ ([\d.]+)px/.exec(getComputedStyle(primary).clipPath);
  const parts = [count(primary.querySelector(".text-body")!, box.top, box.bottom - (clip ? Number(clip[1]) : 0) * z)];
  for (const w of document.querySelectorAll(`[data-part-of="${id}"] .part-window`)) {
    const rc = w.getBoundingClientRect();
    parts.push(count(w.querySelector(".text-body")!, rc.top, rc.bottom));
  }
  return { parts, total: count(primary.querySelector(".text-body")!, -Infinity, Infinity) };
}

test("text shorter than a page splits at a page's foot with two lines or more on each side (#10)", async ({ page }) => {
  const text = sentences.split(" Sentence 71 ")[0];
  // its height and lines on this machine, then placed so that all but its last line would fit on page 1
  await openDoc(page, [{ id: "m", kind: "text", at: [0, 0], text }]);
  await expect(page.locator('[data-region="m"]')).toContainText("Sentence 70");
  const measure = () =>
    page.evaluate(async () => {
      // once the document's fonts are in: the text wraps differently before
      await document.fonts.ready;
      const el = document.querySelector<HTMLElement>('[data-region="m"]')!;
      const range = document.createRange();
      range.selectNodeContents(el.querySelector(".text-body")!);
      const lines = new Set([...range.getClientRects()].filter((r) => r.height).map((r) => Math.round(r.top))).size;
      return { h: el.offsetHeight, lines, H: document.querySelector<HTMLElement>(".content-box")!.offsetHeight };
    });
  await idle(page);
  await page.evaluate(() => document.fonts.load("16px 'Quire Text'"));
  // the same twice in a row: settled
  let m = await measure();
  await expect
    .poll(
      async () => {
        const [before, now] = [m, await measure()];
        m = now;
        return now.h === before.h && now.lines === before.lines;
      },
      { intervals: [400] },
    )
    .toBe(true);
  rmSync(dir, { recursive: true, force: true });
  const y = Math.floor((m.H - m.h + (m.h / m.lines) * 0.6) / 9) * 9;
  await openDoc(page, [{ id: "x", kind: "text", at: [0, y], text }]);
  await expect(sheet(page, 1).locator('[data-part-of="x"]')).toBeVisible();
  // the second part is drawn a moment after the first, once the text is measured with its fonts
  await expect.poll(async () => (await page.evaluate(linesPerPart, "x")).parts.length).toBe(2);
  const { parts, total } = await page.evaluate(linesPerPart, "x");
  // every line once; the next page gets two (or a few more, if the measurement above was a
  // little off), never the lone last one
  expect(parts[0] + parts[1]).toBe(total);
  expect(parts[1]).toBeGreaterThanOrEqual(2);
  expect(parts[1]).toBeLessThan(6);
  // and it stays split: the first part on page 1
  await expect(sheet(page, 0).locator('[data-region="x"]')).toBeVisible();
});
