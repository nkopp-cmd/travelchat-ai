import searchDemand from "./spot-search-demand.json";

/**
 * Only spots with real guidance go into Google's index. F4 (2026-11-15): a guide (sourced description + practical
 * facts). DK2 (2026-11-26): plus at least one own photo (spot_photos row), so a page shows the place, not a stock
 * card. SD1 (2026-12-07): or proven Google demand (spot-search-demand.json, >= 5 impressions in 30 days), because
 * noindex would drop the pages that already earn our search reach. Every other spot page stays live with
 * `noindex, follow` until the guide run and the photo run fill it. A guide is always required.
 */
export function isSpotIndexable(input: { hasGuide: boolean; hasOwnPhoto: boolean; hasSearchDemand?: boolean }): boolean {
  return input.hasGuide && (input.hasOwnPhoto || input.hasSearchDemand === true);
}

const SEARCH_DEMAND_IDS: ReadonlySet<string> = new Set(searchDemand.ids.map((id) => id.toLowerCase()));

const SEARCH_DEMAND_SINCE: ReadonlyMap<string, string> = new Map(
  Object.entries((searchDemand as { since?: Record<string, string> }).since ?? {}).map(([id, d]) => [id.toLowerCase(), d]),
);

/** NY1: the date the spot joined the demand list (its noindex -> index flip), or undefined. */
export function searchDemandSince(id: string): string | undefined {
  return SEARCH_DEMAND_SINCE.get(id.toLowerCase());
}

/** SD1: the spot page earned Google impressions in the last GSC window (lib/seo/spot-search-demand.json). */
export function hasSearchDemand(id: string): boolean {
  return SEARCH_DEMAND_IDS.has(id.toLowerCase());
}

/**
 * A city hub with fewer guide spots than this is thin: out of the sitemap and `noindex, follow` (DK2: 10, was 5).
 * Counted on guide spots (photo or not): the hub lists every guide spot, so its own page has that many entries.
 */
export const MIN_HUB_SPOTS = 10;

/** DK2: help and blog pages with fewer words than this are tool pages, not guides: `noindex, follow`, out of the sitemap. */
export const MIN_GUIDE_WORDS = 400;

/** Words in a text (Markdown marks count as separators). */
export function wordCount(text: string): number {
  return text.split(/[^\p{L}\p{N}'’-]+/u).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}

export type SitemapCandidate = {
  id: string; lastmod: string | null; name: string; address: string;
  /** Stored canonical city (lib/cities.ts name); null when the backfill could not place the row. */
  city?: string | null;
  /** At least one spot_photos row (DK2). */
  hasOwnPhoto?: boolean;
};

/** A guide spot. `indexable` = also has an own photo: only those go into the spot sitemap and the crawl links. */
export type IndexableRow = {
  id: string; lastmod: string | null; hub: string | null; name: string; indexable: boolean;
  /** Position in the score order of the query (0 = best); the sitemap keeps the best rows per hub (CC4). */
  rank: number;
};

/** The rows Google may index (spot sitemap, home links, next-spot ring). Rows without the flag count as indexable. */
export function indexableOnly<T extends { indexable?: boolean }>(rows: readonly T[]): T[] {
  return rows.filter((row) => row.indexable !== false);
}

/**
 * CC4 (2026-12-05, Range pass "fewer thin URLs"): after 14 days /pricing and the city hubs were still "Discovered -
 * currently not indexed" or unknown while the sitemap named 796 spot pages (Google indexed ~1 in 30 of them). The spot
 * sitemap now names only the best-scored indexable spots of each hub, so Google's few daily fetches reach the hubs and
 * money pages. Spot pages stay indexable and linked from their hub; only the sitemap list is shorter. Rollback: raise this.
 */
export const SITEMAP_SPOTS_PER_HUB = 20;

/**
 * Spot sitemap rows: indexable rows, at most SITEMAP_SPOTS_PER_HUB per hub by score rank (rows without a rank keep their
 * given order). Rows without a hub (no hub list given) are not capped. Output keeps the input order (sorted by id).
 */
export function sitemapSpotSelection<T extends { indexable?: boolean; hub?: string | null; rank?: number }>(
  rows: readonly T[], perHub = SITEMAP_SPOTS_PER_HUB,
): T[] {
  const candidates = indexableOnly(rows);
  const byHub = new Map<string, { row: T; at: number }[]>();
  candidates.forEach((row, at) => {
    if (!row.hub) return;
    const list = byHub.get(row.hub) ?? [];
    list.push({ row, at });
    byHub.set(row.hub, list);
  });
  const keep = new Set<T>();
  for (const list of byHub.values()) {
    list.sort((a, b) => (a.row.rank ?? a.at) - (b.row.rank ?? b.at) || a.at - b.at);
    for (const { row } of list.slice(0, perHub)) keep.add(row);
  }
  return candidates.filter((row) => !row.hub || keep.has(row));
}

/** ZA1: guide links a city hub shows; fewer than this and the block is hidden. */
export const MIN_HUB_GUIDE_LINKS = 3;

/**
 * ZA1 (2026-12-05): the hub card grid is score-ordered and linked 32 of 32 noindex spot pages on /spots/city/seoul, so
 * the indexable spots (guide + own photo) were only reachable through the A-Z page. The hub now links the best indexable
 * rows of its own city: same rows and order as the spot sitemap, never a noindex row, never another hub's row.
 */
export function hubGuidePicks<T extends { indexable?: boolean; hub?: string | null; rank?: number; name?: string }>(
  rows: readonly T[], cityName: string, limit = 8,
): T[] {
  const picks = rows
    .map((row, at) => ({ row, at }))
    .filter(({ row }) => row.indexable === true && row.hub === cityName && !!row.name?.trim())
    .sort((a, b) => (a.row.rank ?? a.at) - (b.row.rank ?? b.at) || a.at - b.at)
    .slice(0, Math.max(0, limit))
    .map(({ row }) => row);
  return picks.length >= MIN_HUB_GUIDE_LINKS ? picks : [];
}

/** The hub that lists a row: the stored city, or for rows without one the first hub name in the address. */
export function hubOf(row: { city?: string | null; address: string }, hubCities: readonly string[]): string | null {
  if (row.city) return hubCities.includes(row.city) ? row.city : null;
  const address = row.address.toLowerCase();
  return hubCities.find((name) => address.includes(name.toLowerCase())) ?? null;
}

/**
 * The hub filter in SQL (d1-queries `filters.city`): the stored city, or for rows without one an address match. A row
 * no enabled hub lists has no internal link, so it stays out of the sitemap (L3 orphans: 9 unplaced Depok spots).
 */
export function onEnabledHub(row: { city?: string | null; address: string }, hubCities: readonly string[]): boolean {
  return hubOf(row, hubCities) !== null;
}

/** The newer of two sitemap dates (both YYYY-MM-DDTHH:MM:SS+00:00, so text order = time order). */
const newer = (a: string | null, b: string | null | undefined) => (!b ? a : !a || b > a ? b : a);

/**
 * NY1: a spot indexable only through search demand flipped noindex -> index on the day it joined the list, but its
 * row date can be older, so Google had no reason to recrawl it. lastmod is then never older than that join date.
 * Own-photo rows keep their date (their indexability does not depend on the list).
 */
export function sitemapLastmod(lastmod: string | null, hasOwnPhoto: boolean, id: string): string | null {
  return hasOwnPhoto ? lastmod : newer(lastmod, searchDemandSince(id));
}

/**
 * Sitemap rows worth a crawl: only rows an enabled hub lists (when `hubCities` is given), one row per name + city
 * (address when the city is unknown; the first row in the given score order wins), and only rows with a guide.
 * Each row carries `indexable` (guide + own photo or search demand); hub counts use every guide row.
 * lastmod = the newer of the row date and the guide upload date (and the demand join date, see sitemapLastmod). Sorted by id so chunks stay stable between runs.
 */
export function indexableSitemapRows(
  rows: SitemapCandidate[], guides: ReadonlyMap<string, string | null>, hubCities?: readonly string[],
): IndexableRow[] {
  const seen = new Set<string>();
  const kept: IndexableRow[] = [];
  for (const [rank, row] of rows.entries()) {
    const hub = hubCities ? hubOf(row, hubCities) : row.city ?? null;
    if (hubCities && !hub) continue;
    const key = `${row.name.toLowerCase().trim()}|${(row.city ?? row.address).toLowerCase().trim()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const id = row.id.toLowerCase();
    if (!guides.has(id)) continue;
    kept.push({
      id: row.id, lastmod: sitemapLastmod(newer(row.lastmod, guides.get(id)), row.hasOwnPhoto === true, id), hub, name: row.name.trim(),
      indexable: isSpotIndexable({ hasGuide: true, hasOwnPhoto: row.hasOwnPhoto === true, hasSearchDemand: hasSearchDemand(id) }),
      rank,
    });
  }
  return kept.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** Indexable spots per hub city name. */
export function hubSpotCounts(rows: readonly { hub?: string | null }[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const row of rows) if (row.hub) counts.set(row.hub, (counts.get(row.hub) ?? 0) + 1);
  return counts;
}

/**
 * Whether a city hub may be indexed. Unknown (no rows: local build, or the D1/R2 read gave nothing) keeps the hub
 * indexable, so a failed read never noindexes every hub.
 */
export function hubIndexable(rows: readonly { hub?: string | null }[], cityName: string): boolean {
  return rows.length === 0 || (hubSpotCounts(rows).get(cityName) ?? 0) >= MIN_HUB_SPOTS;
}

/** Hub H1 + intro: each city hub needs its own heading (all hubs shared "Discover Hidden Gems", L2 2026-11-14). */
export function spotsHubHeading(city?: { name: string; country: string }): { title: string; intro: string } {
  if (!city) {
    return {
      title: "Discover Hidden Gems",
      intro: "Browse local-first restaurants, alleys, markets, cafes, and night spots across Asia. Pick a city, filter by vibe, then save the places worth building a trip around.",
    };
  }
  return {
    title: `Hidden gems in ${city.name}`,
    intro: `Local-first restaurants, alleys, markets, cafes and night spots in ${city.name}, ${city.country}. Filter by area and vibe, then save the places worth building a trip around.`,
  };
}
