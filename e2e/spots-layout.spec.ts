import fs from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { expectHeroOrNone } from "./spot-detail";

const VIEWPORTS = [
  { name: "mobile-360", width: 360, height: 800 },
  { name: "mobile-390", width: 390, height: 844 },
  { name: "mobile-430", width: 430, height: 932 },
  { name: "tablet", width: 768, height: 1024 },
  { name: "desktop", width: 1440, height: 1000 },
] as const;

const ENFORCE_REAL_IMAGES = process.env.PLAYWRIGHT_ENFORCE_REAL_IMAGES === "1";
const LOCAL_ENV_FILES = [".env.local", ".env.development.local", ".env"].filter(
  (file) => fs.existsSync(file),
);
const HAS_LOCAL_SUPABASE_ENV =
  Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  ) ||
  LOCAL_ENV_FILES.some((file) => {
    const contents = fs.readFileSync(file, "utf8");
    return (
      contents.includes("NEXT_PUBLIC_SUPABASE_URL") &&
      contents.includes("NEXT_PUBLIC_SUPABASE_ANON_KEY")
    );
  });
const HAS_LOCAL_SUPABASE_ADMIN_ENV =
  Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
      process.env.SUPABASE_SERVICE_ROLE_KEY,
  ) ||
  LOCAL_ENV_FILES.some((file) => {
    const contents = fs.readFileSync(file, "utf8");
    return (
      contents.includes("NEXT_PUBLIC_SUPABASE_URL") &&
      contents.includes("SUPABASE_SERVICE_ROLE_KEY")
    );
  });

function isLocalBaseUrl(baseURL?: string) {
  return Boolean(
    baseURL && (baseURL.includes("127.0.0.1") || baseURL.includes("localhost")),
  );
}

function skipIfLocalSupabaseEnvMissing(baseURL?: string) {
  test.skip(
    isLocalBaseUrl(baseURL) && !HAS_LOCAL_SUPABASE_ENV,
    "Local spots layout needs Supabase env; preview/live runs cover production data.",
  );
}

async function skipIfVercelProtectionPage(page: Page) {
  const bodyText = await page.locator("body").innerText().catch(() => "");
  test.skip(
    bodyText.includes("Log in to Vercel"),
    "Preview deployment is behind Vercel protection; run against local env or live production.",
  );
}

async function expectNoHorizontalOverflow(page: Page) {
  const metrics = await page.evaluate(() => ({
    clientWidth: document.documentElement.clientWidth,
    scrollWidth: document.documentElement.scrollWidth,
  }));

  expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth + 1);
}

async function expectFullText(locator: Locator) {
  const metrics = await locator.evaluate(el => {
    const style = getComputedStyle(el);
    return {
      text: el.textContent,
      width: el.clientWidth,
      scrollWidth: el.scrollWidth,
      height: el.clientHeight,
      scrollHeight: el.scrollHeight,
      ellipsis: style.textOverflow === "ellipsis",
      clamp: style.webkitLineClamp,
    };
  });
  expect(metrics.text?.trim()).toBeTruthy();
  expect(metrics.width).toBeGreaterThan(0);
  expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.width + 1);
  expect(metrics.scrollHeight).toBeLessThanOrEqual(metrics.height + 1);
  expect(metrics.ellipsis).toBe(false);
  expect(["none", ""].includes(metrics.clamp)).toBe(true);
}

async function expectInside(parent: Locator, child: Locator) {
  const [parentBox, childBox] = await Promise.all([
    parent.boundingBox(),
    child.boundingBox(),
  ]);

  expect(parentBox).toBeTruthy();
  expect(childBox).toBeTruthy();

  if (!parentBox || !childBox) return;

  expect(childBox.x).toBeGreaterThanOrEqual(parentBox.x - 1);
  expect(childBox.y).toBeGreaterThanOrEqual(parentBox.y - 1);
  expect(childBox.x + childBox.width).toBeLessThanOrEqual(
    parentBox.x + parentBox.width + 1,
  );
  expect(childBox.y + childBox.height).toBeLessThanOrEqual(
    parentBox.y + parentBox.height + 1,
  );
}

function boxesOverlap(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
) {
  return !(
    a.x + a.width <= b.x ||
    b.x + b.width <= a.x ||
    a.y + a.height <= b.y ||
    b.y + b.height <= a.y
  );
}

// Item 1 of the mobile map plan: on phones the map gets >= 65 % of the screen with no card open.
const MAP_SHARE_VIEWPORTS = [
  { name: "phone-360", width: 360, height: 780 },
  { name: "phone-390", width: 390, height: 844 },
  { name: "phone-430", width: 430, height: 932 },
] as const;

test.describe("phone map chrome", () => {
  for (const viewport of MAP_SHARE_VIEWPORTS) {
    test(`map keeps >= 65% of the screen at ${viewport.name}`, async ({ page, baseURL }) => {
      skipIfLocalSupabaseEnvMissing(baseURL);
      await page.setViewportSize(viewport);
      await page.route((url) => decodeURIComponent(url.href).includes("/api/places/photo"), (route) => route.abort("blockedbyclient"));
      await page.goto("/spots/city/seoul?view=map", { waitUntil: "domcontentloaded" });
      await skipIfVercelProtectionPage(page);

      const discovery = page.getByRole("region", { name: "Discovery map", exact: true });
      await expect(discovery).toBeVisible();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      // One pill (city token + filter icon inside), one chip row, no extra filter rows.
      await expect(page.getByTestId("spots-pill-city")).toBeVisible();
      await expect(page.getByTestId("spots-mobile-filter-toggle")).toBeVisible();
      await expect(page.getByTestId("spots-mobile-filter-row")).toHaveCount(0);
      await expect(page.getByRole("list", { name: "Active filters" })).toBeHidden();
      await expectNoHorizontalOverflow(page);

      await expect.poll(async () => {
        const box = await discovery.boundingBox();
        return box ? box.height / viewport.height : 0;
      }, { message: "map share of the viewport" }).toBeGreaterThanOrEqual(0.65);
    });
  }
});

test.describe("spots responsive layout", () => {
  for (const width of [320, 390]) {
    test(`middle-page pagination fits at ${width}px`, async ({ page, baseURL }) => {
      skipIfLocalSupabaseEnvMissing(baseURL);
      await page.setViewportSize({ width, height: 844 });
      await page.route((url) => decodeURIComponent(url.href).includes("/api/places/photo"), (route) => route.abort());
      await page.goto("/spots?page=5", { waitUntil: "domcontentloaded" });
      await skipIfVercelProtectionPage(page);

      const pagination = page.getByRole("navigation", { name: "Pagination", exact: true });
      await expect(pagination.getByRole("link", { name: "Previous page" })).toHaveAttribute("href", "/spots?page=4");
      await expect(pagination.getByRole("link", { name: "Next page" })).toHaveAttribute("href", "/spots?page=6");
      for (const target of await pagination.locator("a, button").all()) {
        await expectInside(pagination, target);
        const box = await target.boundingBox();
        expect(box!.width).toBeGreaterThanOrEqual(44);
        expect(box!.height).toBeGreaterThanOrEqual(44);
      }
    });
  }

  for (const viewport of VIEWPORTS) {
    test(`spots cards and filters fit at ${viewport.name}`, async ({
      page,
      baseURL,
    }) => {
      skipIfLocalSupabaseEnvMissing(baseURL);
      await page.setViewportSize(viewport);
      await page.goto("/spots/city/seoul?score=5&sort=trending", {
        waitUntil: "load",
      });
      await skipIfVercelProtectionPage(page);

      await expect(
        page
          .getByRole("heading", {
            name: /discover (hidden gems|local spots)/i,
          })
          .first(),
      ).toBeVisible();
      await expectNoHorizontalOverflow(page);
      const catalogCount = page.getByRole("status").filter({ hasText: /total curated spots/ });
      await expect(catalogCount).toBeVisible();
      await expectFullText(catalogCount.locator("span"));
      const countBounds = await catalogCount.boundingBox();
      expect(countBounds!.x).toBeGreaterThanOrEqual(0);
      expect(countBounds!.x + countBounds!.width).toBeLessThanOrEqual(viewport.width + 1);
      for (const city of await page.getByRole("button", { name: /[\d,]+ spots$/ }).all()) {
        await expectFullText(city);
        const bounds = await city.boundingBox();
        expect(bounds!.width).toBeGreaterThanOrEqual(44);
        expect(bounds!.height).toBeGreaterThanOrEqual(44);
      }

      if (viewport.width < 768) {
        const mobileFilterRow = page.getByTestId("spots-mobile-filter-row");
        const filterToggle = page.getByTestId("spots-mobile-filter-toggle");
        const scoreTrigger = page.getByTestId("spots-score-filter-trigger");
        await expect(mobileFilterRow).toBeVisible();
        await expect(filterToggle).toBeVisible();
        await expect(scoreTrigger).toBeVisible();
        await expectInside(mobileFilterRow, filterToggle);

        const filterButton = await filterToggle.boundingBox();
        const scoreButton = await scoreTrigger.boundingBox();

        expect(filterButton).toBeTruthy();
        expect(scoreButton).toBeTruthy();
        if (filterButton && scoreButton) {
          expect(boxesOverlap(filterButton, scoreButton)).toBe(false);
        }
      }

      const cards = page.getByTestId("spot-card");
      await expect(cards.first()).toBeVisible();
      const visibleCards = Math.min(await cards.count(), 6);

      for (let index = 0; index < visibleCards; index += 1) {
        const card = cards.nth(index);
        await expect(card.getByTestId("spot-card-title")).toBeVisible();
        await expect(card.getByTestId("spot-card-photo")).toBeVisible();
        for (const text of await card.locator('[data-testid="spot-card-title"], [data-spot-card-meta], a[data-slot="button"]').all()) {
          await expectFullText(text);
        }
        for (const action of await card.locator("button,a").all()) {
          const bounds = await action.boundingBox();
          expect(bounds!.width).toBeGreaterThanOrEqual(44);
          expect(bounds!.height).toBeGreaterThanOrEqual(44);
        }

        const chips = card.locator("[data-layout-chip]").filter({
          visible: true,
        });
        const chipCount = await chips.count();
        const boxes: Array<{
          x: number;
          y: number;
          width: number;
          height: number;
        }> = [];

        for (let chipIndex = 0; chipIndex < chipCount; chipIndex += 1) {
          const chip = chips.nth(chipIndex);
          await expectInside(card, chip);
          const box = await chip.boundingBox();
          if (box) boxes.push(box);
        }

        for (let i = 0; i < boxes.length; i += 1) {
          for (let j = i + 1; j < boxes.length; j += 1) {
            expect(boxesOverlap(boxes[i], boxes[j])).toBe(false);
          }
        }
      }

      if (ENFORCE_REAL_IMAGES) {
        await expect(page.getByTestId("spot-photo-backfill-chip")).toHaveCount(
          0,
        );
      }
    });
  }

  test("spot detail exposes exact navigation and address data", async ({
    page,
    baseURL,
  }) => {
    test.skip(
      !baseURL || (isLocalBaseUrl(baseURL) && !HAS_LOCAL_SUPABASE_ADMIN_ENV),
      "Spot detail pages need production-like Supabase admin env.",
    );

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/spots/city/seoul?score=5&sort=trending", {
      waitUntil: "load",
    });
    await skipIfVercelProtectionPage(page);

    const firstSpot = page.getByTestId("spot-card").first();
    await expect(firstSpot).toBeVisible();
    await firstSpot.getByTestId("spot-card-title").click();

    await expect(page).toHaveURL(/\/spots\/[0-9a-f-]{36}$/i, { timeout: 15_000 });
    // No photo -> no hero (content first: hide the block, never a blank box).
    await expect(
      page.getByTestId("spot-detail-address").filter({ visible: true }).first(),
    ).toBeVisible({ timeout: 15_000 });
    await expectHeroOrNone(page);
    await expect(page.getByTestId("spot-guide")).toBeVisible();
    await expect(page.getByTestId("spot-directions-link").first()).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });
});
