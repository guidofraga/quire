// End to end: the built-in templates, from the Welcome screen and the Templates dialog.
import { idle } from "./idle";
import { expect, type Page, test } from "./test";

/** Each built-in template, and what its status bar says about its checks (none for a note). */
const BUILTIN: [string, string | null][] = [
  ["Calculation report", "✓ 1 check"],
  ["Projectile motion", null],
  ["Calculus and symbolic maths", null],
  ["Simply supported beam", "✗ 1 of 8 failing"],
  ["Load combinations", "✓ 1 check"],
  ["RC section in bending", "✓ 6 checks"],
  ["Bolted connection", "✗ 1 of 9 failing"],
  ["Lab report: linear fit", "✓ 2 checks"],
  ["RC filter and divider", "✓ 4 checks"],
  ["Pad footing", "✓ 4 checks"],
  ["Pipe flow head loss", "✓ 3 checks"],
];

async function allTemplates(page: Page) {
  await page.goto("/");
  const welcome = page.getByRole("dialog", { name: "Welcome to Quire" });
  await expect(welcome).toBeVisible();
  await welcome.getByRole("button", { name: /All templates/ }).click();
  const dialog = page.getByRole("dialog", { name: "New from template" });
  await expect(dialog).toBeVisible();
  return dialog;
}

test("the Welcome screen lists a few templates and reaches the rest", async ({ page }) => {
  await page.goto("/");
  const welcome = page.getByRole("dialog", { name: "Welcome to Quire" });
  // one per audience, not a page of structural steel
  for (const name of ["Simply supported beam", "Projectile motion", "Lab report", "RC filter"])
    await expect(welcome.getByRole("button", { name: new RegExp(name) })).toBeVisible();
  for (const name of ["Calculation report", "Bolted connection", "Pipe flow head loss"])
    await expect(welcome.getByRole("button", { name: new RegExp(name) })).toHaveCount(0);
  const dialog = await allTemplates(page);
  for (const [name] of BUILTIN) await expect(dialog.getByRole("button", { name: new RegExp(name) })).toBeVisible();
  // in sections, by audience
  await expect(dialog.getByRole("heading", { name: "General and study" })).toBeVisible();
  await expect(dialog.getByRole("heading", { name: "Structural engineering" })).toBeVisible();
});

test("the full list shows each template's first page, and Esc goes back to the Welcome screen", async ({ page }) => {
  const dialog = await allTemplates(page);
  // a page in miniature beside every built-in template, as on the Welcome screen
  await expect(dialog.locator(".template-card svg.welcome-thumb")).toHaveCount(BUILTIN.length);
  await expect(dialog.locator(".welcome-thumb .t-title").first()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("dialog", { name: "Welcome to Quire" })).toBeVisible();
});

for (const [name, checks] of BUILTIN) {
  test(`the ${name} template opens with no errors and its checks as expected`, async ({ page }) => {
    const dialog = await allTemplates(page);
    await dialog.getByRole("button", { name: new RegExp(name) }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator(".region.math").first()).toBeVisible();
    if (checks) await expect(page.getByRole("button", { name: checks, exact: true })).toBeVisible();
    else await expect(page.locator(".toolbar .checks-pill")).toHaveCount(0);
    await expect(page.locator(".toolbar .errors")).toHaveCount(0);
    await expect(page.locator(".region.error, .inline-error")).toHaveCount(0);
  });
}

/** Pairs of regions that lie over each other, and regions past the text's right edge. */
const collisions = (page: Page) =>
  page.evaluate(() => {
    const boxes = [...document.querySelectorAll<HTMLElement>(".region[data-region]")].map((el) => {
      const sheet = el.closest(".sheet")?.getBoundingClientRect();
      return {
        id: el.dataset.region ?? "",
        box: el.getBoundingClientRect(),
        edge: sheet ? sheet.right - 76 : Infinity,
      };
    });
    const out = boxes.filter((b) => b.box.right > b.edge + 16).map((b) => `${b.id} past the margin`);
    boxes.forEach((a, i) => {
      for (const b of boxes.slice(i + 1)) {
        const w = Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left);
        const h = Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top);
        if (w > 1 && h > 1) out.push(`${a.id} over ${b.id}`);
      }
    });
    return out;
  });

// longer words than in English, in the same places
for (const [lang, all] of [
  ["pt-BR", "Todos os modelos"],
  ["es", "Todas las plantillas"],
])
  for (const part of [0, 1, 2])
    test(`the templates in ${lang} have room for their words, ${part + 1} of 3`, async ({ page, browserName }) => {
      test.skip(browserName !== "webkit", "the same fonts and words: one browser is enough");
      await page.addInitScript((uiLang) => localStorage.setItem("quire.prefs", JSON.stringify({ uiLang })), lang);
      for (let i = part; i < BUILTIN.length; i += 3) {
        await page.goto("/");
        await page.getByRole("button", { name: new RegExp(all) }).click();
        await page.locator(".template-card:has(svg.welcome-thumb)").nth(i).click();
        await expect(page.locator(".region.math").first()).toBeVisible();
        await idle(page);
        await page.evaluate(() => document.fonts.ready.then(() => new Promise((r) => setTimeout(r, 400))));
        expect.soft(await collisions(page), `template ${i + 1}`).toEqual([]);
        await expect(page.locator(".region.error, .inline-error")).toHaveCount(0);
      }
    });

test("your name and company go into a template, and its words can be found without accents", async ({ page }) => {
  await page.addInitScript(() =>
    localStorage.setItem(
      "quire.prefs",
      JSON.stringify({ uiLang: "pt-BR", author: "Ana Souza", company: "Pontes Ltda." }),
    ),
  );
  await page.goto("/");
  await page.getByRole("button", { name: /Viga biapoiada/ }).click();
  await expect(page.locator(".region.table").first()).toContainText("Ana Souza");
  await expect(page.locator(".sheet").first()).toContainText("Pontes Ltda.");
  // ⌘K, without the accents
  await page.keyboard.press("Meta+k");
  await page.keyboard.type("configuracoes");
  await expect(page.getByRole("option", { name: /Configurações…/ })).toBeVisible();
  await page.keyboard.press("Escape");
  // the help is searched the same way
  await page.keyboard.press("F1");
  const help = page.getByRole("dialog", { name: "Ajuda do Quire" });
  await help.getByRole("searchbox").fill("funcoes ajuste unidades");
  await expect(help.locator("tr")).toHaveCount(1);
  // a slider is told twice: \slider as it is typed, and the Insert menu
  for (const [word, rows] of [
    ["minimizar", 1],
    ["slider", 2],
    ["exportar excel", 1],
  ] as const) {
    await help.getByRole("searchbox").fill(word);
    await expect(help.locator("tr"), word).toHaveCount(rows);
  }
  await expect(help.getByRole("link", { name: "Relatar um problema" })).toBeVisible();
  await expect(help).toContainText(/Quire \d+\.\d+\.\d+/);
});
