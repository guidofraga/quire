import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "./test";

// WebKit left out a bar thinner than a pixel, by where it fell between two (a screen that isn't Retina)
test.use({ deviceScaleFactor: 1 });

test("a fraction's bar shows wherever its line falls, at any zoom", async ({ page }) => {
  // a small size, and tops that fall all over the pixel
  const regions = Array.from({ length: 12 }, (_, i) => ({
    id: `r${i}`,
    kind: "math",
    at: [40, 40 + i * 40 + i / 12],
    expr: "7/2",
    style: { size: 8 },
  }));
  const dir = mkdtempSync(join(tmpdir(), "quire-bars-e2e-"));
  const doc = join(dir, "bars.quire");
  mkdirSync(doc);
  writeFileSync(join(doc, "document.json"), JSON.stringify({ format: "quire/1", page: { view: "canvas" }, regions }));
  await page.goto(`/?open=${encodeURIComponent(doc)}`);
  await expect(page.locator(".region.math mfrac")).toHaveCount(12);
  for (const zoom of ["zoom_reset", "zoom_out", "zoom_out", "zoom_out"]) {
    await page.evaluate((id) => (window as any).__quire.runCommand(id), zoom);
    // only the bar is ink between the numerator and the denominator
    const bars = await page.evaluate(() =>
      [...document.querySelectorAll(".region.math mfrac")].map((f) => {
        const [above, under] = [...f.children].map((c) => c.getBoundingClientRect());
        const all = f.getBoundingClientRect();
        return { x: all.x + all.width / 2, y: above.bottom - 1, height: under.top - above.bottom + 2 };
      }),
    );
    const png = (await page.screenshot({ animations: "disabled" })).toString("base64");
    const ink = await page.evaluate(
      async ({ png, bars }) => {
        const image = new Image();
        image.src = `data:image/png;base64,${png}`;
        await image.decode();
        const canvas = document.createElement("canvas");
        [canvas.width, canvas.height] = [image.width, image.height];
        const context = canvas.getContext("2d")!;
        context.drawImage(image, 0, 0);
        return bars.map(({ x, y, height }) => {
          const { data } = context.getImageData(Math.round(x), Math.round(y), 1, Math.ceil(height));
          return Math.min(...data.filter((_, i) => i % 4 === 0));
        });
      },
      { png, bars },
    );
    for (const darkest of ink) expect(darkest, `${zoom}: ${ink}`).toBeLessThan(200);
  }
  rmSync(dir, { recursive: true, force: true });
});
