// Pure helpers for scripts/seo/index-status.mjs (Push CC3). No network, no secrets.
import { createSign } from "node:crypto";

export const SITE = "https://www.localley.io";
export const PROPERTY = "sc-domain:localley.io";
export const MAX_URLS = 24; // URL Inspection quota is 2000/day per property; we stay far below it.

// Money and entry pages: pricing, home, hubs, A-Z lists, help guides and the journal.
// Only pages that ask Google to index them (Push EI1): the /help/<country>/pay|menu|open tools are noindex (DK2),
// so the country guides stand for the help section.
export const DEFAULT_PATHS = [
  "/", "/pricing", "/spots",
  "/spots/city/seoul", "/spots/city/tokyo", "/spots/city/bangkok", "/spots/city/singapore",
  "/spots/city/osaka", "/spots/city/taipei",
  "/spots/a-z/seoul", "/spots/a-z/tokyo",
  "/trending", "/templates",
  "/help", "/help/korea", "/help/japan",
  "/itineraries/new", "/blog/paying-in-seoul", "/blog/paying-in-singapore", "/spots/city/chiang-mai",
  // Push OE4: the paid USD 15 Seoul table-booking page.
  "/seoul/reservations",
];

/** Google says "Submitted and indexed" or "Indexed, not submitted in sitemap" for indexed URLs. */
export function isIndexed(coverageState) {
  return /^(submitted and indexed|indexed, not submitted)/i.test(String(coverageState ?? ""));
}

/** One URL Inspection API response body -> one compact row. Unknown fields stay null. */
export function parseInspection(path, body) {
  const s = body?.inspectionResult?.indexStatusResult ?? {};
  const coverage = s.coverageState ?? null;
  return {
    path,
    coverage,
    verdict: s.verdict ?? null,
    indexed: isIndexed(coverage),
    lastCrawl: s.lastCrawlTime ?? null,
    googleCanonical: s.googleCanonical ? s.googleCanonical.replace(SITE, "") || "/" : null,
  };
}

/** Rows -> the summary line for the business-metrics notes. */
export function summarizeRows(rows, at) {
  const checked = rows.filter((r) => !r.error);
  const indexed = checked.filter((r) => r.indexed).length;
  return { at, indexed, checked: checked.length, errors: rows.length - checked.length, line: `indexed ${indexed}/${checked.length}` };
}

/** Notes fragment read by scripts/business-metrics.mjs; stale (> 14 d) or missing data says so. */
export function indexNote(state, now = Date.now()) {
  const ms = Date.parse(state?.summary?.at ?? "");
  if (!Number.isFinite(ms)) return "google index of money/entry pages: unknown (no index-status run)";
  const day = new Date(ms).toISOString().slice(0, 10);
  const stale = now - ms > 14 * 86_400_000 ? ", stale" : "";
  const sm = state.sitemap;
  const sitemap = sm?.read ? `; sitemap read ${sm.read}, ${sm.submitted} submitted` : "";
  return `google index of money/entry pages: ${state.summary.line} (URL Inspection ${day}${stale})${sitemap}`;
}

/**
 * Push DI1: Search Console sitemaps list -> last Google read day + web URLs submitted (summed over sitemaps).
 * Answers "did Google read the sitemap at all" next to the per-URL inspection. Bad body -> null.
 * Push QD1: the property holds the same sitemap twice (apex localley.io and www); only sitemaps on the canonical
 * host (SITE) count, so each URL counts once. The API's `indexed` field is deprecated and Google leaves it 0,
 * so it is not reported: index truth is URL Inspection.
 */
export function parseSitemaps(body) {
  const list = Array.isArray(body?.sitemap) ? body.sitemap : null;
  if (!list) return null;
  const onSite = list.filter((s) => String(s?.path ?? "").startsWith(`${SITE}/`));
  let read = "", submitted = 0;
  for (const s of onSite.length ? onSite : list) {
    const day = String(s?.lastDownloaded ?? "").slice(0, 10);
    if (day > read) read = day;
    for (const c of Array.isArray(s?.contents) ? s.contents : []) {
      if (c?.type !== "web") continue;
      submitted += Number(c.submitted) || 0;
    }
  }
  return { read: read || null, submitted };
}

/** Service-account JWT for the OAuth token exchange (RS256). */
export function serviceAccountJwt(key, scope, nowSec = Math.floor(Date.now() / 1000)) {
  const b64 = (v) => Buffer.from(typeof v === "string" ? v : JSON.stringify(v)).toString("base64url");
  const head = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({ iss: key.client_email, scope, aud: key.token_uri, iat: nowSec, exp: nowSec + 3600 })}`;
  return `${head}.${createSign("RSA-SHA256").update(head).sign(key.private_key).toString("base64url")}`;
}

// ---- Push DK1: index gap per page type (scripts/seo/index-gap.mjs) ----
export const PAGE_TYPES = ["spot", "city list", "help", "blog", "trending", "other"];

/** Site path -> page type. City list = the hub per city (/spots/city/X) and its A-Z page. */
export function pageType(path) {
  const p = String(path ?? "");
  if (/^\/spots\/city\/[^/?]+$/.test(p) || /^\/spots\/a-z\/[^/?]+$/.test(p)) return "city list";
  if (/^\/spots\/[^/?]+$/.test(p) && !p.startsWith("/spots/a-z")) return "spot";
  if (/^\/help(\/|$)/.test(p)) return "help";
  if (/^\/blog(\/|$)/.test(p)) return "blog";
  if (/^\/trending(\/|$)/.test(p)) return "trending";
  return "other";
}

/** Evenly spaced, deterministic sample of at most n items (keeps order; n >= length -> all). */
export function evenSample(items, n) {
  if (n <= 0) return [];
  if (items.length <= n) return [...items];
  const out = [];
  for (let i = 0; i < n; i++) out.push(items[Math.floor((i * items.length) / n)]);
  return out;
}

/** Paths -> { type: sample } with at most n per type ("other" included). */
export function samplePerType(paths, n) {
  const groups = Object.fromEntries(PAGE_TYPES.map((t) => [t, []]));
  for (const p of new Set(paths)) groups[pageType(p)].push(p);
  return Object.fromEntries(PAGE_TYPES.map((t) => [t, evenSample(groups[t], n)]));
}

/** Coverage text -> short bucket for the table. */
export function coverageBucket(row) {
  if (row.error) return "error";
  if (row.indexed) return "indexed";
  const c = String(row.coverage ?? "").toLowerCase();
  if (c.includes("unknown to google")) return "unknown";
  if (c.includes("discovered")) return "discovered";
  if (c.includes("crawled")) return "crawled";
  if (c.includes("canonical") || c.includes("duplicate")) return "canonical";
  return "other";
}

/**
 * Inspection rows (with .type) + sitemap counts per type + search analytics per type
 * -> one table row per type. Every row: counts add up to the sample size.
 */
export function gapTable(rows, totals = {}, search = {}) {
  return PAGE_TYPES.map((type) => {
    const mine = rows.filter((r) => r.type === type);
    const b = { indexed: 0, unknown: 0, discovered: 0, crawled: 0, canonical: 0, other: 0, error: 0 };
    for (const r of mine) b[coverageBucket(r)]++;
    const s = search[type] ?? { impressions: 0, clicks: 0 };
    return { type, inSitemap: totals[type] ?? 0, sampled: mine.length, ...b, impressions: s.impressions, clicks: s.clicks };
  }).filter((r) => r.sampled > 0 || r.inSitemap > 0 || r.impressions > 0);
}

/** Search Analytics rows (keys[0] = full page URL) -> { type: {impressions, clicks} }. */
export function searchByType(apiRows) {
  const out = {};
  for (const r of Array.isArray(apiRows) ? apiRows : []) {
    const url = String(r?.keys?.[0] ?? "");
    const path = url.replace(/^https?:\/\/(www\.)?localley\.io/, "") || "/";
    const t = pageType(path);
    out[t] ??= { impressions: 0, clicks: 0 };
    out[t].impressions += Number(r.impressions) || 0;
    out[t].clicks += Number(r.clicks) || 0;
  }
  return out;
}

/** Table rows -> Markdown table (for the push plan). */
export function gapMarkdown(table) {
  const head = "| type | in sitemap | sampled | indexed | unknown | discovered | crawled not idx | canonical | other | impr 28d | clicks 28d |";
  const sep = "|---|---|---|---|---|---|---|---|---|---|---|";
  const lines = table.map((r) => `| ${r.type} | ${r.inSitemap} | ${r.sampled} | ${r.indexed} | ${r.unknown} | ${r.discovered} | ${r.crawled} | ${r.canonical} | ${r.other + r.error} | ${r.impressions} | ${r.clicks} |`);
  return [head, sep, ...lines].join("\n");
}
