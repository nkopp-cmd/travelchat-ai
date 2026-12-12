// Push SD2: pure helpers for scripts/seo/spot-search-demand.mjs (no network, no file access).

const SPOT_PAGE = /^https:\/\/www\.localley\.io\/spots\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/?$/i;

/** Spot id of a GSC page URL, or null for hubs, A-Z pages and other paths. */
export function spotIdOf(url) {
  const m = SPOT_PAGE.exec(String(url ?? ""));
  return m ? m[1].toLowerCase() : null;
}

/** Impressions per spot id from GSC searchAnalytics rows (dimension page); several URL forms of one spot add up. */
export function spotImpressions(rows) {
  const byId = new Map();
  for (const row of rows ?? []) {
    const id = spotIdOf(row?.keys?.[0]);
    const n = Number(row?.impressions);
    if (!id || !Number.isFinite(n) || n <= 0) continue;
    byId.set(id, (byId.get(id) ?? 0) + n);
  }
  return byId;
}

/**
 * The next demand list. New: >= minImpressions in the window. Kept (no flapping): an id already on the list stays
 * while it has at least 1 impression; it leaves only after a full window with 0. Sorted for a stable diff.
 */
export function nextDemandIds(previousIds, impressions, minImpressions) {
  const next = new Set();
  for (const [id, n] of impressions) if (n >= minImpressions) next.add(id);
  for (const id of previousIds ?? []) if ((impressions.get(id.toLowerCase()) ?? 0) >= 1) next.add(id.toLowerCase());
  return [...next].sort();
}

/**
 * NY1: the date each id joined the list (sitemap lastmod for spots indexable only through demand). Ids that stay keep
 * their old date, new ids get `runDate`, ids that left are dropped. Keys follow the sorted `ids`.
 */
export function nextDemandSince(previousSince, ids, runDate) {
  const since = {};
  for (const id of ids) since[id] = previousSince?.[id] ?? runDate;
  return since;
}

/** GSC window: 30 days ending 2 days before `today` (GSC data lags), as YYYY-MM-DD. */
export function demandWindow(today = new Date()) {
  const day = (offset) => new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - offset)).toISOString().slice(0, 10);
  return { startDate: day(31), endDate: day(2) };
}
