import "server-only";
import { unstable_cache } from "next/cache";
import { appDataDb } from "@/lib/app-data/backend";
import { getCityBySlug } from "@/lib/cities";
import { parseStoredSpotPhotos } from "./own-photo";
import { PUBLIC_SPOT_NAME_EXCLUSION_PATTERNS, PUBLIC_SPOT_VISIBILITY_CACHE_VERSION } from "./public-quality";
import type { RawSpot } from "./transform";
import type { SpotsFilterState } from "./types";
import { isolateMemo } from "@/lib/isolate-memo";

/**
 * D1 versions of the public spot reads (Supabase exit step 3). `spots.visible` holds the public-quality
 * verdict computed at import with the same rules, so only the SQL-side filters, ordering and the
 * name/address dedupe are repeated here. Ordering mirrors Postgres (DESC sorts NULLs first).
 */

/** Columns the list needs before paging: dedupe keys, city/category/score counts. */
export type D1SpotKeyRow = Pick<RawSpot, "id" | "name" | "address" | "category" | "localley_score"> & {
  /** Coordinates: the map pin index and the same-name twin dedupe (dedupePublicSpotRows) use them. */
  latitude?: number | null;
  longitude?: number | null;
  /** Canonical city name (lib/cities.ts `name`); NULL for rows the backfill could not place. */
  city?: string | null;
  /** Push OD1: a Beauty row tagged Clinics (hidden from the default Beauty view, so the landing count skips it). */
  clinic?: boolean;
};

/** 1 for a Beauty row whose subcategories (JSON text) carry the Clinics group, as isClinicSpot reads it. */
const CLINIC_FLAG = `CASE WHEN s.category = 'Beauty' AND LOWER(COALESCE(s.subcategories, '')) LIKE '%"clinics"%' THEN 1 ELSE 0 END AS clinic`;
const NAME_EN = "json_extract(CASE WHEN json_valid(s.name) THEN s.name END, '$.en')";
const DESCRIPTION_EN = "json_extract(CASE WHEN json_valid(s.description) THEN s.description END, '$.en')";

function parseJson(value: unknown): unknown {
  if (typeof value !== "string") return value ?? null;
  if (!/^\s*[[{"]/.test(value)) return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

type Where = { sql: string[]; params: (string | number)[] };

/** Patterns without a wildcard are plain names: one NOCASE list compares like LIKE (ASCII letters in any case). */
const EXACT_NAMES = PUBLIC_SPOT_NAME_EXCLUSION_PATTERNS.filter((pattern) => !/[%_]/.test(pattern));
const LIKE_PATTERNS = PUBLIC_SPOT_NAME_EXCLUSION_PATTERNS.filter((pattern) => /[%_]/.test(pattern));

/**
 * True for a row with an English name that matches none of the patterns; NULL without an English name.
 * The name JSON is read once per row: one `NOT (json_extract(...) LIKE ?)` per pattern read it again for each of the
 * 41 patterns. The LIMIT keeps SQLite from merging the inner SELECT, which would copy the read into every LIKE.
 */
const NAME_ALLOWED = `(SELECT 1 FROM (SELECT ${NAME_EN} AS name_en LIMIT 1) n
      WHERE n.name_en COLLATE NOCASE NOT IN (${EXACT_NAMES.map(() => "?").join(", ")})
        AND NOT (${LIKE_PATTERNS.map(() => "n.name_en LIKE ?").join(" OR ")}))`;

/**
 * `first` holds the cheap tests (city, category, score, position). SQLite tests in this order, so they must stand
 * before the name test, which parses the name JSON (Seoul list on D1 2026-12-26: 64 ms after, 19 ms before).
 */
function visibilityWhere(first: Where = { sql: [], params: [] }): Where {
  return {
    sql: ["s.visible = 1", ...first.sql, NAME_ALLOWED],
    params: [...first.params, ...EXACT_NAMES, ...LIKE_PATTERNS],
  };
}

/**
 * The same name test for reads that return every row with its name (no LIMIT in SQL): one pattern in the Worker
 * instead of 41 LIKE tests per row in D1, which answers one query at a time.
 */
const EXCLUDED_NAME = new RegExp(PUBLIC_SPOT_NAME_EXCLUSION_PATTERNS.map((pattern) => {
  const text = pattern.replace(/^%|%$/g, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return `${pattern.startsWith("%") ? "" : "^"}${text}${pattern.endsWith("%") ? "" : "$"}`;
}).join("|"), "i");

/** False for an excluded name and for a row without an English name, as NAME_ALLOWED. */
export function isAllowedSpotName(nameEn: unknown): boolean {
  return typeof nameEn === "string" && !EXCLUDED_NAME.test(nameEn);
}

function orderBy(sortBy: SpotsFilterState["sortBy"]): string {
  const column = sortBy === "trending" ? "trending_score" : sortBy === "local" ? "local_percentage" : "localley_score";
  // The plus keeps SQLite off spots_related_order: these reads need most rows, and walking that index seeks each one.
  return `+s.${column} DESC NULLS FIRST, s.id ASC`;
}

/** Ordered key rows for one filter state (the Supabase list query without pagination). */
export async function d1FilteredSpotKeys(filters: SpotsFilterState): Promise<D1SpotKeyRow[]> {
  const first: Where = { sql: [], params: [] };
  const city = filters.city ? getCityBySlug(filters.city) : undefined;
  if (city) {
    // The `city` column holds the canonical lib/cities.ts name; the address only names the city in some rows
    // (local scripts, district-only addresses). Rows without a city keep the old address match.
    first.sql.push("(s.city = ? OR (s.city IS NULL AND s.address LIKE ?))");
    first.params.push(city.name, `%${city.name}%`);
  }
  if (filters.category) {
    first.sql.push("s.category = ?");
    first.params.push(filters.category);
  }
  if (filters.score) {
    first.sql.push("s.localley_score >= ?");
    first.params.push(filters.score);
  }
  const where: Where = { sql: ["s.visible = 1", ...first.sql], params: first.params };
  if (filters.search) {
    const term = `%${filters.search.replace(/[\\%_]/g, "\\$&")}%`;
    where.sql.push(`(${NAME_EN} LIKE ? ESCAPE '\\' OR ${DESCRIPTION_EN} LIKE ? ESCAPE '\\' OR s.address LIKE ? ESCAPE '\\')`);
    where.params.push(term, term, term);
  }
  return keyRows(`SELECT s.id, s.name, s.address, s.category, s.localley_score, s.city, s.latitude, s.longitude, ${CLINIC_FLAG} FROM spots s
    WHERE ${where.sql.join(" AND ")} ORDER BY ${orderBy(filters.sortBy)}`, where.params);
}

/** Every public candidate row, for the filter counts. */
export async function d1PublicSpotKeys(): Promise<D1SpotKeyRow[]> {
  return keyRows(`SELECT s.id, s.name, s.address, s.category, s.localley_score, s.city, s.latitude, s.longitude FROM spots s
    WHERE s.visible = 1 ORDER BY s.id ASC`, []);
}

/** Visible spots with a photo, counted per city. Rows without a city come per English address (spotMatchesCity places them). */
export type D1CityCount = { city: string | null; addressEn: string | null; spots: number };

export async function d1CityCounts(): Promise<D1CityCount[]> {
  // `visible` holds the shouldShowPublicSpot verdict; the photo test keeps the rows the planner always counted.
  const where = visibilityWhere({ sql: ["s.photos <> '[]'"], params: [] });
  const { results } = await appDataDb().prepare(`SELECT NULLIF(s.city, '') AS city_name,
      CASE WHEN NULLIF(s.city, '') IS NULL THEN json_extract(s.address_json, '$.en') END AS address_en, COUNT(*) AS spots
    FROM spots s WHERE ${where.sql.join(" AND ")} GROUP BY city_name, address_en`).bind(...where.params).all<Record<string, unknown>>();
  return results.map((row) => ({
    city: typeof row.city_name === "string" ? row.city_name : null,
    addressEn: typeof row.address_en === "string" ? row.address_en : null,
    spots: Number(row.spots),
  }));
}

/** Key rows without the excluded names (isAllowedSpotName); the SQL must not have a LIMIT. */
async function keyRows(sql: string, params: (string | number)[]): Promise<D1SpotKeyRow[]> {
  const { results } = await appDataDb().prepare(sql).bind(...params).all<Record<string, unknown>>();
  const named = results.map((row) => ({ row, name: parseJson(row.name) as RawSpot["name"] }));
  return named.filter(({ name }) => isAllowedSpotName(name && typeof name === "object" ? name.en : null)).map(({ row, name }) => ({
    id: String(row.id),
    name,
    address: (row.address ?? "") as RawSpot["address"],
    category: (row.category ?? null) as string | null,
    localley_score: typeof row.localley_score === "number" ? row.localley_score : null,
    city: typeof row.city === "string" ? row.city : null,
    ...("latitude" in row ? {
      latitude: typeof row.latitude === "number" ? row.latitude : null,
      longitude: typeof row.longitude === "number" ? row.longitude : null,
    } : {}),
    ...(row.clinic === 1 ? { clinic: true } : {}),
  }));
}

/** One visible spot by a pin key (an id prefix from the pin index); null when none or more than one match. */
export async function d1SpotByKeyPrefix(key: string): Promise<RawSpot | null> {
  const { results } = await appDataDb().prepare("SELECT s.id FROM spots s WHERE s.visible = 1 AND s.id >= ? AND s.id < ? LIMIT 2")
    .bind(key, `${key}~`).all<{ id: string }>();
  if (results.length !== 1) return null;
  const [row] = await d1SpotCardsByIds([String(results[0].id)]);
  return row ?? null;
}

/** Full card rows for the given ids, in the given order. Hidden spots are never returned. */
export async function d1SpotCardsByIds(ids: string[]): Promise<RawSpot[]> {
  if (ids.length === 0) return [];
  const { results } = await appDataDb().prepare(`SELECT s.*,
      (SELECT p.place_id FROM spot_listing_places p WHERE p.spot_id = s.id AND p.provider = 'google' LIMIT 1) AS google_place_id,
      (SELECT json_array(json_object('k', ph.r2_key, 's', ph.source, 'l', ph.licence, 'a', ph.author, 'u', ph.source_url)) FROM spot_photos ph WHERE ph.spot_id = s.id ORDER BY ph.position LIMIT 1) AS own_photo_json,
      d.name AS destination_name, d.slug AS destination_slug, a.name AS local_area_name
    FROM spots s
    LEFT JOIN geo_destinations d ON d.id = s.destination_id
    LEFT JOIN geo_local_areas a ON a.id = s.local_area_id
    WHERE s.visible = 1 AND s.id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(ids)).all<Record<string, unknown>>();
  const byId = new Map(results.map((row) => [String(row.id), toRawSpot(row)]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}

/** The first stored photo of a card row and the credit its licence asks for (null for tip/own photos). */
function ownPhotoFields(json: unknown): Pick<RawSpot, "own_photo" | "own_photo_credit"> {
  const photo = parseStoredSpotPhotos(json)[0];
  return {
    own_photo: photo?.src ?? null,
    own_photo_credit: photo?.label ? { label: photo.label, author: photo.author, sourceUrl: photo.sourceUrl } : null,
  };
}

export function toRawSpot(row: Record<string, unknown>): RawSpot {
  const lat = typeof row.latitude === "number" ? row.latitude : null;
  const lng = typeof row.longitude === "number" ? row.longitude : null;
  const photos = parseJson(row.photos);
  const subcategories = parseJson(row.subcategories);
  return {
    id: String(row.id),
    name: parseJson(row.name) as RawSpot["name"],
    description: parseJson(row.description) as RawSpot["description"],
    address: (row.address ?? "") as RawSpot["address"],
    category: (row.category ?? null) as string | null,
    subcategories: Array.isArray(subcategories) ? subcategories.map(String) : null,
    location: lat !== null && lng !== null ? { type: "Point", coordinates: [lng, lat] } : null,
    localley_score: typeof row.localley_score === "number" ? row.localley_score : null,
    local_percentage: typeof row.local_percentage === "number" ? row.local_percentage : null,
    best_times: parseJson(row.best_times) as RawSpot["best_times"],
    photos: Array.isArray(photos) ? photos.map(String) : null,
    google_place_id: typeof row.google_place_id === "string" ? row.google_place_id : null,
    ...ownPhotoFields(row.own_photo_json),
    tips: parseJson(row.tips),
    verified: row.verified === 1,
    trending_score: typeof row.trending_score === "number" ? row.trending_score : 0,
    destination: row.destination_name == null ? null : {
      name: parseJson(row.destination_name) as RawSpot["name"],
      slug: typeof row.destination_slug === "string" ? row.destination_slug : undefined,
    },
    localArea: row.local_area_name == null ? null : { name: parseJson(row.local_area_name) as RawSpot["name"] },
  };
}

/** Spots that came in through a social submission (direct link or a created candidate). */
export async function d1CommunitySpotIds(spotIds: string[]): Promise<Set<string>> {
  if (spotIds.length === 0) return new Set();
  const { results } = await appDataDb().prepare(`SELECT spot_id FROM social_spot_submissions WHERE spot_id IN (SELECT value FROM json_each(?1))
    UNION SELECT spot_id FROM social_spot_submission_candidates WHERE spot_id IN (SELECT value FROM json_each(?1))`)
    .bind(JSON.stringify(spotIds)).all<{ spot_id: string }>();
  return new Set(results.map((row) => row.spot_id));
}

export type D1WeeklyRanking = { city_slug: string; spot_id: string; rank: number; score: number; post_count: number; platform_count: number };

/** Weekly rankings: one city by rank, or all cities by score; top 10. */
export async function d1WeeklyRankings(weekStart: string, citySlug: string | null): Promise<D1WeeklyRanking[]> {
  const { results } = await appDataDb().prepare(`SELECT city_slug, spot_id, rank, score, post_count, platform_count
    FROM weekly_city_spot_rankings WHERE week_start = ?${citySlug ? " AND city_slug = ?" : ""}
    ORDER BY ${citySlug ? "rank ASC" : "score DESC NULLS FIRST"} LIMIT 10`)
    .bind(...(citySlug ? [weekStart, citySlug] : [weekStart])).all<D1WeeklyRanking>();
  return results;
}

/**
 * The exact imported Supabase row (legacy_spot_source.payload), so detail and photo reads apply the same
 * public-quality rules to the same fields. Callers still run shouldShowPublicSpot on it.
 */
export async function d1SpotSource(id: string): Promise<(RawSpot & Record<string, unknown>) | null> {
  // Up to 8 stored photos in position order, with the credit fields their licence needs, in the same single read.
  const row = await appDataDb().prepare(`SELECT l.payload, (SELECT json_group_array(json_object('k', ph.r2_key, 's', ph.source,
        'l', ph.licence, 'a', ph.author, 'u', ph.source_url)) FROM (SELECT * FROM spot_photos WHERE spot_id = l.spotId ORDER BY position LIMIT 8) ph) AS stored_photos,
      (SELECT s.city FROM spots s WHERE s.id = l.spotId) AS spot_city,
      (SELECT COUNT(*) FROM spot_reviews r WHERE r.spot_id = l.spotId AND r.hidden = 0) AS review_count,
      (SELECT ROUND(AVG(r.rating), 1) FROM spot_reviews r WHERE r.spot_id = l.spotId AND r.hidden = 0) AS average_rating
    FROM legacy_spot_source l WHERE l.spotId = ?`).bind(id.toLowerCase()).first<{ payload: string; stored_photos: string | null;
      spot_city: string | null; review_count: number | null; average_rating: number | null }>();
  if (!row) return null;
  const spot: unknown = JSON.parse(row.payload);
  if (!spot || typeof spot !== "object" || Array.isArray(spot) || (spot as { id?: unknown }).id !== id.toLowerCase()) {
    throw new Error("Invalid D1 spot source");
  }
  const storedPhotos = parseStoredSpotPhotos(row.stored_photos);
  const base = spot as RawSpot & Record<string, unknown>;
  // The imported payload often has no city; the spots row has the curated one (the photo route's listing check needs it).
  const city = typeof base.city === "string" && base.city.trim() ? base.city : row.spot_city ?? null;
  // Our own users' visible reviews only (item 6): the page's schema.org AggregateRating reads these, not the import payload.
  return { ...base, city, own_photo: storedPhotos[0]?.src ?? null, stored_photos: storedPhotos,
    review_count: row.review_count ?? 0, average_rating: row.average_rating ?? 0 };
}

export type D1CommunitySubmission = {
  contributor_credit: string; platform: string; status: string; created_at: string;
  research_summary: string | null; canonical_url: string; research: { createdCandidates?: { spotId?: string | null; status?: string }[] } | null;
};

/** Oldest submission that created the spot, directly or as one of its research candidates. */
export async function d1CommunitySubmission(spotId: string): Promise<D1CommunitySubmission | null> {
  const columns = "contributor_credit, platform, status, created_at, research_summary, canonical_url, research";
  // One round trip (EM4 2026-11-28: the second, sequential read cost ~35 ms on every spot page miss). A direct
  // submission wins over one whose research created the spot; within each, the oldest.
  const row = await appDataDb().prepare(`SELECT ${columns} FROM social_spot_submissions WHERE spot_id = ?1 OR (json_valid(research) AND EXISTS (
      SELECT 1 FROM json_each(research, '$.createdCandidates') c WHERE json_extract(c.value, '$.spotId') = ?1))
    ORDER BY (spot_id IS ?1) DESC, created_at ASC LIMIT 1`).bind(spotId).first<Record<string, unknown>>();
  if (!row) return null;
  return { ...row, research: parseJson(row.research) } as D1CommunitySubmission;
}

// Same order as the Supabase query (DESC NULLS FIRST; localley_score >= ? excludes NULL scores), written to match the
// spots_related_order index (migration 0046) so SQLite reads in index order and stops at LIMIT.
export const RELATED_ORDER = "s.localley_score DESC, (s.local_percentage IS NULL) DESC, s.local_percentage DESC, s.id ASC";

/** Related-spot candidates in one city (the Supabase related query), as source rows. */
export async function d1RelatedSpotSources(city: string, excludeId: string, minimumScore: number, limit: number): Promise<RawSpot[]> {
  // The candidate list depends on the city and score only, so every spot page of a city shares one cached read
  // (D1 2026-11-03: 943 reads/day, one per spot page render). One extra row keeps `limit` rows after the exclude.
  const exclude = excludeId.toLowerCase();
  const rows = await cityRelatedCandidates(city, minimumScore, limit + 1);
  return rows.filter((row) => String(row.id).toLowerCase() !== exclude).slice(0, limit);
}

// Isolate memo in front: the cold incremental-cache read cost 135-860 ms on the first spot page per isolate (EM4).
const cityRelatedCandidates = isolateMemo(unstable_cache(d1CityRelatedCandidates, ["d1-related-candidates", PUBLIC_SPOT_VISIBILITY_CACHE_VERSION],
  { revalidate: 3600, tags: ["spots"] }), 5 * 60_000);

/** Top related candidates in one city, in RELATED_ORDER; the caller removes the current spot. */
export async function d1CityRelatedCandidates(city: string, minimumScore: number, limit: number): Promise<RawSpot[]> {
  const where = visibilityWhere({ sql: ["s.localley_score >= ?", "s.address LIKE ?", "json_array_length(l.payload, '$.photos') > 0"],
    params: [minimumScore, `%${city}%`] });
  where.sql.shift(); // Related spots filter on the source photos, not the import verdict, exactly like the Supabase query.
  const { results } = await appDataDb().prepare(`SELECT l.payload,
      (SELECT json_array(json_object('k', ph.r2_key, 's', ph.source, 'l', ph.licence, 'a', ph.author, 'u', ph.source_url)) FROM spot_photos ph WHERE ph.spot_id = s.id ORDER BY ph.position LIMIT 1) AS own_photo_json
    FROM spots s JOIN legacy_spot_source l ON l.spotId = s.id
    WHERE ${where.sql.join(" AND ")}
    ORDER BY ${RELATED_ORDER} LIMIT ?`)
    .bind(...where.params, limit).all<{ payload: string; own_photo_json: string | null }>();
  return results.map((row) => ({ ...(JSON.parse(row.payload) as RawSpot), ...ownPhotoFields(row.own_photo_json) }));
}

/** Card rows of visible spots inside a coordinate window (helper 5 "open nearby"); callers sort by exact distance. */
export async function d1SpotsInBox(box: { minLat: number; maxLat: number; minLng: number; maxLng: number }, limit: number): Promise<RawSpot[]> {
  const where = visibilityWhere({ sql: ["s.latitude BETWEEN ? AND ?", "s.longitude BETWEEN ? AND ?"],
    params: [box.minLat, box.maxLat, box.minLng, box.maxLng] });
  const { results } = await appDataDb().prepare(`SELECT s.*,
      (SELECT p.place_id FROM spot_listing_places p WHERE p.spot_id = s.id AND p.provider = 'google' LIMIT 1) AS google_place_id,
      (SELECT json_array(json_object('k', ph.r2_key, 's', ph.source, 'l', ph.licence, 'a', ph.author, 'u', ph.source_url)) FROM spot_photos ph WHERE ph.spot_id = s.id ORDER BY ph.position LIMIT 1) AS own_photo_json
    FROM spots s
    WHERE ${where.sql.join(" AND ")}
    LIMIT ?`).bind(...where.params, limit).all<Record<string, unknown>>();
  return results.map(toRawSpot);
}

export type D1PhotoCredit = { spotId: string; spotName: RawSpot["name"]; city: string | null; src: string; credit: string; sourceUrl: string | null };

/** Every credited stored photo of a visible spot (the /credits page), grouped by city then spot. */
export async function d1PhotoCredits(): Promise<D1PhotoCredit[]> {
  const { results } = await appDataDb().prepare(`SELECT s.id, s.name, s.city, json_group_array(json_object('k', ph.r2_key, 's', ph.source,
        'l', ph.licence, 'a', ph.author, 'u', ph.source_url)) AS stored_photos
    FROM spots s JOIN (SELECT * FROM spot_photos WHERE source IN ('commons', 'kto', 'pexels', 'opendata') ORDER BY spot_id, position) ph ON ph.spot_id = s.id
    WHERE s.visible = 1 GROUP BY s.id ORDER BY s.city IS NULL, s.city, s.id LIMIT 5000`).all<Record<string, unknown>>();
  return results.flatMap((row) => parseStoredSpotPhotos(row.stored_photos).flatMap((photo) => photo.credit ? [{
    spotId: String(row.id), spotName: parseJson(row.name) as RawSpot["name"], city: typeof row.city === "string" ? row.city : null,
    src: photo.src, credit: photo.credit, sourceUrl: photo.sourceUrl,
  }] : []));
}

/**
 * Every public spot id with its real last change (sitemap lastmod): the newest of the row's created_at,
 * an approved stored photo and a visible tip. spots has no updated_at column; never "now".
 */
export type D1SitemapSpot = {
  id: string; lastmod: string | null; name: string; address: string; description: string; hasPhoto: boolean; hasOwnPhoto: boolean; city: string | null;
  /** Twin dedupe keys (dedupePublicSpotRows), the same as the hub list. */
  latitude: number | null; longitude: number | null; google_place_id: string | null;
};

/**
 * Every public spot for the sitemap, in the hub's score order (so the name+address dedupe keeps the same row as the
 * hub). Description and photo flag come from the page's own source (legacy_spot_source payload) so the sitemap filter
 * and the page's noindex decision agree (lib/seo/spot-indexable.ts).
 */
export async function d1SitemapSpots(): Promise<D1SitemapSpot[]> {
  const { results } = await appDataDb().prepare(`SELECT s.id, ${NAME_EN} AS name_en, s.address, s.city, s.latitude, s.longitude,
      (SELECT p.place_id FROM spot_listing_places p WHERE p.spot_id = s.id AND p.provider = 'google' LIMIT 1) AS google_place_id,
      CASE json_type(l.payload, '$.description') WHEN 'object' THEN json_extract(l.payload, '$.description.en')
        WHEN 'text' THEN json_extract(l.payload, '$.description') END AS description,
      (EXISTS (SELECT 1 FROM spot_photos ph WHERE ph.spot_id = s.id)
        OR COALESCE(json_extract(l.payload, '$.google_place_id'), '') <> ''
        OR COALESCE(json_array_length(l.payload, '$.photos'), 0) > 0) AS has_photo,
      EXISTS (SELECT 1 FROM spot_photos ph WHERE ph.spot_id = s.id) AS has_own_photo,
      NULLIF(MAX(COALESCE(substr(s.created_at, 1, 19), ''),
      COALESCE((SELECT MAX(substr(ph.approved_at, 1, 19)) FROM spot_photos ph WHERE ph.spot_id = s.id), ''),
      COALESCE((SELECT MAX(substr(t.created_at, 1, 19)) FROM spot_tips t WHERE t.spot_id = s.id AND t.status = 'visible'), '')), '') AS lastmod
    FROM spots s LEFT JOIN legacy_spot_source l ON l.spotId = s.id
    WHERE s.visible = 1 ORDER BY ${orderBy("score")}`).bind().all<Record<string, unknown>>();
  return results.filter((row) => isAllowedSpotName(row.name_en)).map((row) => {
    const address = parseJson(row.address);
    return {
      id: String(row.id),
      lastmod: typeof row.lastmod === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(row.lastmod) ? `${row.lastmod}+00:00` : null,
      name: typeof row.name_en === "string" ? row.name_en : "",
      address: typeof address === "string" ? address
        : address && typeof address === "object" ? String((address as Record<string, unknown>).en ?? Object.values(address)[0] ?? "") : "",
      description: typeof row.description === "string" ? row.description : "",
      hasPhoto: Number(row.has_photo) === 1,
      hasOwnPhoto: Number(row.has_own_photo) === 1,
      city: typeof row.city === "string" && row.city ? row.city : null,
      latitude: typeof row.latitude === "number" ? row.latitude : null,
      longitude: typeof row.longitude === "number" ? row.longitude : null,
      google_place_id: typeof row.google_place_id === "string" && row.google_place_id ? row.google_place_id : null,
    };
  });
}
