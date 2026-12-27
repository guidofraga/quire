// The categories of the settings dialogs (Panes.tsx): Settings, Document settings, Page setup.
import type { Locator, Page } from "@playwright/test";

/** Shows one category of an open settings dialog. */
export async function pane(dialog: Locator | Page, name: string) {
  await dialog.getByRole("tab", { name, exact: true }).click();
}
