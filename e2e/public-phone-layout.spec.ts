import { expect, test } from "@playwright/test";

for (const width of [360, 390, 430]) {
  test.describe(`Public pages at ${width}px`, () => {
    test.use({ viewport: { width, height: 800 } });

    for (const city of ["bangkok", "singapore", "tokyo"]) {
      test(`paying in ${city} keeps source URLs inside the article`, async ({ page }) => {
        await page.goto(`/blog/paying-in-${city}`);
        const sources = page.locator("article li").filter({ hasText: /^https:\/\// });
        await expect(sources.first()).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
        // Hiding page overflow must not turn a clipped URL into a pass.
        expect(await sources.evaluateAll(items => items.filter(item => item.scrollWidth > item.clientWidth)
          .map(item => item.textContent))).toEqual([]);
      });
    }

    test("pace buttons and spot navigation have a 44px tap area", async ({ page }) => {
      for (const [path, selector] of [
        ["/templates", '[aria-label="Travel pace"] button'],
        ["/spots/submit", 'main a[href="/spots"]'],
      ]) {
        await page.goto(path);
        const controls = page.locator(selector);
        await expect(controls.first()).toBeVisible();
        expect(await controls.evaluateAll(items => Math.min(...items.map(item => item.getBoundingClientRect().height))))
          .toBeGreaterThanOrEqual(44);
      }
    });
  });
}
