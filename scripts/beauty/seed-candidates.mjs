#!/usr/bin/env node
// Beauty plan B4d (shared/plans/localley-beauty-spots.md): the curated seed list per watch city goes into
// apify_spot_candidates, and promote-candidates.mjs gates and publishes it like any other source.
//
// Input: one JSON file per city (research on the subscription, `claude -p`), named <city-slug>.json:
//   [{ name, name_local, group, address, latitude, longitude, wikidata, photo, why, sources: [url, url] }]
// Kept: a Beauty group other than Clinics, no clinic words, real coordinates, an address, two https sources on two
// different hosts, and a Commons FILE page photo that exists, has a free licence and shows this place (its GPS within
// 1 km, or no GPS and a name word in the file title). Everything else is skipped with a reason.
//
// General mode (--general, 2026-12-17, Nils "add spots for the 11 sparse cities"): any kind of place, not only Beauty.
//   Item: { name, name_local, category (Maps-style, e.g. "museum"), localness (3-5), address, latitude, longitude,
//   wikidata, photo, why, sources }. Same address/source/photo/duplicate gates; no Beauty group or "beauty" tag. When the
//   item names a Wikidata item with coordinates (P625), the seed coordinates must lie within WIKIDATA_MAX_M of them,
//   so a researched list cannot place a spot in the wrong part of town.
//
// Usage: node scripts/beauty/seed-candidates.mjs <dir-with-city-json> [--apply] [--general]   (dry run by default)
import { readdirSync, readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { DEFAULT_BEAUTY_GROUPS, isClinicText } from "../../lib/spots/beauty-category.mjs";
import { compactName, distanceKm, MAX_CITY_KM } from "../promote-candidates.mjs";
import { parseCityList } from "../discover-new-places.mjs";
import { dayRunId, knownIds } from "../discover-osm-places.mjs";
import { commonsFileName, commonsFileUrl, imageInfoUrl, parseImageInfo } from "../photos/osm-spot-photo.mjs";

const ROOT = resolve(new URL("../..", import.meta.url).pathname);
const UA = "localley-new-places/1.0 (+https://localley.io)";
const ACCOUNT = "664f242340bcec2f32daaeee15f58bde";
const APP_DB = "f1cc916b-5606-443f-9c4f-695c4ccc4a63"; // localley-app (production)
export const PHOTO_MAX_M = 1000;
export const WIKIDATA_MAX_M = 2000;
const GENERAL_SCORES = [3, 4, 5];

/** Maps-style category per group: the promoter's copy step and the B1 keyword map read it as Beauty. */
export const GROUP_CATEGORY = { "Spa & bath": "spa and bathhouse", "Beauty services": "beauty salon", "Cosmetics": "cosmetics store" };

export const seedSlug = (name) => String(name ?? "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "")
  .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);

function hostOf(url) {
  try { const u = new URL(url); return u.protocol === "https:" ? u.hostname.replace(/^www\./, "") : null; } catch { return null; }
}

/**
 * The candidate row of one researched item, or { skip } with the reason. No I/O.
 * @param {any} item
 * @param {{ slug: string, lat: number, lng: number }} city
 */
export function seedCandidate(item, city, { general = false } = {}) {
  const name = String(item?.name ?? "").trim();
  if (!name) return { skip: "no_name" };
  const category = String(item?.category ?? "").replace(/\s+/g, " ").trim().toLowerCase();
  if (general ? !category : !DEFAULT_BEAUTY_GROUPS.includes(item.group)) return { skip: general ? "category" : "group" };
  if (isClinicText(`${name} ${item.name_local ?? ""} ${item.why ?? ""}`)) return { skip: "clinic" };
  const lat = Number(item.latitude), lng = Number(item.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) return { skip: "coords" };
  if (distanceKm(city, { lat, lng }) > MAX_CITY_KM) return { skip: "outside_city" };
  const address = String(item.address ?? "").replace(/\s+/g, " ").trim();
  if (!/\d/.test(address)) return { skip: "address" };
  const sources = (Array.isArray(item.sources) ? item.sources : []).filter((u) => hostOf(u));
  if (new Set(sources.map(hostOf)).size < 2) return { skip: "sources" };
  const file = commonsFileName(item.photo);
  if (!file) return { skip: "no_photo" };
  const wikidata = /^Q\d+$/.test(String(item.wikidata ?? "")) ? `wikidata:${item.wikidata}` : null;
  const base = {
    city_slug: city.slug, place_id: `seed:${city.slug}/${seedSlug(name)}`, name, address, latitude: lat, longitude: lng,
    maps_url: sources[0], primary_image_url: commonsFileUrl(file), name_local: String(item.name_local ?? "").trim(),
    why: String(item.why ?? "").replace(/\s+/g, " ").trim().slice(0, 300),
  };
  if (general) {
    const score = GENERAL_SCORES.includes(Number(item.localness)) ? Number(item.localness) : 3;
    return { file, row: { ...base, category_name: category, score,
      categories: [category, "two_sources", ...(wikidata ? [wikidata] : []), ...sources.slice(1, 2)] } };
  }
  return { file, row: { ...base, category_name: GROUP_CATEGORY[item.group], score: 3,
    categories: ["beauty", item.group, "two_sources", ...(wikidata ? [wikidata] : []), ...sources.slice(1, 2)] } };
}

function metres(a, b) {
  const rad = Math.PI / 180, dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}

/**
 * Does the Commons file show this place? `meta` = imageinfo extmetadata. GPS within 1 km wins; without GPS, one name
 * word (4+ letters, or the whole compact local name) must be in the file title.
 */
export function photoFits(file, meta, row) {
  const lat = Number(meta?.GPSLatitude?.value), lng = Number(meta?.GPSLongitude?.value);
  if (Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0)) {
    return metres({ lat, lng }, { lat: row.latitude, lng: row.longitude }) <= PHOTO_MAX_M;
  }
  const title = compactName(file);
  const words = String(row.name).toLowerCase().normalize("NFKC").split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 4);
  const local = compactName(row.name_local);
  return words.some((w) => title.includes(w)) || (local.length >= 2 && title.includes(local));
}

/** Wikidata P625 of an entity JSON (wbgetentities), as { lat, lng }, or null. */
export function wikidataCoords(entity) {
  const v = entity?.claims?.P625?.[0]?.mainsnak?.datavalue?.value;
  const lat = Number(v?.latitude), lng = Number(v?.longitude);
  return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
}

/** True when the seed row lies within WIKIDATA_MAX_M of its Wikidata coordinates, or Wikidata has none. */
export function coordsAgree(row, coords) {
  return !coords || metres(coords, { lat: row.latitude, lng: row.longitude }) <= WIKIDATA_MAX_M;
}

async function wikidataEntity(qid) {
  const url = `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${qid}&props=claims&format=json`;
  const response = await fetch(url, { headers: { "user-agent": UA }, signal: AbortSignal.timeout(20000) });
  if (!response.ok) { await response.body?.cancel(); return null; }
  return (await response.json())?.entities?.[qid] ?? null;
}

// Words that name a kind of place, not this place: they never prove two names are the same spot.
const GENERIC = new Set(["onsen", "spa", "spas", "sauna", "bath", "baths", "bathhouse", "store", "shop", "main", "city", "center",
  "centre", "street", "road", "square", "station", "beauty", "flagship", "floor", "floors", "hall", "tokyo", "seoul", "osaka", "kyoto",
  "busan", "taipei", "bangkok", "singapore", "hong", "kong", "kuala", "lumpur", "hot", "spring", "springs", "land", "world", "the"]);
const nameWords = (s) => String(s ?? "").toLowerCase().normalize("NFKC").split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 4 && !GENERIC.has(w));

/**
 * True when an existing spot name (any language) shares the compact name with the seed row, or enough distinctive
 * words: two, or every distinctive word of one side. One shared district word ("Olive Young Myeongdong Town" vs
 * "Myeongdong Gyoja") never proves two places are the same (push OD1b: it dropped a real Seoul seed as a duplicate).
 */
export function sameAsExisting(row, existingNames) {
  const variants = [nameWords(row.name), nameWords(row.name_local)].filter((w) => w.length);
  const compact = [compactName(row.name), compactName(row.name_local)].filter((x) => x.length >= 3);
  const hit = (w, x) => w === x || (x.length >= 6 && (w.includes(x) || x.includes(w)));
  return existingNames.some((n) => {
    const have = compactName(n);
    if (have && compact.some((c) => have.includes(c) || c.includes(have))) return true;
    const theirs = [...new Set(nameWords(n))];
    if (!theirs.length) return false;
    return variants.some((list) => {
      const mine = [...new Set(list)];
      // Count on both sides and keep the smaller: "Myeong-dong" splits into two words that both hit "myeongdong".
      const theirsHit = theirs.filter((w) => mine.some((x) => hit(w, x))).length;
      const mineHit = mine.filter((x) => theirs.some((w) => hit(w, x))).length;
      const shared = Math.min(theirsHit, mineHit);
      return shared >= 2 || (shared > 0 && (theirsHit === theirs.length || mineHit === mine.length));
    });
  });
}

async function nearbyNames(row) {
  const dLat = 0.0027, dLng = 0.0027 / Math.max(0.2, Math.cos(row.latitude * Math.PI / 180)); // ~300 m box
  const rows = await d1("SELECT name FROM spots WHERE latitude BETWEEN ? AND ? AND longitude BETWEEN ? AND ? LIMIT 200",
    [row.latitude - dLat, row.latitude + dLat, row.longitude - dLng, row.longitude + dLng]);
  return rows.flatMap((r) => { try { const n = JSON.parse(r.name); return typeof n === "object" && n ? Object.values(n) : [r.name]; } catch { return [r.name]; } });
}

async function d1(sql, params = []) {
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/d1/database/${APP_DB}/query`, {
    method: "POST", headers: { authorization: `Bearer ${process.env.CLOUDFLARE_API_TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify({ sql, params }), signal: AbortSignal.timeout(30000),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.success) throw new Error(`D1 query failed (${response.status}) ${JSON.stringify(data?.errors ?? "").slice(0, 200)}`);
  return data.result[0].results;
}

async function imageMeta(file) {
  const response = await fetch(imageInfoUrl(file), { headers: { "user-agent": UA }, signal: AbortSignal.timeout(20000) });
  if (!response.ok) { await response.body?.cancel(); return { problem: `commons ${response.status}` }; }
  const json = await response.json();
  const info = parseImageInfo(json);
  return info.problem ? info : { meta: json?.query?.pages?.[0]?.imageinfo?.[0]?.extmetadata ?? {} };
}

/** discovery_query carries the seed fields the candidate table has no column for; the promoter reads them (seedExtras). */
export function seedQuery(row, general) {
  return JSON.stringify({ list: general ? "city seed list" : "beauty seed list", name_local: row.name_local || undefined, why: row.why || undefined });
}

const INSERT_SQL = `INSERT INTO apify_spot_candidates (run_id, city_slug, place_id, name, address, latitude, longitude, maps_url,
  category_name, categories, primary_image_url, discovery_query, recommended_localley_score, source_type)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'map_discovery')
  ON CONFLICT (place_id) DO NOTHING RETURNING id`;

async function main() {
  const args = process.argv.slice(2);
  const dir = args.find((a) => !a.startsWith("--"));
  const apply = args.includes("--apply");
  const general = args.includes("--general");
  if (!dir) throw new Error("usage: seed-candidates.mjs <dir> [--apply]");
  const cities = parseCityList(readFileSync(join(ROOT, "lib/cities.ts"), "utf8"));
  const tally = { kept: 0, inserted: 0, skipped: {} };
  const skip = (city, name, why) => { tally.skipped[why] = (tally.skipped[why] ?? 0) + 1; console.log(`skip: ${city} | ${name} | ${why}`); };
  let runId = null;
  for (const fileName of readdirSync(dir).filter((f) => f.endsWith(".json")).sort()) {
    const city = cities[basename(fileName, ".json")];
    if (!city) { console.log(`skip file: ${fileName} (unknown city)`); continue; }
    const items = JSON.parse(readFileSync(join(dir, fileName), "utf8"));
    const out = items.map((item) => ({ item, ...seedCandidate(item, city, { general }) }));
    const known = await knownIds(out.filter((o) => o.row).map((o) => o.row.place_id));
    for (const o of out) {
      if (o.skip) { skip(city.slug, o.item?.name, o.skip); continue; }
      if (known.has(o.row.place_id)) { skip(city.slug, o.row.name, "known"); continue; }
      if (sameAsExisting(o.row, await nearbyNames(o.row))) { skip(city.slug, o.row.name, "duplicate"); continue; }
      const qid = /^Q\d+$/.test(String(o.item.wikidata ?? "")) ? o.item.wikidata : null;
      if (general && qid && !coordsAgree(o.row, wikidataCoords(await wikidataEntity(qid).catch(() => null)))) {
        skip(city.slug, o.row.name, "coords_not_wikidata"); continue;
      }
      const info = await imageMeta(o.file).catch((e) => ({ problem: e.message }));
      if (info.problem) { skip(city.slug, o.row.name, `photo ${info.problem}`); continue; }
      if (!photoFits(o.file, info.meta, o.row)) { skip(city.slug, o.row.name, "photo_not_this_place"); continue; }
      tally.kept++;
      console.log(`${apply ? "insert" : "would insert"}: ${city.slug} | ${o.row.name} | ${o.row.category_name} | ${o.row.address} | ${o.file}`);
      if (!apply) continue;
      runId ??= await dayRunId(new Date().toISOString().slice(0, 10));
      const r = o.row;
      const added = await d1(INSERT_SQL, [runId, r.city_slug, r.place_id, r.name, r.address, r.latitude, r.longitude, r.maps_url,
        r.category_name, JSON.stringify(r.categories), r.primary_image_url, seedQuery(r, general), r.score]);
      if (added.length) tally.inserted++;
    }
  }
  console.log(`${new Date().toISOString()} ${general ? "city" : "beauty"} seed${apply ? "" : " (dry run)"}: ${JSON.stringify(tally)}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((e) => { console.error(`beauty seed failed: ${e.message}`); process.exitCode = 1; });
}
