// The pictures of the README and the product page: real documents in the real app, in light and
// dark. Each is written to site/shots as it is, for the page, and on a backdrop, for the README
// (readme-*.png). Then site/build-images.sh makes the committed pictures of both.
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const shots = join(root, "site/shots");
const work = mkdtempSync(join(tmpdir(), "quire-pictures-"));
mkdirSync(shots, { recursive: true });

type Doc = Record<string, unknown> & { meta: Record<string, unknown>; regions: Record<string, unknown>[] };
const read = (path: string): Doc => JSON.parse(readFileSync(join(root, path), "utf8"));

/** A document as a bundle named like its title, which the window shows. */
function bundle(name: string, doc: string | Doc): string {
  const dir = join(work, `${name}.quire`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "document.json"), JSON.stringify(typeof doc === "string" ? read(doc) : doc));
  return dir;
}

const templates = "crates/quire-service/templates";
const footbridge = "docs/examples/footbridge.quire/document.json";
const docs = {
  footbridge: bundle("Footbridge girder", footbridge),
  waves: bundle("Standing waves", "docs/examples/standing-waves.quire/document.json"),
  calculus: bundle("Calculus", "docs/examples/calculus.quire/document.json"),
  projectile: bundle("Projectile motion", "docs/examples/projectile.quire/document.json"),
  beam: bundle("Steel beam", `${templates}/beam.json`),
  loads: bundle("Loads", "docs/examples/loads.quire/document.json"),
  lab: bundle("Linear fit", `${templates}/lab-report.json`),
  units: bundle("Units", "app/screenshots/scenes/units.json"),
};

/** Wait until results, plots and fonts are drawn, with nothing selected or moving. */
async function settled(page: Page) {
  await expect(page.locator(".region").first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await page.mouse.move(0, page.viewportSize()!.height - 1);
  await page.waitForTimeout(1600); // past the "Page 1 of 3" hint, which fades after 1.2 s
}

async function open(page: Page, path: string, size: [number, number], scroll = 0) {
  await page.setViewportSize({ width: size[0], height: size[1] });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/?open=${encodeURIComponent(path)}`);
  await settled(page);
  if (scroll) {
    await page.mouse.move(size[0] / 2, size[1] / 2);
    await page.mouse.wheel(0, scroll);
    await settled(page);
  }
}

/** Put pictures on the backdrop, as the README shows them. `body` is HTML; `src` holds PNGs. */
async function compose(page: Page, name: string, size: [number, number], dark: boolean, body: string) {
  const canvas = await page.context().newPage();
  await canvas.setViewportSize({ width: size[0], height: size[1] });
  await canvas.setContent(`<style>
    * { box-sizing: border-box; margin: 0 }
    body { width: ${size[0]}px; height: ${size[1]}px; overflow: hidden; position: relative;
      background: ${
        dark
          ? "linear-gradient(160deg, #1b2c68, #0a1434 70%)"
          : "linear-gradient(160deg, #cfdcff, #8fabf2 55%, #6f8fe6)"
      } }
    .grid { position: absolute; inset: 0;
      background: linear-gradient(#ffffff${dark ? "0d" : "33"} 1px, transparent 1px) 0 0 / 28px 28px,
        linear-gradient(90deg, #ffffff${dark ? "0d" : "33"} 1px, transparent 1px) 0 0 / 28px 28px }
    .window { position: absolute; border-radius: 12px; overflow: hidden;
      box-shadow: 0 0 0 1px #0a143426, 0 24px 60px -12px #0a143480 }
    .bar { display: flex; gap: 8px; align-items: center; height: 30px; padding: 0 13px;
      background: ${dark ? "#26282c" : "#f3f4f6"} }
    .bar i { width: 11px; height: 11px; border-radius: 50% }
    .sheet { position: absolute; border-radius: 3px; box-shadow: 0 24px 60px -12px #0a143499 }
    img { display: block; width: 100% }
  </style><div class="grid"></div>${body}`);
  await canvas.waitForTimeout(200);
  await canvas.screenshot({ path: join(shots, `readme-${name}${dark ? "-dark" : ""}.png`) });
  await canvas.close();
}

const data = (png: Buffer) => `data:image/png;base64,${png.toString("base64")}`;

const MARGIN = 44;
/** The window as it is, in light and dark: for the page, and on the backdrop for the README. */
async function both(page: Page, name: string) {
  const { width, height } = page.viewportSize()!;
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
    await page.waitForTimeout(400);
    const dark = scheme === "dark";
    const png = await page.screenshot({ path: join(shots, `${name}${dark ? "-dark" : ""}.png`) });
    await compose(
      page,
      name,
      [width + 2 * MARGIN, height + 30 + 2 * MARGIN],
      dark,
      `<div class="window" style="left:${MARGIN}px; top:${MARGIN}px; width:${width}px">
        <div class="bar"><i style="background:#ff5f57"></i><i style="background:#febc2e"></i><i style="background:#28c840"></i></div>
        <img src="${data(png)}"></div>`,
    );
  }
}

// a window that is read at half the README's width
const SMALL: [number, number] = [800, 600];

test("hero: a page that calculates, with its plots and checks", async ({ page }) => {
  await open(page, docs.footbridge, [1240, 800]);
  await both(page, "hero");
});

test("units: results in the units you work in, and an error that says what is wrong", async ({ page }) => {
  await open(page, docs.units, SMALL);
  await page.keyboard.press("Meta+=");
  await settled(page);
  await both(page, "units");
});

test("symbolic: calculus worked out with →", async ({ page }) => {
  await open(page, docs.calculus, SMALL, 40);
  await both(page, "symbolic");
});

test("plots: a surface that follows the numbers above it", async ({ page }) => {
  await open(page, docs.waves, SMALL, 130);
  await both(page, "plots");
});

test("tables: spreadsheet tables in the document", async ({ page }) => {
  await open(page, docs.loads, SMALL);
  await page.keyboard.press("Meta+=");
  // a cell with a formula, which its table shows above it
  await page.locator("[data-region] table td", { hasText: "9.72" }).dblclick();
  await settled(page);
  await both(page, "tables");
});

test("review: a comment on a line, and its answer", async ({ page }) => {
  const doc = read(footbridge);
  const at = { region: "loadda", date: "2026-03-02" };
  doc.meta.review = {
    comments: [
      { ...at, id: "1", by: "B. Checker", text: "Does this include the girder's own weight?" },
      { ...at, id: "2", by: "A. Engineer", text: "Yes: 1.2 kN/m of it, factored." },
    ],
  };
  await page.addInitScript(() => localStorage.setItem("quire.signer", "A. Engineer"));
  await open(page, bundle("Footbridge girder (review)", doc), SMALL);
  await page.locator('[data-region="loadda"] .comment-mark').click();
  await settled(page);
  await both(page, "review");
});

test("notebooks: a course's notes in sections", async ({ page }) => {
  const book = join(work, "Physics 101");
  const notes: [string, string, string][] = [
    ["Mechanics", "Projectile motion", docs.projectile],
    ["Mechanics", "Beams", docs.beam],
    ["Waves", "Standing waves", docs.waves],
    ["Maths review", "Stationary points", docs.calculus],
    ["Lab reports", "Linear fit", docs.lab],
  ];
  for (const [section, note, from] of notes) cpSync(from, join(book, section, `${note}.quire`), { recursive: true });
  const color = { Mechanics: "#3e63dd", Waves: "#8e4ec6", "Maths review": "#30a46c", "Lab reports": "#f76b15" };
  writeFileSync(
    join(book, ".quire-notebook.json"),
    JSON.stringify({
      order: { "": Object.keys(color) },
      style: Object.fromEntries(Object.entries(color).map(([k, c]) => [k, { color: c }])),
    }),
  );
  await page.setViewportSize({ width: 1000, height: 750 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`/?notebook=${encodeURIComponent(book)}`);
  await expect(page.getByRole("navigation", { name: "Notebook" })).toBeVisible();
  for (const section of Object.keys(color)) {
    const row = page.getByRole("treeitem", { name: `${section}, section` });
    if ((await row.getAttribute("aria-expanded")) === "false") await row.click();
  }
  await page.getByRole("treeitem", { name: "Projectile motion" }).click();
  await settled(page);
  await both(page, "notebooks");
});

// for docs/features.md and the notes of a release
const run = (page: Page, command: string) =>
  page.evaluate(
    (c) => (window as unknown as { __quire: { runCommand(c: string): void } }).__quire.runCommand(c),
    command,
  );

test("panels: a value changed in the sidebar, over the checks that follow it", async ({ page }) => {
  await open(page, docs.beam, [1000, 700]);
  const rail = page.locator(".rail");
  await rail.getByRole("button", { name: "Variables" }).click();
  await rail.getByRole("button", { name: "Checks" }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Open Below" }).click();
  await settled(page);
  await both(page, "panels");
});

test("shortcuts: every command and its keys", async ({ page }) => {
  await open(page, docs.beam, [1000, 700]);
  await page.keyboard.press("Meta+,");
  await page.getByRole("dialog").getByRole("tab", { name: "Keyboard" }).click();
  await page.locator(".rail").evaluate((el) => (el as HTMLElement).blur());
  await settled(page);
  await both(page, "shortcuts");
});

test("typing: what a line of math can become, from the keyboard", async ({ page }) => {
  const at = (x: number, y: number) => [x, y];
  const doc = {
    format: "quire/1",
    meta: { title: "Hanger" },
    page: { view: "canvas" },
    regions: [
      { id: "h", kind: "text", at: at(36, 36), text: "# Hanger" },
      { id: "n", kind: "math", at: at(36, 90), expr: "N := 85 kN" },
      { id: "f", kind: "math", at: at(36, 126), expr: "f.y := 355 MPa" },
      {
        id: "t",
        kind: "table",
        at: at(396, 90),
        name: "bars",
        header: { row: true },
        rows: [
          ["Bar", "A"],
          ["16 mm", "201 mm^2"],
          ["20 mm", "314 mm^2"],
          ["25 mm", "491 mm^2"],
        ],
      },
    ],
  };
  await open(page, bundle("Hanger", doc as unknown as Doc), SMALL);
  await page.mouse.click(130, 240);
  await page.keyboard.type("bar:\\");
  await expect(page.locator(".completion-item").first()).toBeVisible();
  await page.waitForTimeout(600);
  await both(page, "typing");
});

test("report: a cover and the pages behind it", async ({ page }) => {
  const filled = readFileSync(join(root, `${templates}/beam.json`), "utf8")
    .replaceAll("Project name", "Riverside library")
    .replaceAll("Client name", "Example Council")
    .replaceAll("YYYY-MM-DD", "2026-03-02")
    .replaceAll("Your Company", "Example Engineering")
    .replace("L:=7 m", "L:=6 m");
  const doc: Doc = JSON.parse(filled);
  // the template fails a check on purpose and says so; with the shorter span they all pass
  doc.regions = doc.regions.filter((r) => !String(r.text).includes("fails on purpose"));
  doc.meta.review = {
    revisions: [{ rev: "A", date: "2026-03-02", description: "Issued for approval", by: "A. Engineer" }],
  };
  await open(page, bundle("Simply supported steel beam", doc), [1000, 1250]);
  await run(page, "insert_cover_report");
  await page.waitForTimeout(400);
  await page.keyboard.press("Escape");
  await run(page, "zoom_reset");
  // the cover's table, filled in
  await page.evaluate(() => {
    const cover = document.querySelector("table")!;
    const values = ["Riverside library", "Example Council", "CALC-STR-002", "A. Engineer", "2026-03-02"];
    [...cover.rows].forEach((row, i) => (row.cells[1].textContent = values[i]));
  });
  // as printed: without the insertion point and the lines that show the margins and the breaks
  await page.addStyleTag({
    content:
      ".caret, .page-guides, .content-box, .pagebreak-mark, .toast, .view-pill, .toolbar { visibility: hidden !important }",
  });
  const sheets: string[] = [];
  for (let n = 0; n < 3; n++) {
    const sheet = page.locator(".pages > *").nth(n);
    await page.mouse.move(500, 600);
    await page.mouse.wheel(0, (await sheet.boundingBox())!.y - 80);
    await page.mouse.move(2, 1200);
    await page.waitForTimeout(700);
    sheets.push(data(await page.screenshot({ clip: (await sheet.boundingBox())! })));
  }
  const width = 400;
  for (const dark of [false, true])
    await compose(
      page,
      "report",
      [1328, 660],
      dark,
      sheets
        .map(
          (src, n) =>
            `<img class="sheet" style="left:${36 + n * (width + 28)}px; top:${47}px; width:${width}px" src="${src}">`,
        )
        .join(""),
    );
});

test("social: the card a link to the page shows", async ({ page }) => {
  await open(page, docs.footbridge, [1240, 800]);
  const app = data(await page.screenshot());
  const icon = data(readFileSync(join(root, "site/img/icon-256.png")));
  await page.setViewportSize({ width: 1200, height: 630 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await compose(
    page,
    "social",
    [1200, 630],
    true,
    `<div style="position:absolute; left:64px; top:150px; width:400px; color:#fff; font-family:'STIX Two Text', Georgia, serif">
      <img src="${icon}" style="width:72px; margin-bottom:28px">
      <div style="font-size:66px; line-height:1.04; letter-spacing:-1px">Calculations you can read.</div>
      <div style="font:24px/1.4 -apple-system, sans-serif; color:#b9c6f5; margin-top:24px">Live maths with units, on pages you can print.</div>
    </div>
    <div class="window" style="left:500px; top:72px; width:900px"><img src="${app}"></div>`,
  );
});
