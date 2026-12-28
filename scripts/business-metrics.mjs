#!/usr/bin/env node
// Money probe for shared/scripts/business-review.py (contract: shared/plans/business-loop.md).
// Prints ONE JSON line. Read-only SELECTs on production D1 (localley-app + localley-auth) via the D1 HTTP API.
// Unknown = null, never a guess. No email, id or secret in the output; our own accounts are left out of the counts.
// Moat fields (shared/plans/moats.md): counts only; the archives they count stay private.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { indexNote } from "./seo/index-status-lib.mjs";

export const ACCOUNT = "664f242340bcec2f32daaeee15f58bde";
export const APP_DB = "f1cc916b-5606-443f-9c4f-695c4ccc4a63"; // localley-app (production)
export const AUTH_DB = "73378d0e-7f2a-465a-8188-a67cb6d2a5c2"; // localley-auth (production)
const DAY = 86_400_000;
// First live Stripe checkout session on the Worker (localley-full-cutover.md, Attempt566/574, 2026-10-15).
export const PAID_PATH_LIVE_SINCE = "2026-10-15";
/** Push DO1: the event collector skips our own checks only since Push AE4 (c72e3f47, 2026-11-17); older funnel rows
 * hold check runs (2026-11-03: 261 planner_start), so funnel counts start at this day while the 30-day window is older. */
export const FUNNEL_REAL_SINCE = "2026-11-17";
// Team, house and test accounts: whole domains, plus sha256 of single owner addresses (no address in the code).
// resend.dev = Resend test inboxes (delivered@/bounced@resend.dev) used by our live mail checks (Push DQ2).
const INTERNAL_DOMAINS = new Set(["brenkogroup.com", "localley.io", "my-goodlife.com", "resend.dev"]);
const INTERNAL_EMAIL_SHA256 = new Set(["97e25833e1476659d6dba1fa5cb00c02f846a2673dfd60d8b9785506be0027df"]);
const PAID_TIERS = new Set(["pro", "premium"]);
const PAYING_STATUS = new Set(["active", "past_due"]); // trialing has not paid yet
const VIRAL_STATE = join(homedir(), ".local/state/localley/viral-scout.json"); // private scout archive (host only)
// Push CC3: weekly Google URL Inspection of the money/entry pages (scripts/seo/index-status.mjs).
const INDEX_STATE = join(homedir(), "projects/CyberLink/claude-work/localley-index-status.json");
const RESOLVED = new Set(["matched", "created"]);
// Push CE3: our own servers (Hetzner) and checks that send x-localley-check are not visitors.
const OWN_ASNS = new Set([24940, 213230]);
const LOG_LIMIT = 2000;
const ownCall = (cf) => OWN_ASNS.has(Number(cf.asn)) || (cf.requestHeaderNames ?? []).includes("x-localley-check");
// User content rows: [table, user column, time column]. private_notes has no timestamp, so it is not counted.
const UGC_TABLES = [
  ["community_questions", "user_id", "created_at"], ["community_answers", "user_id", "created_at"],
  ["spot_reviews", "clerk_user_id", "created_at"], ["spot_tips", "user_id", "created_at"],
  ["social_spot_submissions", "clerk_user_id", "created_at"], ["spot_messages", "user_id", "created_at"],
];
// D1 refuses a compound SELECT with more than 5 terms ("too many terms in compound SELECT").
const COMPOUND_MAX = 5;
export function ugcQueries(tables = UGC_TABLES) {
  const out = [];
  for (let i = 0; i < tables.length; i += COMPOUND_MAX) {
    out.push(tables.slice(i, i + COMPOUND_MAX).map(([t, u, c]) => `SELECT ${u} AS uid, ${c} AS at FROM ${t}`).join(" UNION ALL "));
  }
  return out;
}

export function isInternal(email) {
  const value = String(email || "").trim().toLowerCase();
  if (!value.includes("@")) return true; // no real address = not a customer
  return INTERNAL_DOMAINS.has(value.split("@").pop()) || INTERNAL_EMAIL_SHA256.has(createHash("sha256").update(value).digest("hex"));
}

const at = (value) => {
  const ms = typeof value === "number" ? value : Date.parse(String(value ?? ""));
  return Number.isFinite(ms) ? ms : null;
};
const within = (value, from, to) => { const ms = at(value); return ms !== null && ms >= from && ms < to; };

/**
 * Pure: Worker log events of POST /api/itineraries/generate -> "real N (ok M)". Generate is never edge-cached, so the
 * Worker log sees every call; the funnel table only sees browsers that ran the beacon. null = log unreadable.
 */
export function generateCallsNote(events) {
  if (!Array.isArray(events)) return "unknown: Worker log unreadable";
  let real = 0, ok = 0, own = 0, bots = 0;
  for (const e of events) {
    const request = e?.$workers?.event?.request;
    // Only the fetch event carries request.cf; log lines of the same call repeat the request without it.
    if (!request?.cf || request.method !== "POST") continue;
    const cf = request.cf;
    if (ownCall(cf)) { own += 1; continue; }
    if (cf.verifiedBotCategory) { bots += 1; continue; }
    real += 1;
    const status = Number(e.$workers.event.response?.status);
    if (status >= 200 && status < 300) ok += 1;
  }
  const capped = events.length >= LOG_LIMIT ? " (log capped, at least)" : "";
  return `${real} (ok ${ok}, own checks ${own}, verified bots ${bots} excluded)${capped}`;
}

/**
 * Pure (push CG3): "[generate] outcome" log lines with status 422 no_spots -> planner errors per city, most first.
 * Own checks carry `check` (x-localley-check header or a check user agent); lines from before CG3 have no city and
 * no `check`, so (push CK2) a line also counts as own when the fetch event of the same $metadata.requestId came from our ASN or
 * sent x-localley-check: on 2026-11-22 all 5 "unknown" errors were our own checks from ASN 24940.
 * Push DI1: a pre-CG3 line (no city, no check field) whose fetch event is no longer in the log cannot be classed, so it is
 * "unmatched", not real: on 2026-11-25 five such own-check lines read as real errors while real generate calls were 0.
 * The 2026-12-19 offer check reads where planner_start does not reach trip_generated from this.
 */
export function plannerErrorsNote(events) {
  if (!Array.isArray(events)) return "unknown: Worker log unreadable";
  const ownIds = new Set();
  const fetchIds = new Set();
  for (const e of events) {
    const cf = e?.$workers?.event?.request?.cf;
    const id = e.$metadata?.requestId;
    if (cf && id) fetchIds.add(id);
    if (cf && id && ownCall(cf)) ownIds.add(id);
  }
  const byCity = new Map();
  let total = 0, suggested = 0, own = 0, unmatched = 0;
  for (const e of events) {
    const line = e?.source;
    if (line?.message !== "[generate] outcome" || Number(line.status) !== 422 || line.reason !== "no_spots") continue;
    const id = e.$metadata?.requestId;
    if (line.check || (id && ownIds.has(id))) { own += 1; continue; }
    if (line.city === undefined && line.check === undefined && !(id && fetchIds.has(id))) { unmatched += 1; continue; }
    total += 1;
    if (line.suggestion === true) suggested += 1;
    const city = typeof line.city === "string" && /^[a-z0-9-]{1,40}$/.test(line.city) ? line.city : "unknown";
    byCity.set(city, (byCity.get(city) ?? 0) + 1);
  }
  const cities = [...byCity].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([c, n]) => `${c} ${n}`).join(", ");
  return `${total}${cities ? ` (${cities})` : ""}, smaller plan offered ${suggested}, own checks ${own} excluded`
    + (unmatched ? `, ${unmatched} old lines without their request excluded` : "");
}

/**
 * Pure (push PJ1): Worker log events of GET /go/gyg -> "real N (blog a, help b), own checks c, verified bots d excluded".
 * /go/gyg is never cached (no-store), so the Worker log sees every partner redirect, also when the browser never ran
 * the click beacon (JS off, click before hydration). Only localley.io hosts and 302 answers count. null = log unreadable.
 * Push GC6: real clicks also by city ("; cities Tokyo 2, Japan 1"; top 8, case-folded like /go/gyg), so GC4/GD4 can
 * drop links that earn nothing per city.
 * Push QD2: of the real clicks, "likely human" = a referrer page on localley.io (not /go/ itself) and a full browser
 * header set (>= 10 names). On 2026-12-09 the 5 such clicks came from home ISPs with 18-19 headers; the other 12 had no
 * referrer or /go/gyg as referrer and 4-9 headers (one NL host walked every placement in one minute).
 */
export function isLikelyHumanGo(request) {
  const names = request?.cf?.requestHeaderNames;
  if (!Array.isArray(names) || names.length < 10) return false;
  let ref;
  try { ref = new URL(request.headers?.referer ?? ""); } catch { return false; }
  if (ref.hostname !== "localley.io" && !ref.hostname.endsWith(".localley.io")) return false;
  return !ref.pathname.startsWith("/go/");
}

export function gygGoClicksNote(events) {
  if (!Array.isArray(events)) return "unknown: Worker log unreadable";
  let real = 0, own = 0, bots = 0;
  const bySrc = new Map();
  const byCity = new Map();
  const humanBySrc = new Map();
  for (const e of events) {
    const request = e?.$workers?.event?.request;
    if (!request?.cf || request.method !== "GET") continue;
    let url;
    try { url = new URL(request.url); } catch { continue; }
    if (url.hostname !== "localley.io" && !url.hostname.endsWith(".localley.io")) continue;
    if (!/^\/go\/gyg\/?$/.test(url.pathname) || Number(e.$workers.event.response?.status) !== 302) continue;
    if (ownCall(request.cf)) { own += 1; continue; }
    if (request.cf.verifiedBotCategory) { bots += 1; continue; }
    real += 1;
    const rawSrc = url.searchParams.get("src");
    const src = GYG_GO_SOURCES.includes(rawSrc) ? rawSrc : "blog";
    bySrc.set(src, (bySrc.get(src) ?? 0) + 1);
    if (isLikelyHumanGo(request)) humanBySrc.set(src, (humanBySrc.get(src) ?? 0) + 1);
    const city = (url.searchParams.get("city") ?? "").trim().toLowerCase().split(/\s+/)
      .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w)).join(" ") || "none";
    byCity.set(city, (byCity.get(city) ?? 0) + 1);
  }
  const ranked = (map) => [...map].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const parts = ranked(bySrc).map(([k, n]) => `${k} ${n}`).join(", ");
  const cityList = ranked(byCity);
  const cities = cityList.slice(0, 8).map(([k, n]) => `${k} ${n}`).join(", ") + (cityList.length > 8 ? `, +${cityList.length - 8} more` : "");
  const capped = events.length >= LOG_LIMIT ? " (log capped, at least)" : "";
  const human = [...humanBySrc.values()].reduce((a, n) => a + n, 0);
  const humanParts = ranked(humanBySrc).map(([k, n]) => `${k} ${n}`).join(", ");
  return `${real}${parts ? ` (${parts}; cities ${cities})` : ""}, own checks ${own}, verified bots ${bots} excluded${capped}`
    + `; of these likely human ${human}${humanParts ? ` (${humanParts})` : ""}, unverified bots ${real - human}`
    + " (no localley.io page referrer or < 10 headers)";
}

/**
 * Pure (push CN1): Worker log events of POST /api/auth/sign-up|sign-in -> "real N (sign-up email a, sign-in email b,
 * social c; non-2xx d), own checks e excluded". Only localley.io hosts count (the preview Worker logs the same paths).
 * On 2026-11-22 the auth pages were the top landings (26 page loads 7 d) with 0 real auth POSTs, so this tells
 * "read the form and leave" from "tried and failed". null = log unreadable.
 */
export function authAttemptsNote(events) {
  if (!Array.isArray(events)) return "unknown: Worker log unreadable";
  let real = 0, own = 0, failed = 0;
  const kinds = new Map();
  for (const e of events) {
    const request = e?.$workers?.event?.request;
    if (!request?.cf || request.method !== "POST") continue;
    let url;
    try { url = new URL(request.url); } catch { continue; }
    if (url.hostname !== "localley.io" && !url.hostname.endsWith(".localley.io")) continue;
    const kind = /^\/api\/auth\/sign-up\/email\/?$/.test(url.pathname) ? "sign-up email"
      : /^\/api\/auth\/sign-in\/email\/?$/.test(url.pathname) ? "sign-in email"
      : /^\/api\/auth\/sign-in\/social\/?$/.test(url.pathname) ? "social" : null;
    if (!kind) continue;
    if (ownCall(request.cf)) { own += 1; continue; }
    real += 1;
    kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
    const status = Number(e.$workers.event.response?.status);
    if (!(status >= 200 && status < 300)) failed += 1;
  }
  const parts = ["sign-up email", "sign-in email", "social"].filter((k) => kinds.has(k)).map((k) => `${k} ${kinds.get(k)}`);
  const capped = events.length >= LOG_LIMIT ? " (log capped, at least)" : "";
  return `${real} (${parts.length ? `${parts.join(", ")}; ` : ""}non-2xx ${failed}), own checks ${own} excluded${capped}`;
}

/** Push CM3: CF RUM page loads 7d grouped by referrer host -> "N (bing.com 9, facebook.com 2) of M page loads".
 * Own hosts (localley.io and subdomains) and empty referrers (direct, our own checks) are not arrivals. Push NY2: outside
 * loads whose browser RUM reports as "Unknown" are bots; they are counted apart ("unknown-browser N excluded"). */
// Push QA2: the free directory listings (QA1 targets). Their arrivals get their own line, so after 4 weeks
// the listing channel is proven (arrivals > 0) or dropped. Hosts match with or without "www.".
export const LISTING_HOSTS = ["alternativeto.net", "saashub.com", "producthunt.com", "g2.com", "capterra.com", "slant.co", "betalist.com"];

export function listingArrivalsNote(rows) {
  if (!Array.isArray(rows)) return "unknown";
  if (!rows.length) return "unknown (RUM empty)";
  const counts = {};
  for (const row of rows) {
    const host = String(row?.dimensions?.refererHost ?? "").trim().toLowerCase().replace(/^www\./, "");
    const listing = LISTING_HOSTS.find((h) => host === h || host.endsWith(`.${h}`));
    if (!listing) continue;
    if (String(row?.dimensions?.userAgentBrowser ?? "").trim().toLowerCase() === "unknown") continue;
    counts[listing] = (counts[listing] ?? 0) + Number(row?.count || 0);
  }
  const hosts = Object.keys(counts).sort((a, b) => counts[b] - counts[a] || a.localeCompare(b));
  const total = hosts.reduce((sum, h) => sum + counts[h], 0);
  return `${total}${total ? ` (${hosts.map((h) => `${h} ${counts[h]}`).join(", ")})` : ""}`;
}

export function externalArrivalsNote(rows) {
  if (!Array.isArray(rows)) return "unknown";
  // Push PU1: our own checks load pages every day, so an empty RUM answer is a bad read, never "0 of 0".
  if (!rows.length) return "unknown (RUM empty)";
  const counts = {};
  const landing = {};
  let total = 0;
  let dev = 0;
  let unknownBrowser = 0;
  for (const row of rows) {
    const n = Number(row?.count || 0);
    total += n;
    const host = String(row?.dimensions?.refererHost ?? "").trim().toLowerCase().replace(/^www\./, "");
    if (!host || host === "localley.io" || host.endsWith(".localley.io")) continue;
    if (isDevHost(host)) { dev += n; continue; }
    // Push NY2: RUM names no browser for headless crawlers (2026-12-12: 10 m.baidu.com loads = one CN tablet on one page).
    if (String(row?.dimensions?.userAgentBrowser ?? "").trim().toLowerCase() === "unknown") { unknownBrowser += n; continue; }
    counts[host] = (counts[host] ?? 0) + n;
    const path = row?.dimensions?.requestPath;
    if (typeof path === "string" && path) {
      const group = landingGroup(path);
      landing[group] = (landing[group] ?? 0) + n;
    }
  }
  const byCount = (map) => Object.keys(map).sort((a, b) => map[b] - map[a] || a.localeCompare(b));
  const hosts = byCount(counts);
  const external = hosts.reduce((sum, h) => sum + counts[h], 0);
  const pages = byCount(landing).slice(0, 5);
  return `${external}${external ? ` (${hosts.map((h) => `${h} ${counts[h]}`).join(", ")})` : ""} of ${total} page loads`
    + `${pages.length ? `, landing ${pages.map((p) => `${p} ${landing[p]}`).join(", ")}` : ""}${dev ? `, dev ${dev}` : ""}`
    + `${unknownBrowser ? `, unknown-browser ${unknownBrowser} excluded` : ""}`;
}

/** Push QK1: the paid path as page loads 7d from the same CF RUM rows as the arrivals (no new query). Each money page is
 * split by referrer: "site" = came from a localley.io page, "out" = another site, "direct" = no referrer (typed links,
 * bookmarks and our own browser checks). Dev and preview hosts are left out. checkout_start (funnel) is the next step. */
// /pricing/upgrade is the planner limit notice (lib/pricing-checkout.ts PLANNER_UPGRADE_PATH): free accounts that hit the monthly trip cap (QK4).
// Push OD2: /seoul/reservations is the paid USD 15 concierge (CN1).
// localley-seoul-book B7: the free booking checker and its venue answers (grouped as /seoul/book/*) feed the concierge.
export const MONEY_PAGES = ["/pricing", "/pricing/upgrade", "/sign-up", "/sign-in", "/itineraries/preview", "/newsletter", "/seoul/reservations", "/seoul/book", "/seoul/book/*"];
const moneyPath = (path) => (/^\/seoul\/book\/[a-z0-9-]+$/.test(path) ? "/seoul/book/*" : path);
export function moneyPagesNote(rows) {
  if (!Array.isArray(rows)) return "unknown";
  if (!rows.length) return "unknown (RUM empty)";
  const counts = Object.fromEntries(MONEY_PAGES.map((p) => [p, { site: 0, out: 0, direct: 0 }]));
  for (const row of rows) {
    const path = moneyPath(String(row?.dimensions?.requestPath ?? "").split(/[?#]/)[0].replace(/(.)\/+$/, "$1"));
    if (!counts[path]) continue;
    const host = String(row?.dimensions?.refererHost ?? "").trim().toLowerCase().replace(/^www\./, "");
    const n = Number(row?.count || 0);
    if (!host) counts[path].direct += n;
    else if (host === "localley.io" || host.endsWith(".localley.io")) counts[path].site += n;
    else if (!isDevHost(host)) counts[path].out += n;
  }
  return MONEY_PAGES.map((p) => {
    const c = counts[p];
    return `${p} ${c.site + c.out + c.direct} (site ${c.site}, out ${c.out}, direct ${c.direct})`;
  }).join(", ");
}

/** Push DE1: an outside visitor's landing path grouped by page type: /spots/<slug> -> /spots/*, one-segment paths and
 * the planner stay exact, query strings and trailing slashes dropped. Slugs never reach the note. */
export function landingGroup(path) {
  const clean = String(path).split(/[?#]/)[0].replace(/\/+$/, "") || "/";
  if (clean === "/" || clean === "/itineraries/new" || clean === "/seoul/book") return clean;
  if (/^\/seoul\/book\/[a-z0-9-]+$/.test(clean)) return "/seoul/book/*";
  const parts = clean.split("/").filter(Boolean);
  if (!parts.length || !/^[a-z0-9-]{1,40}$/i.test(parts[0])) return "other";
  return parts.length === 1 ? `/${parts[0].toLowerCase()}` : `/${parts[0].toLowerCase()}/*`;
}

/** Push DC1: a referrer from our own machines (local dev, IP literals, previews) is not a visitor from the web. */
export function isDevHost(host) {
  const h = String(host ?? "").trim().toLowerCase().replace(/:\d+$/, "");
  return h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".workers.dev")
    || h.endsWith(".pages.dev") || h.endsWith(".vercel.app") || h.endsWith(".ts.net")
    || /^\d{1,3}(\.\d{1,3}){3}$/.test(h) || h.startsWith("[") || /^[0-9a-f:]+$/.test(h) && h.includes(":");
}

/** Push DB1/DG1: CF RUM planner page loads 7d grouped by same-origin refererPath -> "home a, sign-in b, sign-up c". The
 * auth-page lead link (Push CM1/CN2) is a full page load, so these are visitors who left the account form for the free
 * planner; "home" shows whether the top outside landing page ("/") moves visitors to the free plan; "blog" (Push FC2)
 * counts loads from any Journal post (/blog/<slug>), so the SEO articles show whether they feed the free plan. */
export function authLeadNote(rows) {
  if (!Array.isArray(rows)) return "unknown";
  const counts = { home: 0, blog: 0, "sign-in": 0, "sign-up": 0, spot: 0, city: 0, trending: 0, other: 0 };
  for (const row of rows) {
    const d = row?.dimensions ?? {};
    if (String(d.requestPath ?? "") !== "/itineraries/new") continue;
    const host = String(d.refererHost ?? "").trim().toLowerCase().replace(/^www\./, "");
    if (host !== "localley.io") continue;
    const from = String(d.refererPath ?? "").split(/[?#]/)[0].replace(/\/+$/, "");
    const n = Number(row?.count || 0);
    if (from === "/sign-in" || from === "/sign-up") counts[from.slice(1)] += n;
    else if (from === "") counts.home += n;
    else if (from.startsWith("/blog/")) counts.blog += n;
    // Push QH1: the outside landing pages (spot pages, city hubs, trending) carry plan buttons to the free planner.
    else if (from.startsWith("/spots/city/")) counts.city += n;
    else if (/^\/spots\/[^/]+$/.test(from) && !["/spots/a-z", "/spots/submit", "/spots/submissions"].includes(from)) counts.spot += n;
    else if (from === "/trending" || from.startsWith("/trending/")) counts.trending += n;
    else if (from !== "/itineraries/new") counts.other += n;
  }
  return `home ${counts.home}, blog ${counts.blog}, sign-in ${counts["sign-in"]}, sign-up ${counts["sign-up"]}, `
    + `spot ${counts.spot}, city ${counts.city}, trending ${counts.trending}, other ${counts.other}`;
}

/** Pure: rows from the two databases -> the probe line. */
// Booking plan B8: affiliate clicks by partner + placement. BookableCard tracking ids end in the placement
// (`viator-<code>-spot`); older ids have none and count as "legacy". Own accounts are left out.
// Longest first: "itinerary-day" (Push DR2) itself contains a dash, so match whole suffixes.
export const PLACEMENTS = ["book-spot", "book-city", "az-top", "help-top", "beauty-top", "spot-top", "itinerary-day", "itinerary", "city-hub", "spot-beauty", "spot-spa", "spot", "inline", "checklist", "city-top", "blog-top", "blog", "help", "trending-top", "trending"];
export function bookingClicksNote(rows, internal = new Set(), now = Date.now(), days = 30) {
  if (!Array.isArray(rows)) return "unknown: affiliate_clicks unreadable";
  const from = now - days * DAY;
  const counts = {};
  for (const r of rows) {
    if ((r.event_type ?? "click") !== "click" || (r.clerk_user_id && internal.has(r.clerk_user_id))) continue;
    if (!within(r.created_at, from, now + DAY)) continue;
    const id = String(r.tracking_id ?? "");
    const placement = PLACEMENTS.find((p) => id.endsWith(`-${p}`)) ?? "legacy";
    const key = `${r.partner || "unknown"} ${placement}`;
    counts[key] = (counts[key] ?? 0) + 1;
  }
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  return `${total}${total ? ` (${Object.keys(counts).sort().map((k) => `${k} ${counts[k]}`).join(", ")})` : ""}`;
}

/**
 * Pure (Push YA2): D1 affiliate_clicks rows written by /go/gyg (Push YA1: tracking_id gyg-go-<city>-<src>, own checks,
 * verified bots and automated clients never stored) -> "N (blog a, help b, trending c); cities seoul 2, tokyo 1".
 * 30 days, so GC4/GD4 judge each link source on more than the 7-day Worker log. Internal signed-in users left out.
 */
export const GYG_GO_SOURCES = ["book-spot", "book-city", "az-top", "help-top", "beauty-top", "spot-top", "city-top", "blog-top", "blog", "help", "trending-top", "trending"];
export function gygGoD1Note(rows, internal = new Set(), now = Date.now(), days = 30) {
  if (!Array.isArray(rows)) return "unknown: affiliate_clicks unreadable";
  const from = now - days * DAY;
  const bySrc = new Map();
  const byCity = new Map();
  let total = 0;
  for (const r of rows) {
    if (r.partner !== "getyourguide" || (r.event_type ?? "click") !== "click") continue;
    if (r.clerk_user_id && internal.has(r.clerk_user_id)) continue;
    const id = String(r.tracking_id ?? "");
    const src = GYG_GO_SOURCES.find((p) => id.endsWith(`-${p}`));
    if (!id.startsWith("gyg-go-") || !src || !within(r.created_at, from, now + DAY)) continue;
    const city = id.slice("gyg-go-".length, -(src.length + 1)) || "unknown";
    total += 1;
    bySrc.set(src, (bySrc.get(src) ?? 0) + 1);
    byCity.set(city, (byCity.get(city) ?? 0) + 1);
  }
  if (!total) return "0";
  const srcs = GYG_GO_SOURCES.filter((s) => bySrc.has(s)).map((s) => `${s} ${bySrc.get(s)}`).join(", ");
  const cities = [...byCity].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 8).map(([c, n]) => `${c} ${n}`).join(", ");
  return `${total} (${srcs}); cities ${cities}`;
}

/** Push UA2: spot pages without a booking step, per category, so a new category without a link shows here. */
export function bookingGapsNote(result) {
  if (!result || !Number.isFinite(result.total) || typeof result.gaps !== "object") return "unknown: spots or booking rules unreadable";
  const entries = Object.entries(result.gaps).filter(([, n]) => Number(n) > 0).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const missing = entries.reduce((a, [, n]) => a + Number(n), 0);
  return `${missing} of ${result.total}${missing ? ` (${entries.map(([k, n]) => `${k} ${n}`).join(", ")})` : ""}`;
}

/**
 * Push QF1: new accounts (created in the window) whose first UGC row came within 60 min of account creation.
 * Shows whether the spot chat / review sign-up path (QE1) brings accounts, without a new funnel source.
 */
export function ugcFirstSignups(customers, ugc, from, to, windowMs = 60 * 60 * 1000) {
  const firstPost = new Map();
  for (const r of ugc) {
    const ms = at(r.at);
    if (!r.uid || ms === null) continue;
    if (!firstPost.has(r.uid) || ms < firstPost.get(r.uid)) firstPost.set(r.uid, ms);
  }
  let n = 0;
  for (const u of customers) {
    const created = at(u.createdAt);
    const first = firstPost.get(u.id);
    if (created === null || created < from || created >= to || first === undefined) continue;
    if (first >= created && first - created <= windowMs) n++;
  }
  return n;
}

/**
 * Push OD2: the paid Seoul table-booking concierge (D1 reservation_requests, CN1, live since 2026-12-10). Its USD 15
 * payments are a paid path of their own, so they count as payers and revenue; a confirmed booking is the in-person
 * service in Seoul. Times are unix seconds. Own addresses and refunded rows never count. null = table unreadable.
 */
export function conciergeStats(rows, now = Date.now(), days = 30) {
  if (!Array.isArray(rows)) return null;
  const to = now + DAY;
  const win = (sec, from) => Number.isFinite(Number(sec)) && sec !== null && within(Number(sec) * 1000, from, to);
  const from = now - days * DAY;
  const prevFrom = now - 2 * days * DAY;
  const outside = rows.filter((r) => !isInternal(r.email));
  const isPaid = (r) => r.status === "paid" || r.status === "confirmed";
  const paid = outside.filter((r) => isPaid(r) && win(r.paid_at, from));
  const paidPrev = outside.filter((r) => isPaid(r) && r.paid_at !== null && Number(r.paid_at) * 1000 >= prevFrom && Number(r.paid_at) * 1000 < from);
  const cents = (list) => list.reduce((n, r) => n + Math.max(0, Number(r.amount_cents) || 0), 0);
  const payers = new Set(paid.map((r) => String(r.email).toLowerCase()));
  const payersPrev = new Set(paidPrev.map((r) => String(r.email).toLowerCase()));
  return {
    payers: payers.size,
    payersPrev: payersPrev.size,
    revenue: cents(paid) / 100,
    revenuePrev: cents(paidPrev) / 100,
    repeat: [...payers].filter((e) => payersPrev.has(e)).length,
    confirmed: outside.filter((r) => r.status === "confirmed" && win(r.confirmed_at, from)).length,
    refunded: outside.filter((r) => r.status === "refunded" && win(r.refunded_at, from)).length,
    pending: outside.filter((r) => r.status === "pending_payment" && win(r.created_at, from)).length,
  };
}

/**
 * Push OD5: Stripe subscription money from D1 billing_invoices (signed webhook rows since OD4, 2026-12-13). Live-mode
 * USD invoices of outside owners only (internal = own auth ids + their legacy owner ids). paid_at is unix seconds.
 * $0 trial invoices are no payment and never count. Amounts are gross (refunds are not stored).
 * null = table unreadable. foreign = live invoices in another currency (the probe reports USD only).
 */
export const INVOICES_SINCE = "2026-12-13";
export function invoiceStats(rows, internal = new Set(), now = Date.now(), days = 30) {
  if (!Array.isArray(rows)) return null;
  const from = now - days * DAY;
  const prevFrom = now - 2 * days * DAY;
  const at = (r) => Number(r.paid_at) * 1000;
  const live = rows.filter((r) => Number(r.livemode) === 1 && Number(r.amount_paid) > 0 && r.owner_id && !internal.has(r.owner_id) && Number.isFinite(at(r)));
  const usd = live.filter((r) => String(r.currency).toLowerCase() === "usd");
  const cur = usd.filter((r) => at(r) >= from && at(r) < now + DAY);
  const prev = usd.filter((r) => at(r) >= prevFrom && at(r) < from);
  const cents = (list) => list.reduce((n, r) => n + Math.max(0, Number(r.amount_paid) || 0), 0);
  const payers = new Set(cur.map((r) => r.owner_id));
  const payersPrev = new Set(prev.map((r) => r.owner_id));
  return {
    invoices: cur.length,
    payers: payers.size,
    payersPrev: payersPrev.size,
    revenue: cents(cur) / 100,
    revenuePrev: cents(prev) / 100,
    repeat: [...payers].filter((o) => payersPrev.has(o)).length,
    foreign: live.filter((r) => String(r.currency).toLowerCase() !== "usd" && at(r) >= prevFrom).length,
  };
}

export function summarize({ users, sessions, subscriptions, funnel, links = [], ugc = [], rankings = [], viral = null, subscribers = null, lastEvent = null, indexStatus = null, generateLog = undefined, arrivals = undefined, authLog = undefined, authLead = undefined, clicks = undefined, gygLog = undefined, bookingGaps = undefined, concierge = undefined, invoices = undefined, bookMisses = undefined, phoneOnly = undefined }, now = Date.now()) {
  const from30 = now - 30 * DAY;
  const internal = new Set(users.filter((u) => isInternal(u.email)).map((u) => u.id));
  for (const l of links) if (internal.has(l.authUserId)) internal.add(l.ownerId); // legacy rows carry the owner id
  const customers = users.filter((u) => !internal.has(u.id));
  const active = new Set(sessions.filter((s) => !internal.has(s.userId) && within(s.updatedAt, from30, now + DAY)).map((s) => s.userId));
  // Subscription rows hold the CURRENT state only, so only the current window is known.
  const paying = subscriptions.filter((s) => s.authUserId && !internal.has(s.authUserId) && PAID_TIERS.has(s.tier)
    && PAYING_STATUS.has(s.status) && s.stripeSubscriptionId);
  // Localley newsletter (D1 newsletter_subscribers, double opt-in): confirmed outside addresses only.
  const outside = Array.isArray(subscribers) ? subscribers.filter((r) => !isInternal(r.email)) : null;
  const audience = outside && {
    confirmed: outside.filter((r) => r.status === "confirmed").length,
    signups30: outside.filter((r) => within(Number(r.created_at) * 1000, from30, now + DAY)).length,
  };
  // Push DQ2/GB5: which form builds the audience (source = LocalleySignup source, e.g. city-az, city-hub, spot, preview):
  // 30-day sign-ups per source and how many of them confirmed the double opt-in (the real audience gain).
  const audienceBySource = () => {
    const counts = {};
    for (const r of outside) {
      if (!within(Number(r.created_at) * 1000, from30, now + DAY)) continue;
      const c = (counts[r.source || "site"] ??= { all: 0, confirmed: 0 });
      c.all += 1;
      if (r.status === "confirmed") c.confirmed += 1;
    }
    return Object.keys(counts).sort().map((k) => `${k} ${counts[k].all} (${counts[k].confirmed} confirmed)`).join(", ");
  };
  const recent = (rows, key) => rows.filter((r) => within(r[key], from30, now + DAY));
  // Our own records: viral events (first seen) + their resolved places, and weekly spot rankings.
  const events = viral ? recent(Object.values(viral.events ?? {}), "firstSeen") : null;
  const places = events ? events.reduce((n, e) => n + Object.values(e.places ?? {}).filter((p) => RESOLVED.has(p.status)).length, 0) : null;
  const ranked = recent(rankings, "created_at").length;
  // Push BW2/BX3: starts and payments by source, so an offer change (localley-decisions.md) can read start -> paid.
  // checkout_paid source = the page the checkout started on (Push BX1), "stripe" for older or unknown sessions.
  const funnelFrom = Math.max(from30, Date.parse(`${FUNNEL_REAL_SINCE}T00:00:00Z`));
  const funnelSince = new Date(funnelFrom).toISOString().slice(0, 10);
  // Browser beacon steps only: checkout_paid comes from the signed Stripe webhook, which our checks cannot send.
  const bySource = (step, fallback, from = step === "checkout_paid" ? from30 : funnelFrom) => {
    const counts = {};
    for (const f of funnel) {
      if (f.step !== step || !within(`${f.day}T00:00:00Z`, from, now + DAY)) continue;
      const source = f.source || fallback;
      counts[source] = (counts[source] ?? 0) + Number(f.count || 0);
    }
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    return `${total}${total ? ` (${Object.keys(counts).sort().map((k) => `${k} ${counts[k]}`).join(", ")})` : ""}`;
  };
  // Push OD2: concierge money is exact. Push OD5: subscription money comes from D1 billing_invoices, which holds every
  // paid invoice since INVOICES_SINCE. A window is exact when no subscription payer exists, or when the invoice
  // history covers the whole window (30 d window from 2027-01-12, prev window from 2027-02-11); else null, never a guess.
  const cs = concierge === undefined ? undefined : conciergeStats(concierge, now);
  const inv = invoices === undefined ? undefined : invoiceStats(invoices, internal, now);
  const subPayers = new Set(paying.map((s) => s.authUserId)).size;
  const covered = (fromMs) => fromMs >= Date.parse(`${INVOICES_SINCE}T00:00:00Z`);
  const money = (key) => (cs?.[key] ?? 0) + (inv?.[key] ?? 0);
  const exactNow = Boolean(cs) && inv !== null && !inv?.foreign && (subPayers === 0 || (inv && covered(from30)));
  const exactPrev = Boolean(cs) && Boolean(inv) && !inv.foreign && covered(now - 60 * DAY);
  return {
    app: "Localley",
    currency: "usd",
    paying_30d: subPayers + (cs?.payers ?? 0),
    paying_prev_30d: exactPrev ? cs.payersPrev + inv.payersPrev : null,
    revenue_30d: exactNow ? Math.round(money("revenue") * 100) / 100 : null,
    revenue_prev_30d: exactPrev ? Math.round(money("revenuePrev") * 100) / 100 : null,
    repeat_payers_30d: exactPrev ? cs.repeat + inv.repeat : null,
    active_30d: active.size,
    signups_30d: customers.filter((u) => within(u.createdAt, from30, now + DAY)).length,
    paid_path_live_since: PAID_PATH_LIVE_SINCE,
    proprietary_rows_30d: events ? events.length + places + ranked : null,
    ugc_30d: recent(ugc.filter((r) => r.uid && !internal.has(r.uid)), "at").length,
    owned_audience: audience ? audience.confirmed : null,
    in_person_30d: cs ? cs.confirmed : null,
    notes: `paying = active/past_due Pro/Premium Stripe subscriptions now (D1 legacy_subscriptions, own accounts excluded); `
      + `browser funnel steps counted from ${funnelSince} (collector skips own checks since ${FUNNEL_REAL_SINCE}); `
      + `checkout_paid funnel events 30d: ${bySource("checkout_paid", "stripe")}; `
      + `checkout_start funnel events 30d: ${bySource("checkout_start", "other")}; `
      // Push DH1: the wizard beacon also sees client (soft) navigations, which CF RUM page loads miss.
      + `planner_start funnel events 30d: ${bySource("planner_start", "other")}; `
      // Push BH3: the Generate click, so the drop shows before or after the plan request.
      + `plan_requested funnel events 30d: ${bySource("plan_requested", "other")}; `
      + `trip_generated funnel events 30d: ${bySource("trip_generated", "other")}; `
      // Push AN2: the last day the collector counted anything, so "beacons broken" and "no visitors" look different.
      + `last counted event day (UTC; own checks are not counted): funnel ${lastEvent?.funnel ?? "unknown"}, spot cards ${lastEvent?.cards ?? "unknown"}; `
      + `${indexNote(indexStatus, now)}; `
      // Push CE3: tells "no visitors" from "visitors who stop" (no funnel step needed, so no D1 migration).
      + (generateLog === undefined ? "" : `real trip generate calls 7d (Worker log): ${generateCallsNote(generateLog)}; planner no-spots errors 7d by city: ${plannerErrorsNote(generateLog)}; `)
      // Push CM3: search arrivals next to sign-ups, so "no visitors" and "visitors who do not pay" look different.
      + (arrivals === undefined ? "" : `external arrivals 7d (CF RUM, referrer not localley.io): ${externalArrivalsNote(arrivals)}; `)
      + (arrivals === undefined ? "" : `listing arrivals 7d (CF RUM, referrer = a directory listing): ${listingArrivalsNote(arrivals)}; `)
      // Push QK1: the paid path page by page, so a 0 checkout_start shows which step loses the visitors.
      + (arrivals === undefined ? "" : `money page loads 7d (CF RUM, by referrer; RUM is sampled and the localley.io site is "lite", so EU visitors are not counted): ${moneyPagesNote(arrivals)}; `)
      // Push CN1: the sign-up step: visitors who try the account form, next to the arrivals above.
      + (authLog === undefined ? "" : `real auth attempts 7d (Worker log, POST /api/auth sign-up/sign-in): ${authAttemptsNote(authLog)}; `)
      + (bookMisses === undefined ? "" : `/seoul/book searches with no answer 7d (Worker log): ${bookMissesNote(bookMisses)}; `)
      + (phoneOnly === undefined ? "" : `/seoul/book phone-only results with the USD 15 link 7d (Worker log): ${phoneOnlyNote(phoneOnly)}; `)
      // Push DB1: the auth-page lead link to the free planner, read at the 2026-12-19 offer check.
      + (authLead === undefined ? "" : `planner loads by same-origin referring page 7d (CF RUM refererPath): ${authLeadNote(authLead)}; `)
      // Booking plan B8: which booking placement earns clicks (bookings themselves live in partner reports).
      + (clicks === undefined ? "" : `booking clicks 30d by partner + placement (D1 affiliate_clicks): ${bookingClicksNote(clicks, internal, now)}; `)
      // Push BK1: the same clicks over 7 days (the "Book near" block: placements book-spot / book-city).
      + (clicks === undefined ? "" : `booking clicks 7d by partner + placement (D1 affiliate_clicks): ${bookingClicksNote(clicks, internal, now, 7)}; `)
      // Push PJ1: GetYourGuide redirects from the static blog/help links, counted server-side (no browser JS needed).
      + (gygLog === undefined ? "" : `gyg go clicks 7d (Worker log, GET /go/gyg 302): ${gygGoClicksNote(gygLog)}; `)
      // Push YA2: the same redirects from D1 (stored since YA1), 30 days per source and city.
      + (clicks === undefined ? "" : `gyg go clicks 30d (D1 affiliate_clicks, stored since 2026-12-05): ${gygGoD1Note(clicks, internal, now)}; `)
      // Push UA2: lib/booking/gyg rules over the visible D1 spots (stations, stops and piers stay without one).
      + (bookingGaps === undefined ? "" : `spot pages without a booking step (D1 visible spots, lib/booking/gyg rules): ${bookingGapsNote(bookingGaps)}; `)
      + (cs === undefined ? "" : cs === null ? "concierge (D1 reservation_requests): unreadable; "
        : `concierge 30d (D1 reservation_requests, USD 15 Seoul table booking, own addresses excluded): paid ${cs.payers} payers USD ${cs.revenue}, `
          + `confirmed ${cs.confirmed}, refunded ${cs.refunded}, unpaid requests ${cs.pending}; prev 30d paid ${cs.payersPrev} USD ${cs.revenuePrev}; `)
      + (inv === undefined ? "" : inv === null ? "subscription invoices (D1 billing_invoices): unreadable; "
        : `subscription invoices 30d (D1 billing_invoices, live USD > 0, own owners excluded, gross before refunds): ${inv.invoices} paid by ${inv.payers} payers USD ${inv.revenue}; prev 30d ${inv.payersPrev} payers USD ${inv.revenuePrev}${inv.foreign ? `; ${inv.foreign} live non-USD invoices (revenue null)` : ""}; `)
      + `revenue = concierge + subscription invoices (gross, before refunds); invoice history since ${INVOICES_SINCE}, so revenue_30d is null while a subscription payer exists before 2027-01-12, and prev/repeat/paying_prev are null before 2027-02-11; `
      + `proprietary = ${events ? `${events.length} viral events + ${places} resolved places` : "viral archive missing"} + ${ranked} weekly rankings; `
      + `UGC-first sign-ups 30d (first post within 60 min of account creation): ${ugcFirstSignups(customers, ugc, from30, now + DAY)}; `
      + `ugc = questions/answers/reviews/tips/social submissions/spot-room messages; owned_audience = ${audience
        ? `confirmed Localley newsletter subscribers, own addresses excluded (${audience.signups30} signups 30d${audience.signups30 ? ` by source: ${audienceBySource()}` : ""})` : "null: newsletter table unreadable"}; `
      + `in_person = ${cs ? "concierge bookings confirmed in 30d (a table held for the guest in Seoul)" : "null: concierge table unreadable"}`,
  };
}

export function token() {
  if (process.env.CLOUDFLARE_API_TOKEN) return process.env.CLOUDFLARE_API_TOKEN;
  const line = readFileSync(join(homedir(), "secrets/keys.env"), "utf8").split("\n").find((l) => l.startsWith("CLOUDFLARE_API_TOKEN="));
  if (!line) throw new Error("CLOUDFLARE_API_TOKEN missing");
  return line.slice("CLOUDFLARE_API_TOKEN=".length).trim().replace(/^["']|["']$/g, "");
}

export async function select(database, sql, auth) {
  if (!/^\s*select\b/i.test(sql)) throw new Error("read-only probe: SELECT only");
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/d1/database/${database}/query`, {
    method: "POST", headers: { authorization: `Bearer ${auth}`, "content-type": "application/json" }, body: JSON.stringify({ sql }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.success) throw new Error(`D1 HTTP ${response.status}`);
  return body.result?.[0]?.results ?? [];
}

/** Read-only Worker observability query: the last 7 days of generate calls. null when the log cannot be read. */
async function generateEvents(auth, now = Date.now()) {
  return logEvents(auth, "/api/itineraries/generate", now);
}

/** Push CN1: the last 7 days of auth POSTs. Two queries: an "includes" value that ends in "-" matched 3 of 21 events. */
async function authEvents(auth, now = Date.now()) {
  const [up, inn] = await Promise.all([logEvents(auth, "/api/auth/sign-up", now), logEvents(auth, "/api/auth/sign-in", now)]);
  return up && inn ? [...up, ...inn] : null;
}

/** Push QJ1: one 7-day telemetry query answers HTTP 504 after ~5.5 s (2026-12-09; 5 days 200, 3 days 200).
 * Read the window in 1-day slices, one after another, with one retry per slice; merge the events.
 * null when a slice fails twice, so a partial week never reads as a real (too low) count. */
export async function sliceEvents(readWindow, now, days = 7) {
  const events = [];
  for (let i = 0; i < days; i += 1) {
    const from = now - (i + 1) * DAY;
    const to = now - i * DAY;
    let slice = await readWindow(from, to);
    if (!slice) slice = await readWindow(from, to);
    if (!slice) return null;
    events.push(...slice);
  }
  return events;
}

export async function logEvents(auth, path, now) {
  return sliceEvents((from, to) => logWindow(auth, path, from, to), now);
}

async function logWindow(auth, path, from, to) {
  try {
    const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/workers/observability/telemetry/query`, {
      method: "POST", headers: { authorization: `Bearer ${auth}`, "content-type": "application/json" },
      body: JSON.stringify({ queryId: "adhoc", view: "events", limit: LOG_LIMIT, timeframe: { from, to },
        parameters: { filters: [
          // One filter only: on 2026-11-22 a second filter (method or scriptName) cut 24 matching calls to 4.
          { key: "$workers.event.request.url", operation: "includes", value: path, type: "string" },
        ] } }),
    });
    const body = await response.json().catch(() => ({}));
    return response.ok && body.success ? body.result?.events?.events ?? [] : null;
  } catch {
    return null;
  }
}

/**
 * Pure (B6, localley-seoul-book.md): Worker log events of GET /api/seoul/book/miss?q= -> "N (top: name 3, other 2), own
 * checks e excluded". A miss is a restaurant name a visitor searched on /seoul/book that we have not checked yet;
 * the top names go to the research queue. Only localley.io hosts count. null = log unreadable.
 */
export function bookMissesNote(events, top = 8) {
  if (!Array.isArray(events)) return "unknown: Worker log unreadable";
  let own = 0;
  const names = new Map();
  for (const e of events) {
    const request = e?.$workers?.event?.request;
    if (!request?.cf || request.method !== "GET") continue;
    let url;
    try { url = new URL(request.url); } catch { continue; }
    if (url.hostname !== "localley.io" && !url.hostname.endsWith(".localley.io")) continue;
    if (url.pathname !== "/api/seoul/book/miss") continue;
    if (ownCall(request.cf)) { own += 1; continue; }
    const name = (url.searchParams.get("q") ?? "").trim().toLowerCase().slice(0, 60);
    if (name.length < 2) continue;
    names.set(name, (names.get(name) ?? 0) + 1);
  }
  const total = [...names.values()].reduce((a, b) => a + b, 0);
  const list = [...names].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, top).map(([n, c]) => `${n} ${c}`).join(", ");
  return `${total}${list ? ` (top: ${list})` : ""}, own checks ${own} excluded`;
}

/**
 * Pure (B17, localley-seoul-book.md): Worker log events of GET /api/seoul/book/step?s=view|click|form -> counts of the
 * paid link on phone-only results. Own checks and verified bots are left out. null = log unreadable.
 */
export function phoneOnlySteps(events) {
  if (!Array.isArray(events)) return null;
  const steps = { view: 0, click: 0, form: 0 };
  for (const e of events) {
    const request = e?.$workers?.event?.request;
    if (!request?.cf || request.method !== "GET") continue;
    let url;
    try { url = new URL(request.url); } catch { continue; }
    if (url.hostname !== "localley.io" && !url.hostname.endsWith(".localley.io")) continue;
    if (url.pathname !== "/api/seoul/book/step") continue;
    if (ownCall(request.cf) || request.cf.verifiedBotCategory) continue;
    const step = url.searchParams.get("s");
    if (step && Object.hasOwn(steps, step)) steps[step] += 1;
  }
  return steps;
}

export function phoneOnlyNote(events) {
  const s = phoneOnlySteps(events);
  return s ? `views ${s.view}, link clicks ${s.click}, form starts ${s.form}` : "unknown: Worker log unreadable";
}

/** Push DB1: read-only CF RUM planner page loads 7d by same-origin referrer path. null when it cannot be read. */
async function rumAuthLead(auth, now = Date.now()) {
  const since = new Date(now - 7 * DAY).toISOString().slice(0, 10);
  const query = `{viewer{accounts(filter:{accountTag:"${ACCOUNT}"}){rumPageloadEventsAdaptiveGroups(limit:100,`
    + `filter:{date_geq:"${since}",requestHost_like:"%localley.io",requestPath:"/itineraries/new"}){count dimensions{refererHost refererPath requestPath}}}}}`;
  try {
    const response = await fetch("https://api.cloudflare.com/client/v4/graphql", {
      method: "POST", headers: { authorization: `Bearer ${auth}`, "content-type": "application/json" }, body: JSON.stringify({ query }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok || body.errors?.length) return null;
    return body.data?.viewer?.accounts?.[0]?.rumPageloadEventsAdaptiveGroups ?? null;
  } catch {
    return null;
  }
}

/** Push PU1: CF RUM GraphQL sometimes answers empty or fails once (scan 2026-12-07: "0 of 0", re-run "4 of 36").
 * Run the read again once when the first answer is null or an empty list; return the second answer. */
export async function rumRetry(read) {
  const first = await read();
  if (Array.isArray(first) && first.length) return first;
  return read();
}

/** Read-only CF RUM (Web Analytics) query: page loads 7d by referrer host and landing path (Push DE1). null when it cannot be read. */
async function rumArrivals(auth, now = Date.now()) {
  const since = new Date(now - 7 * DAY).toISOString().slice(0, 10);
  const query = `{viewer{accounts(filter:{accountTag:"${ACCOUNT}"}){rumPageloadEventsAdaptiveGroups(limit:5000,`
    + `filter:{date_geq:"${since}",requestHost_like:"%localley.io"}){count dimensions{refererHost requestPath userAgentBrowser}}}}}`;
  try {
    const response = await fetch("https://api.cloudflare.com/client/v4/graphql", {
      method: "POST", headers: { authorization: `Bearer ${auth}`, "content-type": "application/json" }, body: JSON.stringify({ query }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok || body.errors?.length) return null;
    return body.data?.viewer?.accounts?.[0]?.rumPageloadEventsAdaptiveGroups ?? null;
  } catch {
    return null;
  }
}

/** Push UA2: run lib/booking/gaps over the visible spots through tsx (same rules as the page). null when it fails. */
async function bookingGapCounts(auth) {
  try {
    const spots = await select(APP_DB, "SELECT json_extract(name, '$.en') AS name, category, city, subcategories FROM spots WHERE visible = 1", auth);
    const app = resolve(dirname(fileURLToPath(import.meta.url)), "..");
    const run = spawnSync(join(app, "node_modules/.bin/tsx"), [join(app, "scripts/booking-gaps.ts")],
      { cwd: app, input: JSON.stringify(spots), encoding: "utf8", timeout: 60_000 });
    return run.status === 0 ? JSON.parse(run.stdout) : null;
  } catch {
    return null;
  }
}

async function main() {
  const auth = token();
  const lastDay = (table) => select(AUTH_DB, `SELECT max(day) AS day FROM ${table}`, auth).then((r) => r[0]?.day ?? null, () => null);
  const [users, sessions, funnel, subscriptions, links, ugc, rankings, subscribers, funnelDay, cardsDay, generateLog, arrivals, authLog, authLead, clicks, gygLog, bookingGaps, concierge, invoices, bookMisses, phoneOnly] = await Promise.all([
    select(AUTH_DB, "SELECT id, email, createdAt FROM user", auth),
    select(AUTH_DB, "SELECT userId, updatedAt FROM session WHERE updatedAt >= strftime('%Y-%m-%dT%H:%M:%fZ','now','-31 days')", auth),
    select(AUTH_DB, "SELECT day, step, source, count FROM funnel_events_daily WHERE step IN ('checkout_paid', 'checkout_start', 'plan_requested', 'planner_start', 'trip_generated')", auth),
    select(APP_DB, `SELECT l.authUserId, s.tier, s.status, s.stripeSubscriptionId FROM legacy_subscriptions s
      LEFT JOIN identity_links l ON l.ownerId = s.ownerId`, auth),
    select(APP_DB, "SELECT authUserId, ownerId FROM identity_links", auth),
    Promise.all(ugcQueries().map((sql) => select(APP_DB, sql, auth))).then((parts) => parts.flat()),
    select(APP_DB, "SELECT created_at FROM weekly_city_spot_rankings", auth),
    // Unknown (null), not zero, when the table is not there yet or the read fails.
    select(APP_DB, "SELECT email, status, source, created_at FROM newsletter_subscribers", auth).catch(() => null),
    lastDay("funnel_events_daily"), lastDay("spot_card_events_daily"), generateEvents(auth), rumRetry(() => rumArrivals(auth)), authEvents(auth), rumRetry(() => rumAuthLead(auth)),
    select(APP_DB, "SELECT partner, tracking_id, event_type, clerk_user_id, created_at FROM affiliate_clicks WHERE created_at >= strftime('%Y-%m-%dT%H:%M:%fZ','now','-31 days')", auth).catch(() => null),
    logEvents(auth, "/go/gyg", Date.now()),
    bookingGapCounts(auth),
    select(APP_DB, "SELECT email, status, amount_cents, created_at, paid_at, confirmed_at, refunded_at FROM reservation_requests", auth).catch(() => null),
    select(APP_DB, "SELECT owner_id, amount_paid, currency, livemode, paid_at FROM billing_invoices WHERE paid_at >= strftime('%s','now','-61 days')", auth).catch(() => null),
    logEvents(auth, "/api/seoul/book/miss", Date.now()),
    logEvents(auth, "/api/seoul/book/step", Date.now()),
  ]);
  const viral = existsSync(VIRAL_STATE) ? JSON.parse(readFileSync(VIRAL_STATE, "utf8")) : null;
  let indexStatus = null;
  try { indexStatus = JSON.parse(readFileSync(INDEX_STATE, "utf8")); } catch { /* no run yet: the note says unknown */ }
  process.stdout.write(`${JSON.stringify(summarize({ users, sessions, subscriptions, funnel, links, ugc, rankings, viral, subscribers, lastEvent: { funnel: funnelDay, cards: cardsDay }, indexStatus, generateLog, arrivals, authLog, authLead, clicks, gygLog, bookingGaps, concierge, invoices, bookMisses, phoneOnly }))}\n`);
}

// realpath: the probe also runs through symlinked checkouts, where argv[1] is not the resolved module path.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(resolve(process.argv[1]))).href) {
  main().catch((error) => { process.stderr.write(`business-metrics: ${error.message}\n`); process.exit(1); });
}
