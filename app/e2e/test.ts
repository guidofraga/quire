// The `test` every spec uses: Playwright's, with a `page.goto` that comes back once the app has
// settled (the first document open, evaluated and measured), not only once its scripts are in.
// Tests that measured or clicked straight after the load did it in the middle of that, and failed
// now and then on a busy machine.
import { test as base } from "@playwright/test";
import { idle } from "./idle";

export { expect, type Locator, type Page } from "@playwright/test";

/** A page that holds an answer back on purpose never settles: go on after this long (ms). */
const PATIENCE = 2000;

export const test = base.extend({
  page: async ({ page }, use) => {
    const load = page.goto.bind(page);
    page.goto = async (url, options) => {
      const response = await load(url, options);
      let timer: NodeJS.Timeout | undefined;
      const patience = new Promise<void>((done) => (timer = setTimeout(done, PATIENCE)));
      await Promise.race([idle(page).catch(() => {}), patience]);
      clearTimeout(timer);
      return response;
    };
    await use(page);
  },
});
