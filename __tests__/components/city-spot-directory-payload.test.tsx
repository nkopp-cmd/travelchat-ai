import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { CityDirectoryEntry } from "@/lib/spots/city-directory";

// Push CB2: the full A-Z list moved off the city hub to /spots/a-z/<city>. The hub's first paint waits for
// its whole HTML, and every spot UUID cost bytes twice (HTML + RSC payload).
const CATEGORIES = ["Cafe", "Food", "Bar", "Shopping", null] as const;
const entries: CityDirectoryEntry[] = Array.from({ length: 480 }, (_, i) => ({
  id: `${String(i).padStart(8, "0")}-aaaa-4bbb-8ccc-${String(i).padStart(12, "0")}`,
  name: `${String.fromCharCode(65 + (i % 26))}place ${i}`,
  category: CATEGORIES[i % CATEGORIES.length],
  lat: null,
  lng: null,
  rank: i,
  score: (i % 6) + 1,
}));

vi.mock("@/lib/spots/city-directory-store", () => ({ cityDirectory: async () => entries }));
// ZA1: the spot sitemap rows (guide spots, `indexable` = guide + own photo) of two hubs.
const sitemapRows = Array.from({ length: 30 }, (_, i) => ({
  id: `${String(900 + i).padStart(8, "0")}-aaaa-4bbb-8ccc-${String(900 + i).padStart(12, "0")}`,
  lastmod: null, hub: i % 3 === 0 ? "Tokyo" : "Seoul", name: `Guide ${i}`, indexable: i % 2 === 0, rank: 30 - i,
}));
let rows: typeof sitemapRows | Error = sitemapRows;
vi.mock("@/lib/seo/sitemap-spots", () => ({ sitemapSpotRows: async () => { if (rows instanceof Error) throw rows; return rows; } }));

const { CitySpotDirectory, CitySpotAzList, cityAzPath } = await import("@/components/spots/city-spot-directory");
const SPOT_LINK = /href="\/spots\/[0-9a-f-]{36}"/g;

describe("city spot directory payload (Push CB2)", () => {
  it("the hub links the A-Z page and holds only the pick lists, not one link per spot", async () => {
    const html = renderToStaticMarkup(await CitySpotDirectory({ citySlug: "seoul", cityName: "Seoul" }));
    expect(html).toContain(`href="${cityAzPath("seoul")}"`);
    expect(html).toContain("All 480 spots in Seoul, A–Z");
    // Two pick lists of at most 6 spots each, plus at most 8 full-guide links (ZA1).
    expect((html.match(SPOT_LINK) ?? []).length).toBeLessThanOrEqual(20);
    expect(html.length).toBeLessThan(10_000); // 8 guide links add ~1.6 KB (ZA1)
  });

  it("the A-Z page links every spot once with a short, class-free row", () => {
    const html = renderToStaticMarkup(<CitySpotAzList entries={entries} />);
    const links = html.match(SPOT_LINK) ?? [];
    expect(new Set(links).size).toBe(entries.length);
    expect(links).toHaveLength(entries.length);
    const rows = html.match(/<li>.*?<\/li>/g) ?? [];
    expect(rows).toHaveLength(entries.length);
    for (const row of rows) {
      expect(row).not.toContain("class=");
      expect(row.length).toBeLessThan(110);
    }
  });

  it("ZA1: the hub links its own indexable guide spots, best rank first, and hides the block without rows", async () => {
    rows = sitemapRows;
    const html = renderToStaticMarkup(await CitySpotDirectory({ citySlug: "seoul", cityName: "Seoul" }));
    expect(html).toContain("Full guides in Seoul");
    const guideIds = sitemapRows.filter((r) => r.hub === "Seoul" && r.indexable).sort((a, b) => a.rank - b.rank).slice(0, 8).map((r) => r.id);
    expect(guideIds).toHaveLength(8);
    for (const id of guideIds) expect(html).toContain(`href="/spots/${id}"`);
    expect(html.indexOf(guideIds[0])).toBeLessThan(html.indexOf(guideIds[7]));
    for (const r of sitemapRows.filter((r) => !r.indexable || r.hub !== "Seoul")) expect(html).not.toContain(r.id);
    rows = new Error("D1 read failed");
    const failed = renderToStaticMarkup(await CitySpotDirectory({ citySlug: "seoul", cityName: "Seoul" }));
    expect(failed).not.toContain("Full guides");
    expect(failed).toContain("All 480 spots in Seoul, A–Z");
    rows = sitemapRows;
  });

  it("builds a safe path from the slug", () => {
    expect(cityAzPath("hong-kong")).toBe("/spots/a-z/hong-kong");
  });
});
