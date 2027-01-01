import { readFile } from "node:fs/promises";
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

test("the spot action sits inside the bar above the phone safe area", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 664 });
  // Use the built stylesheet and real nav without requiring a live spot or chat service.
  await page.goto("/templates");
  const nav = page.locator("nav[data-app-chrome]");
  await expect(nav).toBeVisible();
  // The desktop test runner can reserve a scrollbar gutter. Use the unbroken bar as the reference.
  const rightEdge = await nav.evaluate(bar => bar.getBoundingClientRect().right);

  const fixture = await readFile("scripts/fixtures/spot-critical.html", "utf8");
  await page.evaluate(html => {
    const doc = new DOMParser().parseFromString(html, "text/html");
    document.querySelector("main")!.append(doc.querySelector(".spot-nav-slot")!);
  }, fixture);
  const action = page.getByTestId("spot-chat-open");
  await expect(action).toBeVisible();
  const geometry = await action.evaluate((button, right) => {
    const bar = document.querySelector("nav[data-app-chrome]")!;
    const lastLink = bar.querySelector("a:last-child")!.getBoundingClientRect();
    const rect = button.getBoundingClientRect();
    const safe = parseFloat(getComputedStyle(bar).paddingBottom);
    return {
      size: [rect.width, rect.height],
      gaps: [rect.top - bar.getBoundingClientRect().top, right - rect.right,
        innerHeight - safe - rect.bottom, rect.left - lastLink.right],
      radius: getComputedStyle(button).borderRadius,
      surface: getComputedStyle(button.parentElement!).backgroundColor === getComputedStyle(bar).backgroundColor,
    };
  }, rightEdge);
  expect(geometry).toEqual({ size: [48, 48], gaps: [8, 8, 8, 8], radius: "12px", surface: true });
  await action.click({ trial: true });
});
