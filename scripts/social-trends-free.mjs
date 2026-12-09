#!/usr/bin/env node
// Localley weekly social trends from FREE sources (Nils 2026-12-09 "go": stop paying Apify). Runs on the agent host
// (HYBRID RULE), daily from cron before the Worker's 05:00 UTC /api/cron/refresh-weekly-social-trends, which now only
// builds the city rankings from the rows this job writes (lib/weekly-social-trends.ts, no Apify call without
// APIFY_PAID_SOURCES_ENABLED).
//
// Sources (same D1 rows the Apify actors produced, so the Worker's ranking build is unchanged):
//   - TikTok via yt-dlp (no login, no paid API). TikTok has no free search, so every city keeps a creator pool:
//     Naver video search "site:tiktok.com <city> travel|hidden gems|food" (weekly, as vb.py does) names creators;
//     each run lists the latest videos of the best CREATORS_PER_CITY creators (yt-dlp --flat-playlist: caption, time,
//     views, likes, comments, shares, saves). A video counts for a city only when it was published in the current week
//     and its caption or its TikTok location tag names the city. The video page gives the location tag (poi) = the
//     place hint, which also feeds weekly_social_spot_leads (max 3 pending per city, like the Worker).
//   - YouTube only through the official YouTube Data API v3 when YOUTUBE_API_KEY is set (else the week's youtube run
//     row is written as skipped, attempt 3, so the ranking build does not wait for it).
//   - Instagram skipped (official Graph API token pending): run row written as skipped, attempt 3.
// Writes: weekly_social_content (upsert, 16 columns -> 6 rows per statement, max 100 bind variables),
// weekly_social_spot_leads, weekly_social_trend_runs (one free:* row per week + platform; an existing Apify row for the
// week is left as it is). Dry run unless --apply.
//
// Usage: node scripts/social-trends-free.mjs [--apply] [--city <slug>] [--rediscover]
// Needs: CLOUDFLARE_API_TOKEN (D1), uv (yt-dlp + curl_cffi through `uv run`), optional YOUTUBE_API_KEY.

import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";

const run$ = promisify(execFile);
const ACCOUNT = "664f242340bcec2f32daaeee15f58bde";
const APP_DB = "f1cc916b-5606-443f-9c4f-695c4ccc4a63"; // localley-app (production)
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const STATE_FILE = join(homedir(), ".local/state/localley/social-trends-free.json");
const UV = process.env.UV_BIN || join(homedir(), ".local/bin/uv");

export const CREATORS_PER_CITY = 8;
export const VIDEOS_PER_CREATOR = 15;
export const MIN_CREATORS = 4; // fewer known creators -> Naver discovery runs again before the weekly turn
export const DISCOVER_DAYS = 7;
export const MAX_MISSES = 2; // a creator who never named the city in MAX_MISSES listings is dropped
export const MAX_LISTINGS = 260; // yt-dlp creator listings per run
export const LIST_CHUNK = 20;
export const MAX_POI_FETCHES = 400; // first real run (2026-12-09) spent 150 on low-view posts of two cities
export const MIN_VIEWS = 500; // below this a post is noise, not a trend signal (Apify sorted by most liked)
export const YOUTUBE_RESULTS = 12;
export const MAX_CONTENT_TEXT = 4000;
export const MAX_PENDING_LEADS_PER_CITY = 3; // same bound as the Worker's upsertContentItems
export const FREE_ACTORS = { tiktok: "free:yt-dlp-tiktok", youtube: "free:youtube-data-api", instagram: "free:instagram-graph-api" };
const WEEK_MS = 7 * 86400000;

/** Local-script names the city list does not carry (captions in Korean, Japanese, Chinese, Thai). */
export const ALIASES = {
  seoul: ["서울", "首尔", "首爾", "ソウル"], busan: ["부산", "釜山", "プサン"], jeju: ["제주", "済州", "济州", "濟州", "チェジュ"],
  gyeongju: ["경주", "慶州", "庆州"], tokyo: ["東京", "도쿄"], osaka: ["大阪", "오사카"], kyoto: ["京都", "교토"], nara: ["奈良"],
  kanazawa: ["金沢", "가나자와"], sapporo: ["札幌", "삿포로"], okinawa: ["沖縄", "오키나와"], taipei: ["台北", "臺北", "타이베이"],
  keelung: ["基隆"], yilan: ["宜蘭", "宜兰"], "hong-kong": ["香港", "홍콩", "hongkong"], bangkok: ["กรุงเทพ", "방콕"],
  "chiang-mai": ["เชียงใหม่", "치앙마이", "chiangmai"], phuket: ["ภูเก็ต", "푸켓"], singapore: ["싱가포르", "新加坡"],
  "kuala-lumpur": ["쿠알라룸푸르", "吉隆坡"], hanoi: ["하노이", "河内", "河內", "hà nội", "ha noi"],
  "ho-chi-minh": ["saigon", "sài gòn", "호치민", "hồ chí minh", "hcmc"], "da-nang": ["다낭", "danang", "đà nẵng", "岘港", "峴港"],
  "hoi-an": ["호이안", "hoian", "hội an", "会安", "會安"], penang: ["페낭", "槟城", "檳城"], manila: ["마닐라"],
  "bali-ubud": ["ubud", "우붓"], "bali-canggu": ["canggu", "짱구"], "siem-reap": ["씨엠립", "siemreap"],
  "luang-prabang": ["루앙프라방", "luangprabang"],
};
const COUNTRY_WORDS = ["korea", "south korea", "japan", "thailand", "vietnam", "viet nam", "taiwan", "malaysia", "philippines",
  "singapore", "hong kong", "china", "indonesia", "bali", "cambodia", "laos", "city", "island", "province", "prefecture",
  "special", "metropolitan", "district", "of", "the", "市", "島", "도", "한국", "대한민국", "日本", "台灣", "台湾"];

/** Lowercase, NFKC, every non letter/number run -> one space (lib/weekly-social-trends.ts normalizeSearchText). */
export const normalizeText = (v) => String(v ?? "").normalize("NFKC").toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Every city of lib/cities.ts: { slug, name, country, isEnabled, neighborhoods }. */
export function parseScoutCities(source) {
  const out = [];
  for (const block of source.split(/\n\s*\{\s*\n\s*slug:\s*"/).slice(1)) {
    const slug = /^([a-z0-9-]+)"/.exec(block)?.[1];
    const name = /\bname:\s*"([^"]+)"/.exec(block)?.[1];
    const country = /\bcountry:\s*"([^"]+)"/.exec(block)?.[1];
    if (!slug || !name || !country) continue;
    const nb = /\bneighborhoods:\s*\[([\s\S]*?)\]/.exec(block)?.[1] ?? "";
    out.push({ slug, name, country, isEnabled: /\bisEnabled:\s*true\b/.test(block), neighborhoods: [...nb.matchAll(/"([^"]+)"/g)].map((m) => m[1]) });
  }
  return out;
}

/** Search name for Naver ("Ubud, Bali" -> "Ubud"). */
export const searchName = (city) => city.name.split(",")[0].trim();

/** Normalized names a caption or location may use for the city. */
export function cityTerms(city) {
  const base = [city.name, searchName(city), city.slug.replace(/-/g, " "), city.name.replace(/\s+city$/i, ""), ...(ALIASES[city.slug] ?? [])];
  return [...new Set(base.map(normalizeText).filter(Boolean))];
}

/** True when the text names the city: a whole word/phrase, a longer hashtag that contains it (#seoultravel), or a
 * CJK/Hangul/Thai name anywhere (those scripts carry no spaces). Short Latin names (Nara) must stand alone. */
export function namesCity(text, city) {
  const norm = normalizeText(text);
  if (!norm) return false;
  const padded = ` ${norm} `, words = norm.split(" ");
  return cityTerms(city).some((term) => {
    if (/[^\p{Script=Latin}\p{N}\s]/u.test(term)) return norm.includes(term);
    if (padded.includes(` ${term} `)) return true;
    const compact = term.replace(/\s+/g, "");
    return compact.length >= 5 && words.some((w) => w.length > compact.length && w.includes(compact));
  });
}

/** Monday (UTC) of the week, like getWeekStart in lib/weekly-social-trends.ts. */
export function weekStartOf(now = new Date()) {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const day = d.getUTCDay();
  d.setUTCDate(d.getUTCDate() - (day === 0 ? 6 : day - 1));
  return d.toISOString().slice(0, 10);
}

export function inWeek(iso, weekStart) {
  const t = Date.parse(iso), s = Date.parse(`${weekStart}T00:00:00Z`);
  return Number.isFinite(t) && t >= s && t < s + WEEK_MS;
}

/** Same weights as the Worker's engagementValue. */
export const engagement = (r) => r.viewCount + r.likeCount * 8 + r.commentCount * 12 + r.shareCount * 20 + r.saveCount * 16;
const count = (v) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Math.floor(Number(v)) : 0);

/** A location label that only names a city, country, neighbourhood or district is no place ("Seoul, South Korea"). */
export function isVagueHint(value, cities) {
  let rest = ` ${normalizeText(value)} `;
  const phrases = [...new Set([...cities.flatMap((c) => [...cityTerms(c), normalizeText(c.country), ...c.neighborhoods.map(normalizeText)]),
    ...COUNTRY_WORDS.map(normalizeText)].filter(Boolean))].sort((a, b) => b.length - a.length);
  for (const p of phrases) rest = rest.split(` ${p} `).join(" ");
  return rest.split(" ").filter((t) => t && !/^[가-힣]{1,4}(동|구|시|군)$/.test(t) && !/^\d+$/.test(t) && !/(district|gu|dong|ward|ku)$/.test(t)).length === 0;
}

/** TikTok location tag -> place hint (3..160 chars), or null when missing or vague. */
export function placeHintOf(poi, cities) {
  const name = String(poi?.name ?? "").replace(/\s+/g, " ").trim().slice(0, 160);
  if (name.length < 3 || /^(travel|tourism|hidden gems?|food|nightlife|things to do)$/i.test(name)) return null;
  return isVagueHint(name, cities) ? null : name;
}

/** One yt-dlp flat-playlist entry of a creator -> content row for the city, or null (other week, other city, no id). */
export function tiktokRow(entry, handle, city, weekStart, { poi = null, cities = [] } = {}) {
  const id = String(entry?.id ?? "");
  const ts = Number(entry?.timestamp);
  if (!/^\d{15,20}$/.test(id) || !Number.isFinite(ts) || !/^@[A-Za-z0-9._]+$/.test(handle)) return null;
  const publishedAt = new Date(ts * 1000).toISOString();
  if (!inWeek(publishedAt, weekStart)) return null;
  const caption = String(entry.description || entry.title || "").trim();
  const where = [poi?.name, poi?.address, poi?.city].filter(Boolean).join(" ");
  if (!namesCity(caption, city) && !namesCity(where, city)) return null;
  if (count(entry.view_count) < MIN_VIEWS) return null;
  const placeHint = poi ? placeHintOf(poi, cities) : null;
  return {
    weekStart, citySlug: city.slug, platform: "tiktok", externalId: id, canonicalUrl: `https://www.tiktok.com/${handle}/video/${id}`,
    contentText: [placeHint, caption].filter(Boolean).join("\n").slice(0, MAX_CONTENT_TEXT), placeHint, publishedAt,
    viewCount: count(entry.view_count), likeCount: count(entry.like_count), commentCount: count(entry.comment_count),
    shareCount: count(entry.repost_count), saveCount: count(entry.save_count),
  };
}

/** YouTube Data API video (snippet + statistics) -> content row for the searched city, or null. */
export function youtubeRow(video, city, weekStart) {
  const id = String(video?.id ?? "");
  const publishedAt = String(video?.snippet?.publishedAt ?? "");
  if (!/^[A-Za-z0-9_-]{6,20}$/.test(id) || !inWeek(publishedAt, weekStart)) return null;
  const st = video.statistics ?? {};
  return {
    weekStart, citySlug: city.slug, platform: "youtube", externalId: id, canonicalUrl: `https://www.youtube.com/watch?v=${id}`,
    contentText: [video.snippet.title, video.snippet.description].filter(Boolean).join("\n").slice(0, MAX_CONTENT_TEXT),
    placeHint: null, publishedAt: new Date(publishedAt).toISOString(),
    viewCount: count(st.viewCount), likeCount: count(st.likeCount), commentCount: count(st.commentCount), shareCount: 0, saveCount: 0,
  };
}

/** Handles + video ids in a Naver video search page (vb.py TIKTOK_LINK). */
export function naverTikTokLinks(html) {
  const out = [];
  for (const m of String(html).matchAll(/href="https:\/\/www\.tiktok\.com\/(@[A-Za-z0-9._]+)\/video\/(\d{15,20})"/g)) out.push({ handle: m[1], id: m[2] });
  return out;
}

/** Best creators first: most city hits, then latest hit, then fewest misses. */
export function pickCreators(pool, n = CREATORS_PER_CITY) {
  return Object.entries(pool ?? {})
    .sort(([, a], [, b]) => (b.hits ?? 0) - (a.hits ?? 0) || String(b.lastHit ?? "").localeCompare(String(a.lastHit ?? "")) || (a.misses ?? 0) - (b.misses ?? 0))
    .slice(0, n).map(([h]) => h);
}

/** Updates one creator after a listing: any video naming the city = hit; a creator without hits is dropped after MAX_MISSES. */
export function scoreCreator(pool, handle, named, date) {
  const c = pool[handle] ?? { hits: 0, misses: 0 };
  if (named) { c.hits = (c.hits ?? 0) + 1; c.lastHit = date; c.misses = 0; } else c.misses = (c.misses ?? 0) + 1;
  if (!(c.hits > 0) && c.misses >= MAX_MISSES) delete pool[handle]; else pool[handle] = c;
}

export const CONTENT_COLUMNS = ["week_start", "city_slug", "platform", "external_id", "canonical_url", "content_text", "place_hint",
  "published_at", "view_count", "like_count", "comment_count", "share_count", "save_count", "observed_at", "expires_at", "updated_at"];

/** Chunked upserts: floor(100 / 16) = 6 rows per statement (D1 limit: 100 bind variables). */
export function contentStatements(rows, now = new Date()) {
  const per = Math.floor(100 / CONTENT_COLUMNS.length), at = now.toISOString(), expires = new Date(now.getTime() + 56 * 86400000).toISOString();
  const out = [];
  for (let i = 0; i < rows.length; i += per) {
    const chunk = rows.slice(i, i + per);
    out.push({
      sql: `INSERT INTO weekly_social_content (${CONTENT_COLUMNS.join(", ")}) VALUES ${chunk.map(() => `(${CONTENT_COLUMNS.map(() => "?").join(", ")})`).join(", ")}
  ON CONFLICT (week_start, platform, external_id, city_slug) DO UPDATE SET canonical_url = excluded.canonical_url,
  content_text = excluded.content_text, place_hint = COALESCE(excluded.place_hint, weekly_social_content.place_hint),
  published_at = excluded.published_at, view_count = excluded.view_count, like_count = excluded.like_count,
  comment_count = excluded.comment_count, share_count = excluded.share_count, save_count = excluded.save_count,
  observed_at = excluded.observed_at, expires_at = excluded.expires_at, updated_at = excluded.updated_at`,
      params: chunk.flatMap((r) => [r.weekStart, r.citySlug, r.platform, r.externalId, r.canonicalUrl, r.contentText, r.placeHint, r.publishedAt,
        r.viewCount, r.likeCount, r.commentCount, r.shareCount, r.saveCount, at, expires, at]),
    });
  }
  return out;
}

/** One row per (week, city, normalized hint): the strongest post wins (Worker dedupeSocialTrendLeadItems). */
export function leadRows(rows) {
  const best = new Map();
  for (const r of rows) {
    if (!r.placeHint || engagement(r) <= 0) continue;
    const hint = normalizeText(r.placeHint).slice(0, 160);
    if (hint.length < 3) continue;
    const key = `${r.weekStart}|${r.citySlug}|${hint}`;
    if (!best.has(key) || engagement(r) > engagement(best.get(key))) best.set(key, { ...r, normalizedHint: hint });
  }
  return [...best.values()];
}

export const LEAD_SQL = `INSERT INTO weekly_social_spot_leads (week_start, city_slug, platform, external_id, place_hint, normalized_hint,
  canonical_url, engagement_score, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT (week_start, city_slug, normalized_hint) DO UPDATE SET platform = excluded.platform, external_id = excluded.external_id,
  place_hint = excluded.place_hint, canonical_url = excluded.canonical_url, engagement_score = excluded.engagement_score,
  updated_at = excluded.updated_at WHERE excluded.engagement_score > weekly_social_spot_leads.engagement_score`;
export const PRUNE_LEADS_SQL = `DELETE FROM weekly_social_spot_leads WHERE id IN (SELECT id FROM weekly_social_spot_leads
  WHERE city_slug = ? AND status = 'pending' ORDER BY engagement_score DESC, created_at ASC LIMIT -1 OFFSET ${MAX_PENDING_LEADS_PER_CITY})`;

/** Run row for the week: a free:* row is updated; an Apify row of the same week stays as it is. A skipped platform is
 * written once as failed with attempt 3, so the Worker's ranking build (areTrendRunsReadyForBuild) never waits for it. */
export function runStatement(weekStart, platform, outcome, now = new Date()) {
  const at = now.toISOString();
  const ok = outcome.state === "succeeded";
  const skip = outcome.state === "skipped";
  return {
    sql: `INSERT INTO weekly_social_trend_runs (week_start, platform, actor_id, actor_run_id, state, error_message, attempt_count,
  started_at, completed_at, processed_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT (week_start, platform) DO ${skip ? "NOTHING" : `UPDATE SET state = excluded.state, error_message = excluded.error_message,
  attempt_count = excluded.attempt_count, completed_at = excluded.completed_at, processed_at = excluded.processed_at,
  updated_at = excluded.updated_at WHERE weekly_social_trend_runs.actor_id LIKE 'free:%'`}`,
    params: [weekStart, platform, FREE_ACTORS[platform], `free:${platform}:${weekStart}`, ok ? "succeeded" : "failed",
      ok ? null : String(outcome.error ?? "no result").slice(0, 500), ok ? 1 : 3, at, at, ok ? at : null, at],
  };
}

// ---------- I/O ----------

async function d1(sql, params = []) {
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/d1/database/${APP_DB}/query`, {
    method: "POST", headers: { authorization: `Bearer ${process.env.CLOUDFLARE_API_TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify({ sql, params }), signal: AbortSignal.timeout(30000),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.success) throw new Error(`D1 query failed (${response.status}) ${data?.errors?.[0]?.message ?? ""}`.trim());
  return data.result[0].results;
}

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

async function page(url) {
  const response = await fetch(url, { headers: { "user-agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(15000) });
  if (!response.ok) { await response.body?.cancel(); throw new Error(`${new URL(url).host} ${response.status}`); }
  return (await response.text()).slice(0, 3_000_000);
}

/** Naver video search "site:tiktok.com <query>" -> creator handles (one request per query, 1 s apart). */
async function discoverCreators(city, log) {
  const name = searchName(city);
  const hangul = (ALIASES[city.slug] ?? []).find((a) => /[가-힣]/.test(a));
  const queries = [`${name} travel`, `${name} hidden gems`, `${name} food`, ...(hangul ? [`${hangul} 여행`] : [])];
  const handles = new Map();
  for (const q of queries) {
    try {
      const html = await page(`https://search.naver.com/search.naver?${new URLSearchParams({ where: "video", query: `site:tiktok.com ${q}` })}`);
      for (const { handle } of naverTikTokLinks(html)) handles.set(handle, (handles.get(handle) ?? 0) + 1);
    } catch (e) { log(`naver ${city.slug} "${q}": ${e.message}`); }
    await pause(1000);
  }
  return [...handles.entries()].sort((a, b) => b[1] - a[1]).map(([h]) => h);
}

/** yt-dlp flat listings for creators: { "@h": entries[] | null }. One `uv run` process per LIST_CHUNK handles. */
async function listCreators(handles, log) {
  const out = {};
  for (let i = 0; i < handles.length; i += LIST_CHUNK) {
    const chunk = handles.slice(i, i + LIST_CHUNK);
    const urls = chunk.map((h) => `https://www.tiktok.com/${h}`);
    let stdout = "";
    try {
      ({ stdout } = await run$(UV, ["run", "-q", "--no-project", "--with", "yt-dlp", "--with", "curl_cffi", "yt-dlp", "--flat-playlist", "-J",
        "--playlist-end", String(VIDEOS_PER_CREATOR), "--ignore-errors", "--no-warnings", "--sleep-requests", "0.5", ...urls],
      { maxBuffer: 200 * 1024 * 1024, timeout: 900000 }));
    } catch (e) { stdout = e.stdout ?? ""; if (!stdout) log(`yt-dlp chunk ${i / LIST_CHUNK}: ${String(e.message).split("\n")[0].slice(0, 160)}`); }
    const lines = stdout.split("\n").filter((l) => l.trim());
    lines.forEach((line, j) => {
      let info = null; try { info = JSON.parse(line); } catch { /* skip */ }
      const handle = /tiktok\.com\/(@[A-Za-z0-9._]+)/.exec(info?.original_url ?? info?.webpage_url ?? "")?.[1] ?? (lines.length === chunk.length ? chunk[j] : null);
      if (handle) out[handle] = Array.isArray(info?.entries) ? info.entries.filter(Boolean) : null;
    });
  }
  return out;
}

/** TikTok video page -> its location tag ({ name, address, city }) or null. */
async function videoPoi(url) {
  const html = await page(url);
  const m = /<script\b[^>]*\bid="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/.exec(html);
  if (!m) return null;
  const poi = JSON.parse(m[1])?.__DEFAULT_SCOPE__?.["webapp.video-detail"]?.itemInfo?.itemStruct?.poi;
  return poi?.name ? { name: String(poi.name), address: String(poi.address ?? ""), city: String(poi.city ?? "") } : null;
}

async function youtubeCity(city, weekStart, key) {
  const q = new URLSearchParams({ part: "snippet", type: "video", q: `${searchName(city)} travel`, order: "viewCount",
    publishedAfter: `${weekStart}T00:00:00Z`, maxResults: String(YOUTUBE_RESULTS), key });
  const search = await fetch(`https://www.googleapis.com/youtube/v3/search?${q}`, { signal: AbortSignal.timeout(20000) });
  if (!search.ok) { await search.body?.cancel(); throw new Error(`youtube search ${search.status}`); }
  const ids = ((await search.json()).items ?? []).map((i) => i?.id?.videoId).filter(Boolean);
  if (!ids.length) return [];
  const v = await fetch(`https://www.googleapis.com/youtube/v3/videos?${new URLSearchParams({ part: "snippet,statistics", id: ids.join(","), key })}`,
    { signal: AbortSignal.timeout(20000) });
  if (!v.ok) { await v.body?.cancel(); throw new Error(`youtube videos ${v.status}`); }
  return ((await v.json()).items ?? []).map((video) => youtubeRow(video, city, weekStart)).filter(Boolean);
}

function readState() { try { return JSON.parse(readFileSync(STATE_FILE, "utf8")); } catch { return { cities: {} }; } }

export async function run({ apply = false, city: onlyCity = null, rediscover = false, now = new Date(), log = console.log } = {}) {
  const weekStart = weekStartOf(now), today = now.toISOString().slice(0, 10);
  const all = parseScoutCities(readFileSync(join(ROOT, "lib/cities.ts"), "utf8"));
  const cities = all.filter((c) => c.isEnabled && (!onlyCity || c.slug === onlyCity));
  const state = readState();
  state.cities ??= {};
  const out = { weekStart, tiktok: { creatorsListed: 0, videosSeen: 0, rows: 0, cities: {} }, youtube: null, instagram: "skipped", leads: 0 };

  // 1. Creator pools: Naver discovery once a week per city, or when the pool is small.
  for (const city of cities) {
    const s = (state.cities[city.slug] ??= { creators: {} });
    const stale = !s.discoveredAt || Date.parse(s.discoveredAt) < now.getTime() - DISCOVER_DAYS * 86400000;
    if (!rediscover && !stale && Object.keys(s.creators).length >= MIN_CREATORS) continue;
    const found = await discoverCreators(city, log);
    for (const h of found) s.creators[h] ??= { hits: 0, misses: 0 };
    s.discoveredAt = now.toISOString();
  }

  // 2. List the best creators of every city once (a creator in two pools is listed once).
  const wanted = new Map();
  for (const city of cities) for (const h of pickCreators(state.cities[city.slug].creators)) if (wanted.size < MAX_LISTINGS || wanted.has(h)) wanted.set(h, true);
  const listings = await listCreators([...wanted.keys()], log);
  out.tiktok.creatorsListed = Object.values(listings).filter(Boolean).length;

  // 3. This week's videos that name the city; the video page adds the location tag (place hint).
  const rows = [];
  let poiFetches = 0;
  for (const city of cities) {
    const pool = state.cities[city.slug].creators;
    const stat = { creators: 0, rows: 0 };
    for (const h of pickCreators(pool)) {
      const entries = listings[h];
      if (entries === undefined) continue;
      if (entries === null) { scoreCreator(pool, h, false, today); continue; }
      stat.creators++;
      out.tiktok.videosSeen += entries.length;
      scoreCreator(pool, h, entries.some((e) => namesCity(e.description || e.title, city)), today);
      for (const e of entries) {
        // Only this week's videos with enough views; the location tag can name the city when the caption does not.
        if (!(Number(e.timestamp) > 0 && inWeek(new Date(e.timestamp * 1000).toISOString(), weekStart)) || count(e.view_count) < MIN_VIEWS) continue;
        let poi = null;
        if (poiFetches < MAX_POI_FETCHES) {
          poiFetches++;
          poi = await videoPoi(`https://www.tiktok.com/${h}/video/${e.id}`).catch(() => null);
          await pause(500);
        }
        const row = tiktokRow(e, h, city, weekStart, { poi, cities: all });
        if (row) { rows.push(row); stat.rows++; }
      }
    }
    out.tiktok.cities[city.slug] = stat;
  }
  out.tiktok.rows = rows.length;
  out.tiktok.poiFetches = poiFetches;

  // 4. YouTube only through the official API.
  const ytKey = process.env.YOUTUBE_API_KEY;
  const ytRows = [];
  let ytError = null;
  if (ytKey) {
    for (const city of cities) {
      try { ytRows.push(...await youtubeCity(city, weekStart, ytKey)); } catch (e) { ytError = e.message; break; }
    }
    out.youtube = { rows: ytRows.length, ...(ytError ? { error: ytError } : {}) };
  } else out.youtube = "skipped (no YOUTUBE_API_KEY)";

  const allRows = [...rows, ...ytRows];
  const leads = leadRows(allRows);
  out.leads = leads.length;
  out.placeHints = rows.filter((r) => r.placeHint).length;
  if (!apply) {
    for (const r of allRows.slice(0, 40)) log(`would write: ${r.platform} ${r.citySlug} ${r.canonicalUrl} views=${r.viewCount}${r.placeHint ? ` hint="${r.placeHint}"` : ""}`);
    return out;
  }

  for (const s of contentStatements(allRows, now)) await d1(s.sql, s.params);
  const at = now.toISOString();
  for (const l of leads) {
    await d1(LEAD_SQL, [l.weekStart, l.citySlug, l.platform, l.externalId, l.placeHint, l.normalizedHint, l.canonicalUrl, engagement(l), at])
      .catch((e) => log(`lead ${l.citySlug} "${l.placeHint}": ${e.message}`));
  }
  for (const slug of new Set(leads.map((l) => l.citySlug))) await d1(PRUNE_LEADS_SQL, [slug]);
  const tiktokOk = out.tiktok.creatorsListed > 0;
  const statements = [
    runStatement(weekStart, "tiktok", tiktokOk ? { state: "succeeded" } : { state: "failed", error: "yt-dlp listed no TikTok creator" }, now),
    runStatement(weekStart, "youtube", !ytKey ? { state: "skipped", error: "skipped: no YOUTUBE_API_KEY (free sources only)" }
      : ytError ? { state: "failed", error: ytError } : { state: "succeeded" }, now),
    runStatement(weekStart, "instagram", { state: "skipped", error: "skipped: Instagram Graph API token pending (free sources only)" }, now),
  ];
  for (const s of statements) await d1(s.sql, s.params);
  mkdirSync(dirname(STATE_FILE), { recursive: true });
  writeFileSync(STATE_FILE, JSON.stringify({ ...state, at: now.toISOString() }));
  return out;
}

async function main() {
  const args = process.argv.slice(2);
  const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
  const apply = args.includes("--apply");
  if (apply && !process.env.CLOUDFLARE_API_TOKEN) { console.error("CLOUDFLARE_API_TOKEN missing"); process.exitCode = 1; return; }
  const out = await run({ apply, city: opt("--city"), rediscover: args.includes("--rediscover") });
  console.log(`${new Date().toISOString()} social trends (free)${apply ? "" : " (dry run)"}: ${JSON.stringify(out)}`);
  if (apply && out.tiktok.creatorsListed === 0) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main().catch((e) => { console.error(`social trends failed: ${e.message}`); process.exitCode = 1; });
