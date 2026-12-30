// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { nextInDirectory, type CityDirectoryEntry } from "@/lib/spots/city-directory";

const state = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[], guides: [] as { id: string; uploaded: string | null }[],
  stored: new Map<string, string>(), fail: false, backend: "d1" }));
vi.mock("server-only", () => ({}));
// A cache that keeps the JSON text, as the real one does.
vi.mock("next/cache", () => ({ unstable_cache: (load: () => Promise<unknown>, key: string[]) => async () => {
  const name = key.join("|");
  if (!state.stored.has(name)) state.stored.set(name, JSON.stringify(await load()));
  return JSON.parse(state.stored.get(name)!);
} }));
vi.mock("@/lib/app-data/backend", () => ({ dataBackend: () => state.backend }));
vi.mock("@/lib/spots/d1-queries", () => ({ d1SitemapSpots: async () => { if (state.fail) throw new Error("D1 down"); return state.rows; } }));
vi.mock("@/lib/spots/queries", () => ({ SPOT_DEDUPE_VERSION: "t", dedupePublicSpotRows: <T,>(rows: T[]) => rows }));
vi.mock("@/lib/spots/guide-store", () => ({ listSpotGuides: async () => state.guides }));

import { indexableSpotTest, sitemapSpotRows } from "@/lib/seo/sitemap-spots";

const hex = (n: number) => (Math.imul(n + 1, 2654435761) >>> 0).toString(16).padStart(8, "0");
const id = (n: number) => `${hex(n)}-${hex(n * 7).slice(0, 4)}-4000-8000-${String(n).padStart(12, "0")}`;
const CITIES = ["Seoul", "Tokyo", "Bangkok"];

beforeEach(() => {
  state.stored.clear(); state.fail = false; state.backend = "d1";
  state.rows = Array.from({ length: 4500 }, (_, n) => ({ id: n % 5 ? id(n) : id(n).toUpperCase(), lastmod: "2026-11-01T00:00:00+00:00",
    name: `A place with a usual name ${n}`, address: "1 Street", city: CITIES[n % 3], hasOwnPhoto: n % 3 !== 1 }));
  state.guides = state.rows.filter((_, n) => n % 2 === 0).map((row) => ({ id: String(row.id).toLowerCase(), uploaded: "2026-11-02T00:00:00+00:00" }));
});

describe("short list of indexable spots (spot page)", () => {
  it("gives the verdict of the sitemap rows for every spot, in one short text", async () => {
    const isIndexed = await indexableSpotTest();
    const rows = await sitemapSpotRows();
    const want = new Set(rows.filter((row) => row.indexable !== false).map((row) => row.id.toLowerCase()));
    expect(want.size).toBeGreaterThan(1000);
    for (const row of state.rows) expect(isIndexed(String(row.id))).toBe(want.has(String(row.id).toLowerCase()));
    const size = (part: string) => [...state.stored].find(([key]) => key.startsWith(part))![1].length;
    expect(size("indexable-spot-keys") * 10).toBeLessThan(size("sitemap-spots"));
  });

  it("leaves the next-spot link of every spot unchanged", async () => {
    const isIndexed = await indexableSpotTest();
    const before = new Set((await sitemapSpotRows()).filter((row) => row.indexable !== false).map((row) => row.id.toLowerCase()));
    const directory: CityDirectoryEntry[] = state.rows.filter((row) => row.city === "Seoul").slice(0, 300)
      .map((row, rank) => ({ id: String(row.id), name: String(row.name), category: null, lat: null, lng: null, rank, score: null }));
    const after = new Set(directory.filter((entry) => isIndexed(entry.id)).map((entry) => entry.id.toLowerCase()));
    for (const entry of directory) expect(nextInDirectory(directory, entry.id, after)).toEqual(nextInDirectory(directory, entry.id, before));
  });

  it("keeps no failed read, and answers no outside D1", async () => {
    state.fail = true;
    await expect(indexableSpotTest()).rejects.toThrow("D1 down");
    state.fail = false;
    expect((await indexableSpotTest())(id(0))).toBe(true);
    state.backend = "supabase";
    expect((await indexableSpotTest())(id(0))).toBe(false);
  });
});
