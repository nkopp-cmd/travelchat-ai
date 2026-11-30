import { describe, expect, it } from "vitest";
import { BLOG_POSTS } from "@/lib/blog/posts";
import {
  guideEntries, pageEntries, parseSitemapFile, renderIndex, renderUrlset, SPOTS_PER_SITEMAP, spotChunk, spotChunkCount, spotEntries, trendingEntries,
} from "@/lib/seo/sitemap";

const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `spot-${i}`, lastmod: `2026-0${1 + (i % 9)}-01T00:00:00+00:00` }));

describe("sitemap index", () => {
  it("lists no redirect or auth URL and no URL twice", () => {
    const urls = [...pageEntries(), ...guideEntries()].map((e) => e.loc);
    for (const bad of ["/explore", "/dashboard", "/sign-in", "/sign-up", "/community"]) {
      expect(urls).not.toContain(`https://www.localley.io${bad}`);
    }
    expect(new Set(urls).size).toBe(urls.length);
    expect(urls).toContain("https://www.localley.io/spots/city/seoul");
    expect(urls).toContain("https://www.localley.io/help/korea");
    expect(urls).not.toContain("https://www.localley.io/help/korea/pay");
    // Push EJ1: the free planner and the newsletter sign-up are money entry pages.
    expect(urls).toContain("https://www.localley.io/itineraries/new");
    expect(urls).toContain("https://www.localley.io/newsletter");
  });

  it("keeps lastmod only for pages with known update dates", () => {
    expect(pageEntries().filter((entry) => entry.lastmod).map((entry) => entry.loc)).toEqual(["https://www.localley.io/pricing"]);
    const post = BLOG_POSTS[0];
    if (post) expect(guideEntries().find((e) => e.loc.endsWith(`/blog/${post.slug}`))?.lastmod).toBe(post.updated);
    const xml = renderUrlset([{ loc: "https://www.localley.io/a" }, { loc: "https://www.localley.io/b", lastmod: "not a date" }]);
    expect(xml).not.toContain("<lastmod>");
  });

  it("dates each hub from its own spots, /spots from all spots, and pricing from its latest content update", () => {
    const hubRows = [
      ...Array.from({ length: 5 }, (_, i) => ({ id: `s${i}`, hub: "Seoul", lastmod: `2026-11-0${i + 1}T00:00:00+00:00` })),
      ...Array.from({ length: 5 }, (_, i) => ({ id: `t${i}`, hub: "Tokyo", lastmod: i === 0 ? null : `2026-10-0${i}T00:00:00+00:00` })),
      // DK2: a hub needs 10 guide spots; undated fillers reach the minimum without changing the newest date.
      ...["Seoul", "Tokyo"].flatMap((hub) => Array.from({ length: 5 }, (_, i) => ({ id: `${hub}-x${i}`, hub, lastmod: null }))),
      { id: "b0", hub: "Busan", lastmod: "2026-11-15T00:00:00+00:00" },
    ];
    const entries = pageEntries(hubRows);
    const at = (path: string) => entries.find((e) => e.loc === `https://www.localley.io${path}`);
    expect(at("/spots/city/seoul")?.lastmod).toBe("2026-11-05T00:00:00+00:00");
    expect(at("/spots/city/tokyo")?.lastmod).toBe("2026-10-04T00:00:00+00:00");
    expect(at("/spots/city/busan")).toBeUndefined();
    expect(at("/spots/a-z/seoul")?.lastmod).toBe("2026-11-05T00:00:00+00:00");
    expect(at("/spots/a-z/busan")).toBeUndefined();
    expect(at("/spots")?.lastmod).toBe("2026-11-15T00:00:00+00:00");
    expect(at("/pricing")?.lastmod).toBe("2026-11-28");
    expect(renderUrlset(entries)).toContain("<loc>https://www.localley.io/pricing</loc><lastmod>2026-11-28</lastmod>");
    for (const path of ["", "/templates"]) expect(at(path)?.lastmod).toBeUndefined();
    for (const path of ["/credits", "/privacy", "/terms"]) expect(at(path)).toBeUndefined();
    expect(renderIndex(hubRows)).toContain("<loc>https://www.localley.io/sitemaps/pages.xml</loc><lastmod>2026-11-28</lastmod>");
  });

  it("lists each viral event page once with its last news day, and only safe slugs", () => {
    const trending = [
      { slug: "justin-bieber-seoul-2026-10", lastSeen: "2026-10-30T07:12:44.123Z" },
      { slug: "justin-bieber-seoul-2026-10", lastSeen: "2026-10-30T07:12:44.123Z" },
      { slug: "no-date-busan-2026-11", lastSeen: null },
      { slug: "../etc", lastSeen: "2026-10-30" },
    ];
    expect(trendingEntries(trending)).toEqual([
      { loc: "https://www.localley.io/trending/justin-bieber-seoul-2026-10", lastmod: "2026-10-30" },
      { loc: "https://www.localley.io/trending/no-date-busan-2026-11", lastmod: undefined },
    ]);
    const urls = pageEntries([], trending).map((e) => e.loc);
    expect(urls.indexOf("https://www.localley.io/trending/justin-bieber-seoul-2026-10")).toBe(urls.indexOf("https://www.localley.io/trending") + 1);
    expect(renderUrlset(pageEntries([], trending))).toContain("<loc>https://www.localley.io/trending/justin-bieber-seoul-2026-10</loc><lastmod>2026-10-30</lastmod>");
    expect(renderIndex([], trending)).toContain("<loc>https://www.localley.io/sitemaps/pages.xml</loc><lastmod>2026-11-28</lastmod>");
  });

  it("splits spots into children of at most 5,000 URLs and covers every row once", () => {
    const all = rows(SPOTS_PER_SITEMAP * 2 + 7);
    expect(spotChunkCount(all.length)).toBe(3);
    const chunks = [1, 2, 3].map((n) => spotChunk(all, n)!);
    expect(chunks.map((c) => c.length)).toEqual([5000, 5000, 7]);
    expect(chunks.flat().map((r) => r.id)).toEqual(all.map((r) => r.id));
    expect(spotChunk(all, 4)).toBeNull();
    expect(spotChunk(all, 0)).toBeNull();
    expect(spotChunk([], 1)).toEqual([]);
  });

  it("renders the index with one child per chunk and the newest lastmod of each", () => {
    const xml = renderIndex(rows(3023));
    expect(xml).toContain("<sitemapindex");
    expect(xml).toContain("<loc>https://www.localley.io/sitemaps/pages.xml</loc>");
    expect(xml).toContain("<loc>https://www.localley.io/sitemaps/spots-1.xml</loc><lastmod>2026-09-01T00:00:00+00:00</lastmod>");
    expect(xml).not.toContain("spots-2.xml");
  });

  it("escapes URLs and maps spot rows to /spots/<id>", () => {
    const xml = renderUrlset(spotEntries([{ id: "a&b", lastmod: null }]));
    expect(xml).toContain("<loc>https://www.localley.io/spots/a%26b</loc>");
  });

  it("accepts only known child file names", () => {
    expect(parseSitemapFile("pages.xml")).toEqual({ kind: "pages" });
    expect(parseSitemapFile("spots-2.xml")).toEqual({ kind: "spots", n: 2 });
    for (const bad of ["spots-0.xml", "spots-01.xml", "spots-x.xml", "other.xml", "pages"]) expect(parseSitemapFile(bad)).toBeNull();
  });
});
