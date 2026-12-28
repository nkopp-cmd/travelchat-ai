// Pure rules of the daily funnel report (localley-seoul-book B12): arrivals by channel -> checks -> concierge -> payments.
import { conciergeStats, invoiceStats, isDevHost, isInternal } from "../business-metrics.mjs";

const DAY = 86_400_000;
const AI_HOSTS = /(^|\.)(chatgpt\.com|openai\.com|perplexity\.ai|claude\.ai|gemini\.google\.com|copilot\.microsoft\.com)$/;

/** utm_source wins over the referrer host; search engines, AI assistants and social hosts get one short name each. */
export function channelOf(source, host) {
  const s = String(source || host || "").trim().toLowerCase().replace(/^www\./, "");
  if (!s) return "unknown";
  if (s === "share") return "partner share";
  if (AI_HOSTS.test(s)) return "AI assistants";
  if (/^google(\.|$)|(^|\.)google\.[a-z.]+$/.test(s)) return "Google";
  if (/(^|\.)tiktok(\.com)?$/.test(s)) return "TikTok";
  if (/(^|\.)instagram(\.com)?$/.test(s)) return "Instagram";
  return s;
}

const isBookPath = (path) => /^\/seoul\/book(\/|$)/.test(String(path ?? ""));

/** Referral dataset rows {source, host, path, d1, d7} -> totals per channel, plus the landings on the booking checker. */
export function arrivals(rows) {
  if (!Array.isArray(rows)) return null;
  const channels = new Map();
  const sum = { d1: 0, d7: 0, book1: 0, book7: 0 };
  for (const r of rows) {
    if (!r.source && isDevHost(r.host)) continue;
    const d1 = Number(r.d1) || 0;
    const d7 = Number(r.d7) || 0;
    const name = channelOf(r.source, r.host);
    const c = channels.get(name) ?? { name, d1: 0, d7: 0 };
    c.d1 += d1; c.d7 += d7;
    channels.set(name, c);
    sum.d1 += d1; sum.d7 += d7;
    if (isBookPath(r.path)) { sum.book1 += d1; sum.book7 += d7; }
  }
  return { ...sum, channels: [...channels.values()].sort((a, b) => b.d7 - a.d7 || a.name.localeCompare(b.name)) };
}

/** RUM rows {count, dimensions{refererHost, requestPath}} -> page loads opened from another Localley page.
 * Outside landings come from the referral dataset (RUM undercounts them); loads without a referrer hold our own checks. */
export function pageLoads(rows, matches) {
  if (!Array.isArray(rows)) return null;
  let n = 0;
  for (const r of rows) {
    const host = String(r?.dimensions?.refererHost ?? "").trim();
    if (!/(^|\.)localley\.io$/i.test(host) || !matches(String(r?.dimensions?.requestPath ?? ""))) continue;
    n += Number(r.count) || 0;
  }
  return n;
}

/** Outside concierge requests (paid or not) created in the last `days`. */
export function requestCount(rows, now, days) {
  if (!Array.isArray(rows)) return null;
  return rows.filter((r) => !isInternal(r.email) && Number(r.created_at) * 1000 >= now - days * DAY).length;
}

/** B17: outside concierge requests of the last `days` for phone-only venues, and how many were paid. The table keeps no
 * link source, so a request from the venue page counts too. */
export function venueRequests(rows, names, now, days) {
  if (!Array.isArray(rows)) return null;
  const wanted = names.map((name) => name.toLowerCase());
  const recent = rows.filter((r) => !isInternal(r.email) && Number(r.created_at) * 1000 >= now - days * DAY
    && wanted.some((name) => String(r.venue ?? "").toLowerCase().includes(name)));
  return { requests: recent.length, paid: recent.filter((r) => r.status === "paid" || r.status === "confirmed").length };
}

const n = (v) => (v === null || v === undefined ? "unknown" : String(v));
const pair = (a, b) => `${n(a)} (7 days: ${n(b)})`;

export function reportText({ referrals, rum1, rum7, misses, phoneOnly, phoneOnlyNames = [], concierge, invoices, internal, subscribers, now = Date.now() }) {
  const a = arrivals(referrals);
  const book = isBookPath;
  const desk = (path) => path.replace(/\/$/, "") === "/seoul/reservations";
  const c1 = conciergeStats(concierge, now, 1);
  const c7 = conciergeStats(concierge, now, 7);
  // Without the owner list our own test payments would read as sales, so the count is unknown then.
  const i1 = internal ? invoiceStats(invoices, internal, now, 1) : null;
  const i7 = internal ? invoiceStats(invoices, internal, now, 7) : null;
  const calls = venueRequests(concierge, phoneOnlyNames, now, 14);
  const paid = (c, i) => (c && i ? `${c.payers + i.payers}, USD ${Math.round((c.revenue + i.revenue) * 100) / 100}` : "unknown");
  const lines = [
    "Last 24 hours, own checks excluded.",
    `1. Arrivals from other sites: ${pair(a?.d1, a?.d7)}.`,
    ...(a?.channels ?? []).slice(0, 6).map((c) => `- ${c.name}: ${c.d1} (7 days: ${c.d7})`),
    `2. Booking checker, opened from other sites: ${pair(a?.book1, a?.book7)}.`,
    `- Opened from another Localley page: ${pair(pageLoads(rum1, book), pageLoads(rum7, book))}`,
    `- Searched, not in our list (7 days): ${misses}`,
    `- Phone-only restaurants, USD 15 link (7 days): ${phoneOnly ?? "unknown"}`,
    `- Requests for these restaurants, all pages (14 days): ${n(calls?.requests)}, paid: ${n(calls?.paid)}`,
    `3. Concierge page, opened from another Localley page: ${pair(pageLoads(rum1, desk), pageLoads(rum7, desk))}.`,
    `- Requests: ${pair(requestCount(concierge, now, 1), requestCount(concierge, now, 7))}`,
    `4. Payers: ${paid(c1, i1)} (7 days: ${paid(c7, i7)}).`,
    `Newsletter subscribers: ${n(subscribers)}.`,
  ];
  return lines.join("\n");
}
