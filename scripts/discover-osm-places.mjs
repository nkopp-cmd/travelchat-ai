#!/usr/bin/env node
// Localley free new-places source (shared/plans/localley-mobile-map-ux-asia-growth.md item 6; Nils 2026-11-16 "that's
// underperforming"). The paid Apify crawl (discover-new-places.mjs) does one city a day and stops while the SPEND.md
// guard is over, so 8 of the 10 watch cities got no new spot in 14 days. This job costs nothing: one OpenStreetMap
// Overpass query per city for notable places (name + wikidata + wikipedia tags), with an exact street address from the
// OSM addr:* tags or one Nominatim reverse lookup (max 1 request per second). Rows go to apify_spot_candidates with
// source_type 'map_discovery' (the column CHECK allows only map_discovery|social_trend; the "osm:" place_id prefix marks
// OSM rows); promote-candidates.mjs runs the same gate (wikipedia link = signal, hotel filter,
// dedupe, subscription copy, exact address) and its 30-per-city cap.
// Cities: since 2026-12-09 (free sources replace the paid Apify crawl, Nils "go") EVERY city in lib/cities.ts, not only
// the 10 watch cities: the ones with the fewest new visible spots in 14 days first (watch cities win ties),
// CITIES_PER_RUN per day, each at most once per REQUERY_DAYS, so all 30 cities get one query a week. Candidates hang on the day's apify_spot_discovery_runs row (UNIQUE discovery_date): the Apify row when it
// ran, else one 'osm-overpass' row. Dry run unless --apply.
//
// Address order: OSM addr:* tags; in Korea Kakao Local keyword search (same name within SAME_PLACE_M, free key
// KAKAO_REST_API_KEY) before Nominatim; then Nominatim; then Wikidata P6375 (Japan) or Kakao coord2address (Korea).
// Usage: node scripts/discover-osm-places.mjs [--apply] [--city <slug>]

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { BEAUTY_SIGNAL, compactName, distanceKm, landmarkAddress, LANDMARK_POSTCODES, MAX_CITY_KM, WATCH_CITIES, WATCH_DAYS } from "./promote-candidates.mjs";
import { parseCityList } from "./discover-new-places.mjs";
import { commonsFileUrl, imageNear, p18Files } from "./photos/osm-spot-photo.mjs";

const ACCOUNT = "664f242340bcec2f32daaeee15f58bde";
const APP_DB = "f1cc916b-5606-443f-9c4f-695c4ccc4a63"; // localley-app (production)
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const STATE_DIR = join(homedir(), ".local/state/localley");
const UA = "localley-new-places/1.0 (+https://localley.io)";

export const SOURCE_TYPE = "map_discovery"; // D1 CHECK (source_type IN ('map_discovery', 'social_trend'))
export const ACTOR_ID = "osm-overpass";
export const RADIUS_M = 15000;
export const CITIES_PER_RUN = 5; // 30 cities / 7 days
export const REQUERY_DAYS = 7;
export const RETRY_DAYS = 90; // a place without an exact address is asked again after this time
export const MAX_PER_CITY = 30; // inserts per city per run (the promoter cap)
export const MAX_WORSHIP_PER_CITY = 6; // temples/shrines dominate OSM; keep variety
export const MAX_REVERSE_PER_CITY = 90;
export const START_LIMIT_MS = 1_100_000; // no new city after this: one can take 5 minutes, the cron line allows 25
export const SAME_PLACE_M = 300;
export const LANDMARK_LISTED_M = 3000; // some old rows of the landmark cities sit up to 2.2 km from the real place

/** OSM key -> values we list. Values outside this map are dropped. */
export const KINDS = {
  tourism: ["attraction", "museum", "gallery", "viewpoint", "zoo", "aquarium", "theme_park"],
  amenity: ["cafe", "restaurant", "bar", "pub", "marketplace", "place_of_worship", "theatre", "arts_centre"],
  leisure: ["park", "garden", "nature_reserve"],
  historic: ["castle", "monument", "memorial", "palace", "fort", "city_gate"],
};

/** Beauty pass (shared/plans/localley-beauty-spots.md B4a): bathhouses, saunas, cosmetics, massage and salons. A Wikidata
 * item is enough (no Wikipedia article needed): these places rarely have one, and the P18 photo gate below still
 * demands a Wikidata image within 1 km. Anything tagged healthcare=* (clinics) is left out in the query. Brand
 * flagships and beauty streets have no own Wikidata photo, so they come from the curated seed list (B4d), not here.
 * No hairdressers: they are rarely a visitor spot, and their few Wikidata photos were unrelated (2026-12-12 Tokyo dry run). */
export const BEAUTY_KINDS = {
  shop: ["cosmetics", "beauty", "massage"],
  leisure: ["sauna"],
  amenity: ["public_bath"],
};
export { BEAUTY_SIGNAL };

export function overpassQuery(city, radiusM = RADIUS_M) {
  const parts = Object.entries(KINDS).map(([k, vs]) =>
    `nwr(around:${radiusM},${city.lat},${city.lng})["name"]["wikidata"]["${k}"~"^(${vs.join("|")})$"];`);
  for (const [k, vs] of Object.entries(BEAUTY_KINDS)) {
    parts.push(`nwr(around:${radiusM},${city.lat},${city.lng})["name"]["wikidata"]["${k}"~"^(${vs.join("|")})$"][!"healthcare"];`);
  }
  return `[out:json][timeout:90];(${parts.join("")});out center tags;`;
}

const str = (v) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");

/** Drop every candidate whose photo file another candidate also uses: Wikidata items sometimes carry a neighbour's
 * P18 (2026-12-12 Tokyo dry run: Kotobukiyu had Hinode-yu's photo), and we cannot tell which place it shows. */
export function uniquePhotos(list, photoOf) {
  const count = new Map();
  for (const c of list) { const f = photoOf(c); if (f) count.set(f, (count.get(f) ?? 0) + 1); }
  return list.filter((c) => { const f = photoOf(c); return f && count.get(f) === 1; });
}

/** First listed kind of an element, e.g. { key: "tourism", value: "museum" }, or null. */
export function kindOf(tags) {
  for (const [key, values] of Object.entries(KINDS)) if (values.includes(tags[key])) return { key, value: tags[key] };
  if (tags.healthcare) return null;
  for (const [key, values] of Object.entries(BEAUTY_KINDS)) if (values.includes(tags[key])) return { key, value: tags[key], beauty: true };
  return null;
}

/** Japanese address (no street names): "<chōme area> <block>-<house>, <ward>, <postcode>, <city>, Japan". Needs a
 * block or house number: the promoter's copy step blanks an area + postcode only address (2026-11-21 run: all 37
 * inexact_address rejects were postcode-only, every address with numbers passed), so those would only waste slots. */
export function japanAddress({ area, block, house, ward, postcode }, city) {
  area = str(area); ward = str(ward); postcode = /-0000$/.test(str(postcode)) ? "" : str(postcode); // "xxx-0000" = a whole city
  const nums = [str(block), str(house)].filter(Boolean).join("-");
  if (!area || !nums) return "";
  const first = /\d$/.test(area) ? `${area}-${nums}` : `${area} ${nums}`;
  return [first, ward !== city.name ? ward : "", postcode, city.name, city.country].filter(Boolean).join(", ");
}

/** Singapore: a 6-digit postcode names one building, so "<street>, <postcode>, Singapore, Singapore" is exact without a
 * house number (2026-12-07/10 runs: 134 found, 0 exact, because OSM and Nominatim rarely carry SG house numbers). */
export function singaporeAddress(street, postcode, city) {
  street = str(street); postcode = str(postcode).replace(/^Singapore\s*/i, "");
  if (city.countryCode !== "SG" || !street || !/^\d{6}$/.test(postcode)) return "";
  return [street, postcode, city.name, city.country].join(", ");
}

/** Local street address from OSM addr:* tags, or "" without house number + street (Japan: see japanAddress). */
export function osmAddress(tags, city) {
  const hn = str(tags["addr:housenumber"]), street = str(tags["addr:street"]);
  if (city.countryCode === "JP" && !street) {
    return japanAddress({ area: tags["addr:quarter"] || tags["addr:neighbourhood"], block: tags["addr:block_number"], house: hn,
      ward: tags["addr:suburb"] || tags["addr:district"] || tags["addr:city"], postcode: tags["addr:postcode"] }, city);
  }
  if (!hn && city.countryCode === "SG") return singaporeAddress(street, tags["addr:postcode"], city);
  if (!hn || !street) return "";
  if (str(tags["addr:country"]) && city.countryCode && str(tags["addr:country"]).toUpperCase() !== city.countryCode) return "";
  const area = str(tags["addr:subdistrict"] || tags["addr:district"] || tags["addr:suburb"]);
  return [`${hn} ${street}`, area, city.name, city.country].filter(Boolean).join(", ");
}

/** One Overpass element -> candidate fields, or null (no name/wikidata/wikipedia, unknown kind, hotel, too far). */
export function normalizeOsm(el, city) {
  const tags = el?.tags ?? {};
  const lat = Number(el.lat ?? el.center?.lat), lng = Number(el.lon ?? el.center?.lon);
  const name = str(tags["name:en"] || tags.name);
  const kind = kindOf(tags);
  const wiki = Object.keys(tags).some((k) => k === "wikipedia" || k.startsWith("wikipedia:"));
  if (!name || !str(tags.wikidata) || !kind || !(wiki || kind.beauty) || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (tags.tourism === "hotel" || tags.building === "hotel" || tags.disused === "yes" || tags["disused:amenity"]) return null;
  if (distanceKm(city, { lat, lng }) > MAX_CITY_KM) return null;
  const osmType = { node: "node", way: "way", relation: "relation" }[el.type];
  if (!osmType || !Number.isInteger(el.id)) return null;
  return {
    placeId: `osm:${osmType}/${el.id}`, citySlug: city.slug, name, localName: str(tags.name),
    address: osmAddress(tags, city), latitude: Number(lat.toFixed(6)), longitude: Number(lng.toFixed(6)),
    mapsUrl: `https://www.openstreetmap.org/${osmType}/${el.id}`, categoryName: kind.value.replace(/_/g, " "),
    categories: [kind.value, ...(wiki ? ["wikipedia"] : []), ...(kind.beauty ? [BEAUTY_SIGNAL] : []), `wikidata:${str(tags.wikidata)}`],
    kindKey: kind.key,
  };
}

/** Every place once; empty entries out. */
export function uniquePlaces(list) {
  const seen = new Set();
  return list.filter((c) => c && !seen.has(c.placeId) && seen.add(c.placeId));
}

/** Variety first: beauty places (few, and the current top goal), every other non-worship place, then at most
 * MAX_WORSHIP_PER_CITY places of worship. Rank only places that can still become a spot: until 2026-12-30 the job cut
 * to 200 places and 6 temples BEFORE it removed the known ones, so big cities got the same 200 every week and 0 new. */
export function rankCandidates(uniq) {
  const beauty = (c) => c.categories.includes(BEAUTY_SIGNAL);
  const worship = uniq.filter((c) => c.categories[0] === "place_of_worship").slice(0, MAX_WORSHIP_PER_CITY);
  const rest = uniq.filter((c) => c.categories[0] !== "place_of_worship");
  return [...rest.filter(beauty), ...rest.filter((c) => !beauty(c)), ...worship];
}

/** All cities (watch cities first, then lib/cities.ts order) sorted by fewest new spots in WATCH_DAYS, skipping cities
 * queried in the last REQUERY_DAYS. */
export function pickCities(cities, newByCity, lastQueried, now = new Date(), n = CITIES_PER_RUN) {
  const cutoff = new Date(now.getTime() - REQUERY_DAYS * 86400000).toISOString().slice(0, 10);
  const watch = WATCH_CITIES.map((name) => Object.values(cities).find((c) => c.name === name)).filter(Boolean);
  return [...watch, ...Object.values(cities).filter((c) => !watch.includes(c))]
    .filter((c) => !(lastQueried[c.slug] > cutoff))
    .map((c, i) => ({ c, i, n: newByCity[c.name] ?? 0 }))
    .sort((a, b) => a.n - b.n || a.i - b.i).slice(0, n).map((x) => x.c);
}

/** One candidate per Wikidata item: OSM often maps a landmark twice (area + node). A second one within 1 km is the same
 * place; without this, uniquePhotos would drop both, because they share the item's photo. */
export function mergeSameItem(list) {
  const kept = [];
  for (const c of list) {
    const id = wikidataId(c), at = { lat: c.latitude, lng: c.longitude };
    if (id && kept.some((k) => wikidataId(k) === id && distanceKm(at, { lat: k.latitude, lng: k.longitude }) <= 1)) continue;
    kept.push(c);
  }
  return kept;
}

/** Landmark cities only: true when a spot within LANDMARK_LISTED_M already has this name (6+ characters). */
export function isListedLandmark(c, spots) {
  const names = [compactName(c.name), compactName(c.localName)].filter((w) => w.length >= 6);
  return spots.some((s) => {
    const have = compactName(s.name);
    if (have.length < 6 || distanceKm({ lat: c.latitude, lng: c.longitude }, s) * 1000 > LANDMARK_LISTED_M) return false;
    return names.some((w) => have.includes(w) || w.includes(have));
  });
}

/** True when an existing spot has the same compact name (either contains the other) within SAME_PLACE_M. */
export function isListed(c, spots) {
  const want = compactName(c.name), local = compactName(c.localName);
  return spots.some((s) => {
    const have = compactName(s.name);
    if (!have || distanceKm(c, s) * 1000 > SAME_PLACE_M) return false;
    return [want, local].some((w) => w && (have.includes(w) || w.includes(have)));
  });
}

function landmarkFromReverse(a, road, city) {
  const { pattern, district } = LANDMARK_POSTCODES[city.slug];
  let postcode = str(a.postcode);
  if (!pattern.test(postcode) && district && [a.city, a.town, a.county, a.city_district].some((x) => str(x).startsWith(district.name))) postcode = district.postcode;
  const area = str(a.village || a.suburb || a.city_district || a.neighbourhood);
  const latin = /^[\p{Script=Latin}\p{M}\d\s.'’()-]+$/u;
  const street = str(road.split(/[;/]/)[0]); // "Grand Circuit / Petit Circuit": two names of one road
  if (!latin.test(street)) return "";
  return landmarkAddress([street, latin.test(area) && area !== city.name && area !== street ? area : "", postcode, city.name, city.country].filter(Boolean).join(", "), city);
}

/** Nominatim reverse result -> local street address, or "" without house number + road (landmark cities: road + real postcode). */
export function reverseAddress(data, city) {
  const a = data?.address ?? {};
  // Singapore's 20 km radius reaches Johor Bahru (2026-12-07 run: Johor Zoo, Bangunan Sultan Ibrahim): another country is never this city.
  if (str(a.country_code) && city.countryCode && str(a.country_code).toUpperCase() !== city.countryCode) return "";
  const hn = str(a.house_number), road = str(a.road || a.pedestrian || a.footway);
  if (city.countryCode === "JP" && !(hn && road)) {
    return japanAddress({ area: a.administrative || a.quarter || a.neighbourhood, house: hn,
      ward: a.suburb || a.city_district || a.city, postcode: a.postcode }, city);
  }
  if (!hn && city.countryCode === "SG") return singaporeAddress(road, a.postcode, city);
  if (!hn && road && LANDMARK_POSTCODES[city.slug]) return landmarkFromReverse(a, road, city);
  if (!hn || !road) return "";
  const area = str(a.suburb || a.city_district || a.quarter || a.neighbourhood);
  return [`${hn} ${road}`, area, city.name, city.country].filter(Boolean).join(", ");
}

/** Wikidata P6375 street address (Japanese) -> "<address>, <city>, Japan", or "" without a block/house number.
 * OSM and Nominatim carry no house number for most Kyoto temples and museums (2026-11-22 dry run: 31 places with a
 * photo, 1 exact address); Wikidata has one for 38 of 101 Kyoto places. The promoter's copy step romanizes it. */
export function wikidataAddress(text, city) {
  if (city.countryCode !== "JP") return "";
  let a = str(String(text ?? "").normalize("NFKC")) // full-width digits/hyphens -> ASCII
    .replace(/〒?\s*\d{3}-\d{4}\s*/, "") // postcode
    .replace(/\([^)]*\)/g, "") // "(building 5th floor)"
    .replace(/\s+/g, "");
  a = a.replace(/^(東京都|北海道|(京都|大阪)府|[^\d]{2,3}県)/, "").replace(/^[^\d区]{1,5}?市(?=.)/, "");
  if (!/\d/.test(a) || a.length > 80) return "";
  return [a, city.name, city.country].join(", ");
}

/** Kakao coord2address result -> "<Korean road or lot address>, <city>, South Korea", or "" without a number. */
export function kakaoAddress(data, city) {
  if (city.countryCode !== "KR") return "";
  const doc = data?.documents?.[0];
  const a = str(doc?.road_address?.address_name) || str(doc?.address?.address_name);
  return /\d/.test(a) ? [a, city.name, city.country].join(", ") : "";
}

/** Kakao keyword search result (near the place) -> "<Korean road or lot address>, <city>, South Korea" for the document
 * with the same compact name within SAME_PLACE_M, or "". */
export function kakaoKeywordAddress(data, c, city) {
  if (city.countryCode !== "KR") return "";
  const want = [compactName(c.localName), compactName(c.name)].filter((w) => w.length >= 2);
  for (const doc of data?.documents ?? []) {
    const have = compactName(doc?.place_name);
    if (!have || !(Number(doc?.distance) <= SAME_PLACE_M)) continue;
    if (!want.some((w) => have.includes(w) || w.includes(have))) continue;
    const a = str(doc?.road_address_name) || str(doc?.address_name);
    if (/\d/.test(a)) return [a, city.name, city.country].join(", ");
  }
  return "";
}

// ---------- I/O ----------

export async function d1(sql, params = []) {
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/d1/database/${APP_DB}/query`, {
    method: "POST", headers: { authorization: `Bearer ${process.env.CLOUDFLARE_API_TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify({ sql, params }), signal: AbortSignal.timeout(30000),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.success) throw new Error(`D1 query failed (${response.status})`);
  return data.result[0].results;
}

const pause = (ms) => new Promise((r) => setTimeout(r, ms));
// Public Overpass servers answer 502/504 when busy: try the main server, then a mirror, then the main server once more.
const OVERPASS = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter", "https://overpass-api.de/api/interpreter"];
/**
 * Elements of an Overpass answer, or { error } when the body is not a usable result. A busy server answers HTTP 200
 * with an XML/HTML note ("runtime error", "rate_limited") or JSON with a "remark" and no elements; both are failures,
 * so the caller tries the next mirror instead of giving up on the city.
 */
export function overpassElements(body) {
  let data;
  try { data = JSON.parse(body); } catch {
    const note = /<remark>\s*([^<]{0,120})/.exec(body)?.[1] ?? /<title>\s*([^<]{0,80})/.exec(body)?.[1] ?? "not JSON";
    return { error: `non-json (${note.replace(/\s+/g, " ").trim()})` };
  }
  const elements = Array.isArray(data?.elements) ? data.elements : null;
  if (!elements) return { error: "no elements" };
  if (!elements.length && typeof data.remark === "string" && /error|timed out|out of memory/i.test(data.remark)) return { error: `remark (${data.remark.slice(0, 120)})` };
  return { elements };
}

async function overpass(city) {
  let last = "";
  for (const [i, url] of OVERPASS.entries()) {
    if (i) await pause(15000);
    const response = await fetch(url, {
      method: "POST", headers: { "user-agent": UA, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ data: overpassQuery(city) }), signal: AbortSignal.timeout(120000),
    }).catch((e) => ({ ok: false, status: e.name }));
    if (response.ok) {
      const got = overpassElements(await response.text().catch(() => ""));
      if (got.elements) return got.elements;
      last = `overpass ${new URL(url).host} ${got.error}`;
      continue;
    }
    await response.body?.cancel();
    last = `overpass ${response.status}`;
  }
  throw new Error(last);
}

/** { Q1: "京都府京都市...1-2" } street addresses (P6375, Japanese first) for up to 50 ids per request. */
async function wikidataStreetAddresses(qids) {
  const ids = [...new Set(qids)].filter((q) => /^Q\d+$/.test(q)), out = {};
  for (let i = 0; i < ids.length; i += 50) {
    const u = `https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&props=claims&ids=${ids.slice(i, i + 50).join("|")}`;
    const response = await fetch(u, { headers: { "user-agent": UA }, signal: AbortSignal.timeout(30000) });
    if (!response.ok) { await response.body?.cancel(); throw new Error(`wikidata ${response.status}`); }
    for (const [qid, e] of Object.entries((await response.json()).entities ?? {})) {
      const values = (e?.claims?.P6375 ?? []).filter((x) => x?.rank !== "deprecated").map((x) => x?.mainsnak?.datavalue?.value).filter(Boolean);
      const v = values.find((x) => x.language === "ja") ?? values[0];
      if (typeof v?.text === "string") out[qid] = v.text;
    }
  }
  return out;
}

/** Kakao Local coord2address (free key, Korea only); "" without KAKAO_REST_API_KEY; throws on an error status. */
async function kakaoReverse(c, city) {
  const key = process.env.KAKAO_REST_API_KEY;
  if (!key || city.countryCode !== "KR") return "";
  const u = `https://dapi.kakao.com/v2/local/geo/coord2address.json?x=${c.longitude}&y=${c.latitude}`;
  const response = await fetch(u, { headers: { authorization: `KakaoAK ${key}` }, signal: AbortSignal.timeout(15000) });
  return response.ok ? kakaoAddress(await response.json(), city) : (await response.body?.cancel(), Promise.reject(new Error(`kakao ${response.status}`)));
}

/** Kakao Local keyword search by the local name around the place (free key, Korea only); "" without key; throws on an error status. */
async function kakaoKeyword(c, city) {
  const key = process.env.KAKAO_REST_API_KEY;
  if (!key || city.countryCode !== "KR") return "";
  const q = new URLSearchParams({ query: c.localName || c.name, x: String(c.longitude), y: String(c.latitude), radius: String(SAME_PLACE_M), sort: "distance", size: "5" });
  const response = await fetch(`https://dapi.kakao.com/v2/local/search/keyword.json?${q}`, { headers: { authorization: `KakaoAK ${key}` }, signal: AbortSignal.timeout(15000) });
  return response.ok ? kakaoKeywordAddress(await response.json(), c, city) : (await response.body?.cancel(), Promise.reject(new Error(`kakao ${response.status}`)));
}

/** Nominatim answered with an error status (429, 403, its 629 block page): stop asking, never read it as "no address". */
export class LookupRefused extends Error { constructor(status) { super(`nominatim ${status}`); } }

async function reverse(c, city) {
  await pause(1100); // Nominatim usage policy: max 1 request per second
  const u = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&addressdetails=1&zoom=18&accept-language=en&lat=${c.latitude}&lon=${c.longitude}`;
  const response = await fetch(u, { headers: { "user-agent": UA }, signal: AbortSignal.timeout(20000) });
  if (!response.ok) { await response.body?.cancel(); throw new LookupRefused(response.status); }
  return reverseAddress(await response.json(), city);
}

/** Wikidata id of a normalized place ("wikidata:Q1" category), or null. */
export function wikidataId(c) {
  const tag = (c?.categories ?? []).find((x) => /^wikidata:Q\d+$/.test(x));
  return tag ? tag.slice("wikidata:".length) : null;
}

export async function knownIds(ids) {
  const known = new Set();
  for (let i = 0; i < ids.length; i += 90) {
    const chunk = ids.slice(i, i + 90);
    const rows = await d1(`SELECT place_id id FROM apify_spot_candidates WHERE place_id IN (${chunk.map(() => "?").join(", ")})`, chunk);
    rows.forEach((r) => known.add(r.id));
  }
  return known;
}

export const INSERT_CANDIDATE_SQL = `INSERT INTO apify_spot_candidates (run_id, city_slug, place_id, name, address, latitude, longitude, maps_url,
  category_name, categories, total_score, reviews_count, price, primary_image_url, discovery_query, recommended_localley_score, source_type)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, 'osm notable places', 3, ?)
  ON CONFLICT (place_id) DO NOTHING RETURNING id`;

export function candidateParams(runId, c, image) {
  return [runId, c.citySlug, c.placeId, c.name, c.address, c.latitude, c.longitude, c.mapsUrl, c.categoryName, JSON.stringify(c.categories), image, SOURCE_TYPE];
}

export async function dayRunId(date) {
  const row = (await d1("SELECT id FROM apify_spot_discovery_runs WHERE discovery_date = ?", [date]))[0];
  if (row) return row.id;
  const id = randomUUID(), now = new Date().toISOString();
  await d1(`INSERT INTO apify_spot_discovery_runs (id, discovery_date, city_slug, actor_id, actor_run_id, state, max_places, completed_at)
    VALUES (?, ?, 'osm-multi', ?, ?, 'succeeded', 100, ?)`, [id, date, ACTOR_ID, `osm:${date}:${id}`, now]);
  return id;
}

function readJson(file) { try { return JSON.parse(readFileSync(file, "utf8")); } catch { return {}; } }

export async function run({ apply = false, city: onlyCity = null, now = new Date(), log = console.log, stateDir = STATE_DIR } = {}) {
  const date = now.toISOString().slice(0, 10);
  const cities = parseCityList(readFileSync(join(ROOT, "lib/cities.ts"), "utf8"));
  const since = new Date(now.getTime() - WATCH_DAYS * 86400000).toISOString();
  const names = Object.values(cities).map((c) => c.name); // 30 cities: under the 100 bind-variable limit
  const newByCity = Object.fromEntries((await d1(`SELECT city, count(*) n FROM spots WHERE visible = 1 AND created_at >= ?
    AND city IN (${names.map(() => "?").join(", ")}) GROUP BY city`, [since, ...names])).map((r) => [r.city, r.n]));
  const stateFile = join(stateDir, "osm-discovery.json"), triedFile = join(stateDir, "osm-no-address.json");
  const state = readJson(stateFile);
  // Places without an exact address, with the day we asked: they must not use up the lookups of every later run.
  const retryAfter = new Date(now.getTime() - RETRY_DAYS * 86400000).toISOString().slice(0, 10);
  const noAddress = Object.fromEntries(Object.entries(readJson(triedFile)).filter(([, day]) => day > retryAfter));
  const picked = onlyCity ? [cities[onlyCity]].filter(Boolean) : pickCities(cities, newByCity, state);
  const out = { date, cities: {}, inserted: 0 };
  let runId = null, refused = ""; // one refusal ends the Nominatim lookups of the whole run
  // After every city, so a run that reaches the time limit of its cron line keeps the lookups it made.
  const saveState = () => {
    mkdirSync(stateDir, { recursive: true });
    writeFileSync(stateFile, JSON.stringify(state));
    writeFileSync(triedFile, JSON.stringify(noAddress));
  };
  const started = Date.now();
  for (const city of picked) {
    if (Date.now() - started > START_LIMIT_MS) { out.later = picked.slice(picked.indexOf(city)).map((c) => c.slug); break; }
    const stat = { found: 0, fresh: 0, exact: 0, inserted: 0 };
    out.cities[city.slug] = stat;
    let list;
    try { list = uniquePlaces((await overpass(city)).map((el) => normalizeOsm(el, city))); } catch (e) { stat.error = e.message; continue; }
    stat.found = list.length;
    const known = await knownIds(list.map((c) => c.placeId));
    const spots = (await d1("SELECT name, latitude lat, longitude lng FROM spots WHERE city = ?", [city.name])).map((r) => {
      let n = r.name; try { n = JSON.parse(r.name)?.en ?? r.name; } catch { /* plain text name */ }
      return { name: n, lat: Number(r.lat), lng: Number(r.lng) };
    });
    const fresh = list.filter((c) => !known.has(c.placeId) && !isListed({ ...c, lat: c.latitude, lng: c.longitude }, spots)
      && !(LANDMARK_POSTCODES[city.slug] && isListedLandmark(c, spots)));
    stat.fresh = fresh.length;
    // A public spot needs a real photo: keep only places whose Wikidata item has an image (P18) and sits within 1 km. The promoter stores it in R2.
    let photosFailed = false;
    const images = await p18Files(fresh.map(wikidataId).filter(Boolean)).catch((e) => { stat.error = `wikidata: ${e.message}`; photosFailed = true; return {}; });
    const imageOf = (c) => imageNear(images[wikidataId(c)], { lat: c.latitude, lng: c.longitude });
    const withPhoto = uniquePhotos(mergeSameItem(fresh.filter(imageOf)), imageOf);
    stat.withPhoto = withPhoto.length;
    let streetsFailed = false;
    const streets = city.countryCode === "JP"
      ? await wikidataStreetAddresses(withPhoto.map(wikidataId).filter(Boolean)).catch((e) => { stat.error = `wikidata P6375: ${e.message}`; streetsFailed = true; return {}; })
      : {};
    let lookups = 0;
    const open = withPhoto.filter((c) => c.address || !noAddress[c.placeId]);
    stat.open = open.length; // has an address, never asked for an address, or asked more than RETRY_DAYS ago
    for (const c of rankCandidates(open)) {
      if (stat.exact >= MAX_PER_CITY) break;
      let sure = !streetsFailed && !(city.countryCode === "KR" && !process.env.KAKAO_REST_API_KEY); // every source answered: only then "no address" is remembered
      const unsure = () => { sure = false; return ""; };
      if (!c.address && city.countryCode === "KR") c.address = await kakaoKeyword(c, city).catch(unsure);
      if (!c.address && (refused || lookups >= MAX_REVERSE_PER_CITY)) sure = false; // not asked this time
      else if (!c.address) {
        lookups++;
        c.address = await reverse(c, city).catch((e) => { if (e instanceof LookupRefused) refused = e.message; return unsure(); });
      }
      if (!c.address) c.address = wikidataAddress(streets[wikidataId(c)], city) || await kakaoReverse(c, city).catch(unsure);
      if (!c.address) { if (sure) noAddress[c.placeId] = date; continue; }
      stat.exact++;
      const image = commonsFileUrl(imageOf(c));
      if (!apply) { log(`would insert: ${city.name} | ${c.name} | ${c.categoryName} | ${c.address} | ${image}`); continue; }
      runId ??= await dayRunId(date);
      // No OR IGNORE: it also swallowed CHECK failures (2026-11-17: 45 rows "inserted", 0 stored). Only a known place_id is skipped.
      const added = await d1(INSERT_CANDIDATE_SQL, candidateParams(runId, c, image)).catch((e) => { stat.error = `insert: ${e.message}`; return null; });
      if (!added) break;
      if (added.length) { stat.inserted++; out.inserted++; }
    }
    if (refused) stat.error = refused; // not marked as queried: the next run asks again
    else if (apply && !photosFailed) state[city.slug] = date; // no photo answer: ask this city again tomorrow
    if (apply) saveState();
  }
  return out;
}

async function main() {
  const args = process.argv.slice(2);
  const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
  const out = await run({ apply: args.includes("--apply"), city: opt("--city") });
  console.log(`${new Date().toISOString()} osm discovery${args.includes("--apply") ? "" : " (dry run)"}: ${JSON.stringify(out)}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main().catch((e) => { console.error(`osm discovery failed: ${e.message}`); process.exitCode = 1; });
