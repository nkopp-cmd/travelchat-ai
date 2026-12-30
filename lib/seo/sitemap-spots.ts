import "server-only";
import { unstable_cache } from "next/cache";
import { ENABLED_CITIES } from "@/lib/cities";
import { dataBackend } from "@/lib/app-data/backend";
import { d1SitemapSpots } from "@/lib/spots/d1-queries";
import { SPOT_DEDUPE_VERSION, dedupePublicSpotRows } from "@/lib/spots/queries";
import { listSpotGuides } from "@/lib/spots/guide-store";
import { indexableOnly, indexableSitemapRows } from "./spot-indexable";
import { PUBLIC_SPOT_VISIBILITY_CACHE_VERSION } from "@/lib/spots/public-quality";
import type { SitemapSpotRow } from "./sitemap";

async function indexableSpots(): Promise<SitemapSpotRow[]> {
  const [rows, guides] = await Promise.all([d1SitemapSpots(), listSpotGuides()]);
  const uploaded = new Map(guides.map((guide) => [guide.id.toLowerCase(), guide.uploaded]));
  // The hub list's twin dedupe first (same score order), so a twin the hub hides never reaches the sitemap.
  return indexableSitemapRows(dedupePublicSpotRows(rows), uploaded, ENABLED_CITIES.map((city) => city.name));
}

// v6 (CC4 2026-12-05): rows carry `rank` (score order) so the spot sitemap keeps the best rows per hub.
// v5 (DK2 2026-11-26): rows carry `indexable` (guide + own photo); the spot sitemap lists only those.
// v4 (F3/F4 2026-11-15): guide spots only, dedupe name+city, lastmod includes the guide upload, rows carry their hub.
// v3: rows no enabled hub lists leave too. v2: thin spots (noindex on the page) and name+address duplicates leave the sitemap.
const cachedSpots = unstable_cache(indexableSpots, ["sitemap-spots-v7", PUBLIC_SPOT_VISIBILITY_CACHE_VERSION, SPOT_DEDUPE_VERSION], { revalidate: 3600, tags: ["spots"] });

/** Public spot rows for the sitemap; empty when the D1 store is not the serving store (local builds). */
export async function sitemapSpotRows(): Promise<SitemapSpotRow[]> {
  if (dataBackend() !== "d1") return [];
  return cachedSpots();
}

// The next-spot ring of a spot page asks only "is this spot indexable?". The rows above are about 390 KB with names and
// dates, and every spot page render read and parsed them (13,240 reads, 5.2 GB, 2026-12-28 to 12-30). This entry holds
// the first 13 characters of each indexable id (48 random bits, far below one clash in our few thousand spots), in one
// string. It is built from indexableSpots, not from cachedSpots: Next.js skips the inner cache inside unstable_cache.
const KEY_LENGTH = 13;
const spotKey = (id: string) => id.toLowerCase().slice(0, KEY_LENGTH);
const cachedKeys = unstable_cache(async () => indexableOnly(await indexableSpots()).map((row) => spotKey(row.id)).join(""),
  ["indexable-spot-keys-v1", PUBLIC_SPOT_VISIBILITY_CACHE_VERSION, SPOT_DEDUPE_VERSION], { revalidate: 3600, tags: ["spots"] });

/** Tells if Google may index a spot: the same verdict as `indexable` in sitemapSpotRows. */
export async function indexableSpotTest(): Promise<(id: string) => boolean> {
  if (dataBackend() !== "d1") return () => false;
  const text = await cachedKeys();
  const keys = new Set<string>();
  for (let at = 0; at < text.length; at += KEY_LENGTH) keys.add(text.slice(at, at + KEY_LENGTH));
  return (id) => keys.has(spotKey(id));
}
