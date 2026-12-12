import { describe, expect, it, vi } from "vitest";
import fc from "fast-check";
import {
  hasSearchDemand, hubGuidePicks, hubIndexable, hubOf, MIN_HUB_GUIDE_LINKS, hubSpotCounts, indexableOnly, indexableSitemapRows, isSpotIndexable, MIN_GUIDE_WORDS, MIN_HUB_SPOTS,
  onEnabledHub, searchDemandSince, SITEMAP_SPOTS_PER_HUB, sitemapLastmod, sitemapSpotSelection, spotsHubHeading, wordCount,
} from "@/lib/seo/spot-indexable";
import { guideUploadDate } from "@/lib/spots/guide-store";
import searchDemand from "@/lib/seo/spot-search-demand.json";
import { guideEntries, pageEntries, renderIndex, spotChunk, spotEntries } from "@/lib/seo/sitemap";
import { homeGuideSpots, homeHubLinks } from "@/lib/seo/home-links";
import { BLOG_POSTS } from "@/lib/blog/posts";

vi.mock("server-only", () => ({}));

describe("isSpotIndexable", () => {
  it("indexes a spot only with its own guide AND an own photo (F4 + DK2)", () => {
    expect(isSpotIndexable({ hasGuide: true, hasOwnPhoto: true })).toBe(true);
    expect(isSpotIndexable({ hasGuide: true, hasOwnPhoto: false })).toBe(false);
    expect(isSpotIndexable({ hasGuide: false, hasOwnPhoto: true })).toBe(false);
    expect(isSpotIndexable({ hasGuide: false, hasOwnPhoto: false })).toBe(false);
  });
});

describe("CC4 spot sitemap: best spots per hub", () => {
  const row = fc.record({
    id: fc.uuid(), lastmod: fc.constant(null), hub: fc.constantFrom("Seoul", "Tokyo", "Bangkok"), indexable: fc.boolean(),
    rank: fc.nat({ max: 1000 }),
  });

  it("property: per hub at most N indexable rows, exactly the N best ranks, input order kept", () => {
    fc.assert(fc.property(fc.uniqueArray(row, { selector: (r) => r.rank, maxLength: 120 }), fc.integer({ min: 1, max: 30 }), (rows, n) => {
      const out = sitemapSpotSelection(rows, n);
      expect(out.every((r) => r.indexable)).toBe(true);
      expect(out).toEqual(rows.filter((r) => out.includes(r)));
      for (const hub of ["Seoul", "Tokyo", "Bangkok"]) {
        const best = rows.filter((r) => r.hub === hub && r.indexable).sort((a, b) => a.rank - b.rank).slice(0, n);
        expect(new Set(out.filter((r) => r.hub === hub))).toEqual(new Set(best));
      }
    }));
  });

  it("caps each hub at SITEMAP_SPOTS_PER_HUB and keeps rows without a hub", () => {
    expect(SITEMAP_SPOTS_PER_HUB).toBe(20);
    const seoul = Array.from({ length: 30 }, (_, i) => ({ id: `s${String(i).padStart(2, "0")}`, lastmod: null, hub: "Seoul", rank: 29 - i }));
    const loose = Array.from({ length: 30 }, (_, i) => ({ id: `x${i}`, lastmod: null }));
    const out = spotEntries([...seoul, ...loose]).map((e) => e.loc.split("/spots/")[1]);
    expect(out.filter((id) => id.startsWith("s"))).toEqual(seoul.slice(10).map((r) => r.id));
    expect(out.filter((id) => id.startsWith("x"))).toHaveLength(30);
  });

  it("indexableSitemapRows records the score order as rank", () => {
    const rows = ["b", "a", "c"].map((id) => ({ id, lastmod: null, name: id, address: "Seoul", city: "Seoul", hasOwnPhoto: true }));
    const guides = new Map(rows.map((r) => [r.id, null as string | null]));
    expect(indexableSitemapRows(rows, guides, ["Seoul"]).map((r) => [r.id, r.rank])).toEqual([["a", 1], ["b", 0], ["c", 2]]);
  });
});

describe("DK2 thin-page cut", () => {
  const candidate = fc.record({
    id: fc.uuid(), lastmod: fc.constant(null), name: fc.string({ minLength: 1, maxLength: 6 }),
    address: fc.constantFrom("Seoul 1", "Tokyo 2", "Bangkok 3"), city: fc.constantFrom(null, "Seoul", "Tokyo", "Bangkok"),
    hasOwnPhoto: fc.boolean(), guided: fc.boolean(),
  });
  const hubs = ["Seoul", "Tokyo", "Bangkok"];

  it("property: the spot sitemap, home links and next-spot set hold exactly the guide + own photo rows", () => {
    fc.assert(fc.property(fc.array(candidate, { maxLength: 60 }), (rows) => {
      const byId = new Map(rows.map((r) => [r.id, r]));
      const guides = new Map(rows.filter((r) => r.guided).map((r) => [r.id.toLowerCase(), null as string | null]));
      const out = indexableSitemapRows(rows, guides, hubs);
      // Every kept row has a guide; indexable <=> the source row has an own photo.
      for (const r of out) {
        expect(guides.has(r.id.toLowerCase())).toBe(true);
        expect(r.indexable).toBe(byId.get(r.id)!.hasOwnPhoto);
      }
      const sitemapIds = spotEntries(out).map((e) => decodeURIComponent(e.loc.split("/spots/")[1]));
      expect(sitemapIds).toEqual(sitemapSpotSelection(out).map((r) => r.id));
      expect(sitemapIds.every((id) => out.find((r) => r.id === id)!.indexable)).toBe(true);
      expect(spotChunk(out, 1)!.every((r) => r.indexable)).toBe(true);
      for (const link of homeGuideSpots(out, 100)) expect(byId.get(link.id)!.hasOwnPhoto).toBe(true);
      expect(indexableOnly(out).every((r) => isSpotIndexable({ hasGuide: true, hasOwnPhoto: byId.get(r.id)!.hasOwnPhoto }))).toBe(true);
      // Hub gate counts guide rows (photo or not): a hub is indexable <=> >= MIN_HUB_SPOTS guide rows on it.
      for (const hub of hubs) {
        const n = out.filter((r) => r.hub === hub).length;
        if (out.length > 0) expect(hubIndexable(out, hub)).toBe(n >= MIN_HUB_SPOTS);
      }
      // The index lists one spot file for any count of indexable rows.
      expect(renderIndex(out)).toContain("/sitemaps/spots-1.xml");
    }));
  });

  it("noindexes a city list under 10 guide spots", () => {
    expect(MIN_HUB_SPOTS).toBe(10);
    const rows = (hub: string, n: number) => Array.from({ length: n }, (_, i) => ({ id: `${hub}-${i}`, lastmod: null, hub, indexable: false }));
    const all = [...rows("Seoul", 10), ...rows("Tokyo", 9)];
    expect(homeHubLinks(all).map((h) => h.name)).toEqual(["Seoul"]);
  });

  it("guides sitemap: help country guides, /help, /blog and posts; no /pay, /open or /menu tool pages", () => {
    const urls = guideEntries().map((e) => e.loc);
    expect(urls.some((u) => /\/help\/[^/]+\/(pay|open|menu)$/.test(u))).toBe(false);
    expect(urls.filter((u) => /\/help\/[^/]+$/.test(u)).length).toBeGreaterThan(0);
  });

  it("every blog post in the sitemap has at least MIN_GUIDE_WORDS words", () => {
    for (const post of BLOG_POSTS) expect(wordCount(post.body), post.slug).toBeGreaterThanOrEqual(MIN_GUIDE_WORDS);
  });

  it("property: wordCount counts space-separated words", () => {
    fc.assert(fc.property(fc.array(fc.stringMatching(/^[a-z]{1,8}$/), { maxLength: 50 }), (words) => {
      expect(wordCount(words.join(" "))).toBe(words.length);
      expect(wordCount(words.join(" ** "))).toBe(words.length);
    }));
  });
});

describe("indexableSitemapRows", () => {
  const row = (id: string, extra: Partial<Parameters<typeof indexableSitemapRows>[0][number]> = {}) => ({
    id, lastmod: null, name: `Spot ${id}`, address: `${id} Street`, ...extra,
  });
  const guides = (...ids: string[]) => new Map(ids.map((id) => [id, null as string | null]));

  it("keeps only guided rows and sorts by id", () => {
    const rows = [row("c"), row("a"), row("b")];
    expect(indexableSitemapRows(rows, guides("c", "b")).map((r) => r.id)).toEqual(["b", "c"]);
  });

  it("keeps only the first row of a name+city duplicate, even with different addresses", () => {
    const rows = [
      row("z", { name: "Same", city: "Seoul", address: "One Road" }), row("a", { name: " same ", city: "Seoul", address: "Other Road" }),
      row("b", { name: "Same", city: "Tokyo", address: "One Road" }),
    ];
    expect(indexableSitemapRows(rows, guides("z", "a", "b")).map((r) => r.id)).toEqual(["b", "z"]);
  });

  it("falls back to the address for the dedupe key when the city is unknown", () => {
    const rows = [row("z", { name: "Same", address: "One Road" }), row("a", { name: "same", address: "ONE ROAD" }), row("b", { name: "same", address: "Two" })];
    expect(indexableSitemapRows(rows, guides("z", "a", "b")).map((r) => r.id)).toEqual(["b", "z"]);
  });

  it("guide date wins when newer, the row date when the guide is older or has none (F3)", () => {
    const rows = [
      row("a", { lastmod: "2026-09-01T00:00:00+00:00" }), row("b", { lastmod: "2026-11-20T00:00:00+00:00" }), row("c", { lastmod: null }),
    ];
    const map = new Map<string, string | null>([["a", "2026-11-14T10:00:00+00:00"], ["b", "2026-11-14T10:00:00+00:00"], ["c", null]]);
    expect(indexableSitemapRows(rows, map).map((r) => r.lastmod)).toEqual([
      "2026-11-14T10:00:00+00:00", "2026-11-20T00:00:00+00:00", null,
    ]);
  });

  it("drops rows no enabled hub lists and tags kept rows with their hub", () => {
    const rows = [
      row("a", { city: "Seoul" }), row("b", { city: "Jakarta" }),
      row("c", { city: null, address: "Jl. Margonda, Depok, Indonesia" }), row("d", { city: null, address: "12 Sukhumvit, bangkok" }),
    ];
    const out = indexableSitemapRows(rows, guides("a", "b", "c", "d"), ["Seoul", "Bangkok"]);
    expect(out.map((r) => [r.id, r.hub])).toEqual([["a", "Seoul"], ["d", "Bangkok"]]);
    expect(indexableSitemapRows(rows, guides("a", "b", "c", "d")).map((r) => r.id)).toEqual(["a", "b", "c", "d"]);
  });

  it("property: with hub cities, every kept row is on an enabled hub and tagged with it", () => {
    const hubs = ["Seoul", "Tokyo"];
    const arb = fc.array(fc.record({
      id: fc.uuid(), lastmod: fc.constant(null), name: fc.string({ maxLength: 4 }), address: fc.constantFrom("Seoul 1", "Depok", "tokyo x", ""),
      city: fc.constantFrom(null, "Seoul", "Tokyo", "Jakarta"),
    }), { maxLength: 30 });
    fc.assert(fc.property(arb, (rows) => {
      const byId = new Map(rows.map((r) => [r.id, r]));
      const all = new Map(rows.map((r) => [r.id.toLowerCase(), null]));
      for (const out of indexableSitemapRows(rows, all, hubs)) {
        expect(onEnabledHub(byId.get(out.id)!, hubs)).toBe(true);
        expect(out.hub).toBe(hubOf(byId.get(out.id)!, hubs));
      }
    }));
  });

  it("property: output ids are unique, guided, and lastmod is never older than either source date", () => {
    const date = fc.option(fc.constantFrom("2026-01-01T00:00:00+00:00", "2026-06-01T00:00:00+00:00", "2026-11-14T00:00:00+00:00"));
    const arb = fc.array(fc.record({
      id: fc.uuid(), lastmod: date, name: fc.constantFrom("A", "B", "C"), address: fc.constantFrom("x", "y"),
      city: fc.constantFrom(null, "Seoul"), guided: fc.boolean(), uploaded: date,
    }), { maxLength: 40 });
    fc.assert(fc.property(arb, (rows) => {
      const map = new Map(rows.filter((r) => r.guided).map((r) => [r.id.toLowerCase(), r.uploaded]));
      const out = indexableSitemapRows(rows, map);
      const ids = out.map((r) => r.id);
      expect(new Set(ids).size).toBe(ids.length);
      const byId = new Map(rows.map((r) => [r.id, r]));
      for (const kept of out) {
        const source = byId.get(kept.id)!;
        expect(map.has(kept.id.toLowerCase())).toBe(true);
        for (const d of [source.lastmod, map.get(kept.id.toLowerCase())]) if (d) expect(kept.lastmod! >= d).toBe(true);
      }
    }));
  });
});

describe("hub index gate (F4)", () => {
  const rows = (hub: string, n: number) => Array.from({ length: n }, (_, i) => ({ id: `${hub}-${i}`, lastmod: null, hub }));

  it("counts indexable spots per hub", () => {
    expect(hubSpotCounts([...rows("Seoul", 3), ...rows("Tokyo", 1), { hub: null }])).toEqual(new Map([["Seoul", 3], ["Tokyo", 1]]));
  });

  it("noindexes a hub below the minimum, keeps it at the minimum, and keeps all hubs when nothing is known", () => {
    const all = [...rows("Seoul", MIN_HUB_SPOTS), ...rows("Manila", MIN_HUB_SPOTS - 1)];
    expect(hubIndexable(all, "Seoul")).toBe(true);
    expect(hubIndexable(all, "Manila")).toBe(false);
    expect(hubIndexable(all, "Tokyo")).toBe(false);
    expect(hubIndexable([], "Manila")).toBe(true);
  });

  it("lists only hubs with enough guide spots in the pages sitemap", () => {
    const urls = pageEntries([...rows("Seoul", MIN_HUB_SPOTS), ...rows("Tokyo", 2)]).map((e) => e.loc);
    expect(urls).toContain("https://www.localley.io/spots/city/seoul");
    expect(urls).not.toContain("https://www.localley.io/spots/city/tokyo");
    expect(urls).toContain("https://www.localley.io/spots");
    expect(pageEntries().map((e) => e.loc)).toContain("https://www.localley.io/spots/city/tokyo");
  });
});

describe("guideUploadDate", () => {
  it("formats the R2 upload time as a sitemap date", () => {
    expect(guideUploadDate(new Date("2026-11-14T09:08:07.654Z"))).toBe("2026-11-14T09:08:07+00:00");
    expect(guideUploadDate(undefined)).toBeNull();
    expect(guideUploadDate(new Date("nope"))).toBeNull();
  });
});

describe("spotsHubHeading", () => {
  it("gives every city hub its own H1 and keeps the all-cities heading", () => {
    expect(spotsHubHeading().title).toBe("Discover Hidden Gems");
    const seoul = spotsHubHeading({ name: "Seoul", country: "South Korea" });
    const tokyo = spotsHubHeading({ name: "Tokyo", country: "Japan" });
    expect(seoul.title).toBe("Hidden gems in Seoul");
    expect(seoul.title).not.toBe(tokyo.title);
    expect(seoul.intro).toContain("Seoul, South Korea");
  });
});

describe("ZA1 hub guide links", () => {
  const row = fc.record({
    id: fc.uuid(), lastmod: fc.constant(null), hub: fc.constantFrom("Seoul", "Tokyo", null),
    name: fc.constantFrom("A", "B", " ", ""), indexable: fc.boolean(), rank: fc.option(fc.nat(500), { nil: undefined }),
  });
  it("never links a noindex row, another hub's row or a nameless row; at most `limit`; none or >= the minimum", () => {
    fc.assert(fc.property(fc.array(row, { maxLength: 60 }), fc.nat(12), (rows, limit) => {
      const picks = hubGuidePicks(rows, "Seoul", limit);
      expect(picks.length).toBeLessThanOrEqual(limit);
      expect(picks.length === 0 || picks.length >= MIN_HUB_GUIDE_LINKS).toBe(true);
      for (const p of picks) {
        expect(p.indexable).toBe(true);
        expect(p.hub).toBe("Seoul");
        expect(p.name?.trim()).toBeTruthy();
      }
      expect(new Set(picks).size).toBe(picks.length);
    }));
  });
  it("keeps the best ranks first and every eligible row when there are few", () => {
    const rows = [5, 1, 3, 2].map((rank) => ({ id: `s${rank}`, lastmod: null, hub: "Seoul", name: `S${rank}`, indexable: true, rank }));
    expect(hubGuidePicks(rows, "Seoul", 3).map((r) => r.id)).toEqual(["s1", "s2", "s3"]);
    expect(hubGuidePicks(rows, "Seoul").map((r) => r.id)).toEqual(["s1", "s2", "s3", "s5"]);
    expect(hubGuidePicks(rows.slice(0, 2), "Seoul")).toEqual([]);
    expect(hubGuidePicks(rows, "Tokyo")).toEqual([]);
  });
});

describe("SD1 search demand keeps a guide spot indexable without an own photo", () => {
  const minBuri = "54f88d62-cbff-4ddf-97dd-0c9d0e3ff0b6";
  it("a guide is always required; demand replaces only the own photo", () => {
    fc.assert(fc.property(fc.boolean(), fc.boolean(), fc.boolean(), (hasGuide, hasOwnPhoto, demand) => {
      expect(isSpotIndexable({ hasGuide, hasOwnPhoto, hasSearchDemand: demand })).toBe(hasGuide && (hasOwnPhoto || demand));
    }));
  });
  it("reads the committed GSC list, case-insensitive", () => {
    expect(hasSearchDemand(minBuri)).toBe(true);
    expect(hasSearchDemand(minBuri.toUpperCase())).toBe(true);
    expect(hasSearchDemand("00000000-0000-0000-0000-000000000000")).toBe(false);
    expect(searchDemand.minImpressions).toBeGreaterThanOrEqual(5);
    for (const id of searchDemand.ids) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  });
  it("sitemap rows: a demand spot with a guide and no photo is indexable; without a guide it stays out", () => {
    const row = { id: minBuri, lastmod: null, name: "Min Buri Market", address: "Bangkok", city: "Bangkok", hasOwnPhoto: false };
    const other = { ...row, id: "11111111-1111-1111-1111-111111111111", name: "Other" };
    const withGuide = indexableSitemapRows([row, other], new Map([[minBuri, null], [other.id, null]]));
    expect(withGuide.find((r) => r.id === minBuri)?.indexable).toBe(true);
    expect(withGuide.find((r) => r.id === other.id)?.indexable).toBe(false);
    expect(indexableSitemapRows([row], new Map())).toEqual([]);
  });
});

describe("NY1 sitemap lastmod moves to the demand join date", () => {
  const minBuri = "54f88d62-cbff-4ddf-97dd-0c9d0e3ff0b6";
  const date = fc.date({ min: new Date("2025-01-01T00:00:00Z"), max: new Date("2027-12-31T00:00:00Z"), noInvalidDate: true })
    .map((d) => `${d.toISOString().slice(0, 19)}+00:00`);
  const demandIds = searchDemand.ids;

  it("every listed id has a since date in sitemap format", () => {
    for (const id of demandIds) expect(searchDemandSince(id)).toMatch(/^\d{4}-\d{2}-\d{2}T00:00:00\+00:00$/);
    expect(Object.keys((searchDemand as { since: Record<string, string> }).since).sort()).toEqual([...demandIds].sort());
  });

  it("demand-only rows: lastmod is never older than since and never older than the row date", () => {
    fc.assert(fc.property(fc.option(date, { nil: null }), fc.constantFrom(...demandIds), (row, id) => {
      const out = sitemapLastmod(row, false, id)!;
      const since = searchDemandSince(id)!;
      expect(out >= since).toBe(true);
      if (row) expect(out >= row).toBe(true);
      expect([row, since]).toContain(out);
    }));
  });

  it("own-photo rows and ids off the list keep their row date", () => {
    fc.assert(fc.property(fc.option(date, { nil: null }), fc.constantFrom(...demandIds), fc.uuid(), (row, id, other) => {
      expect(sitemapLastmod(row, true, id)).toBe(row);
      if (!searchDemandSince(other)) expect(sitemapLastmod(row, false, other)).toBe(row);
    }));
  });

  it("indexableSitemapRows applies it", () => {
    const row = { id: minBuri, lastmod: "2026-11-30T01:02:03+00:00", name: "Min Buri Market", address: "Bangkok", city: "Bangkok", hasOwnPhoto: false };
    const [out] = indexableSitemapRows([row], new Map([[minBuri, null]]));
    expect(out.lastmod).toBe(searchDemandSince(minBuri));
    const [photo] = indexableSitemapRows([{ ...row, hasOwnPhoto: true }], new Map([[minBuri, null]]));
    expect(photo.lastmod).toBe(row.lastmod);
  });
});
