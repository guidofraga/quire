// The interface's language (#11): Settings ▸ General ▸ Language switches the chrome without a
// reload (toolbar, context menus, the command palette, the Inspector), and back. The test browser
// is pinned to en-US (playwright.config.ts), so "System" is English here.
import { expect, type Page, test } from "./test";
import { choose } from "./select";
import { pane } from "./pane";

async function blank(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: /Blank document/ }).click();
  await page.mouse.click(700, 250);
  await page.keyboard.press("Escape");
}

async function chooseLanguage(page: Page, settings: string, language: string) {
  await page.keyboard.press("Meta+,");
  const dialog = page.getByRole("dialog", { name: settings });
  await expect(dialog).toBeVisible();
  // General, the first category: New documents ▸ Language is the documents' own
  await dialog.getByRole("tab").first().click();
  await choose(page, dialog.getByRole("combobox").first(), language);
  return dialog;
}

test("the interface switches to Portuguese and back without a reload", async ({ page }) => {
  await blank(page);
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.getByRole("button", { name: "Insert", exact: true })).toBeVisible();

  // Settings ▸ General ▸ Language: Português (Brasil); the dialog itself follows at once
  await chooseLanguage(page, "Settings", "pt-BR");
  const dialog = page.getByRole("dialog", { name: "Configurações" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("tab", { name: "Geral" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("html")).toHaveAttribute("lang", "pt-BR");

  // the toolbar
  await expect(page.getByRole("button", { name: "Inserir", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Fórmula", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Insert", exact: true })).toHaveCount(0);

  // a context menu, and its Insert submenu
  await page.mouse.click(700, 300, { button: "right" });
  const insert = page.getByRole("menuitem", { name: "Inserir", exact: true });
  await expect(insert).toBeVisible();
  await insert.hover();
  const sub = page.getByRole("menu").nth(1);
  await expect(sub).toHaveAccessibleName("Inserir");
  await expect(sub.getByRole("menuitem", { name: /^Tabela\b(?! do)/ })).toBeVisible();
  await page.getByRole("menuitem", { name: "Sumário e listas" }).hover();
  await expect(sub.getByRole("menuitem", { name: "Sumário", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);

  // the command palette: Portuguese labels, and English still finds a command
  await page.keyboard.press("Meta+k");
  const palette = page.getByRole("dialog", { name: "Paleta de comandos" });
  await expect(palette).toBeVisible();
  const search = palette.getByPlaceholder("Pesquisar comandos, variáveis e símbolos");
  await expect(search).toBeFocused();
  await search.fill("exportar pdf");
  await expect(palette.getByRole("option", { name: /Exportar como PDF/ }).first()).toBeVisible();
  await search.fill("export pdf");
  await expect(palette.getByRole("option", { name: /Exportar como PDF/ }).first()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(palette).toHaveCount(0);

  // the Document settings dialog
  await page.keyboard.press("Alt+Meta+,");
  const docDialog = page.getByRole("dialog", { name: "Configurações do documento", exact: true });
  await expect(docDialog).toBeVisible();
  await expect(docDialog.getByRole("tab", { name: "Propriedades", exact: true })).toBeVisible();
  await pane(docDialog, "Resultados");
  await expect(docDialog.getByRole("tabpanel", { name: "Resultados" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(docDialog).toHaveCount(0);

  // and back to English
  await chooseLanguage(page, "Configurações", "en");
  await expect(page.getByRole("dialog", { name: "Settings" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.getByRole("button", { name: "Insert", exact: true })).toBeVisible();
  await page.keyboard.press("Alt+Meta+,");
  const docEn = page.getByRole("dialog", { name: "Document settings", exact: true });
  await expect(docEn).toBeVisible();
  await expect(docEn.getByRole("tabpanel", { name: "Results" })).toBeVisible();
});

test("the choice is kept across a reload, and System follows the browser's language", async ({ page }) => {
  await blank(page);
  await chooseLanguage(page, "Settings", "pt-BR");
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(page.getByRole("button", { name: "Documento em branco" })).toBeVisible();
  await chooseLanguage(page, "Configurações", "system");
  // System (English): the browser here says en-US
  await expect(page.getByRole("dialog", { name: "Settings" })).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Settings" }).getByRole("combobox").first()).toHaveText(
    "System (English)",
  );
});

test.describe("a Portuguese browser", () => {
  test.use({ locale: "pt-BR" });
  test("opens in Portuguese when the language is System", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("button", { name: "Documento em branco" })).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", "pt-BR");
  });
});

test("the engine's errors follow the interface's language", async ({ page }) => {
  await blank(page);
  await page.mouse.click(300, 200);
  await page.keyboard.type("a := 1 m + 2 N");
  await page.keyboard.press("Escape");
  const error = page.locator(".err-text").first();
  await expect(error).toHaveText("cannot add a length (m) and a force (N)");

  await chooseLanguage(page, "Settings", "pt-BR");
  await page.keyboard.press("Escape");
  await expect(error).toHaveText("não é possível somar um comprimento (m) e uma força (N)");

  await chooseLanguage(page, "Configurações", "es");
  await page.keyboard.press("Escape");
  await expect(error).toHaveText("no se puede sumar una longitud (m) y una fuerza (N)");
});
