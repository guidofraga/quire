// Wait until the app has nothing in flight (live evaluation answered, typing pause over, autosave
// written): the signal a test waits on before it checks that something did NOT happen, in place
// of a fixed sleep. The hook is in the development build the tests run against (src/idle.ts).
import type { Page } from "@playwright/test";

export const idle = (page: Page) =>
  page.evaluate(() => (window as unknown as { __quire: { idle: () => Promise<void> } }).__quire.idle());
