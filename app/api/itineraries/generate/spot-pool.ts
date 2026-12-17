import type { createSupabaseAdmin } from "@/lib/supabase";
import { getCityByName } from "@/lib/cities";
import { distanceKm } from "@/lib/geocoding";
import { parseSpotCoordinates } from "@/lib/spots/coordinates";
import { applyPublicSpotVisibilityFilters } from "@/lib/spots/public-quality";
import { hasGroundingDescription } from "@/lib/itineraries/grounded-generation";

/** Rows sent to rankItineraryGroundingSpots per city. */
export const ITINERARY_SPOT_POOL_LIMIT = 80;
/** Rows read per city query before the radius and description cuts (the facade cannot filter on either). Push PT2b:
 * 200 kept only 15 Singapore rows with a full description (most are below the 60-char ranking floor); 500 keeps 45. */
export const ITINERARY_SPOT_QUERY_LIMIT = 500;
/** Day-route radius around the city center. Spots further out (Sapa, Ha Long, north Bali) break every day route. */
export const ITINERARY_SPOT_RADIUS_KM = 20;

type SpotPoolRow = {
  id?: string | null;
  verified?: boolean | number | null;
  localley_score?: number | null;
  local_percentage?: number | null;
};

/** Verified first, then score DESC, then local_percentage DESC (NULLs last): the order of each query. */
function byPoolOrder(a: SpotPoolRow, b: SpotPoolRow): number {
  return Number(Boolean(b.verified)) - Number(Boolean(a.verified))
    || (b.localley_score ?? -Infinity) - (a.localley_score ?? -Infinity)
    || (b.local_percentage ?? -Infinity) - (a.local_percentage ?? -Infinity);
}

/**
 * Candidate spots for a grounded itinerary: every PUBLIC spot of the city (photo, visible, score >= 3). `verified` is
 * only a seed flag (12 of 15 cities had too few verified spots and every default plan there returned 422), so it is a
 * sort key, not a filter: verified spots come first BEFORE the limit (an old filter-after-limit bug kept 7 of 25
 * verified Seoul spots), unverified public spots fill the rest. Ranking still drops rows without a 60-char
 * description, a real photo or coordinates.
 *
 * City match = the /spots list rule (lib/spots/d1-queries.ts, lib/city-spot-counts.ts spotMatchesCity):
 * `city = name OR (city IS NULL AND address->>en ILIKE '%name%')`. The facade has no or(), so two queries, each
 * limited, merged and cut to the limit. Address-only found 3 Hanoi/HCMC spots while /spots listed 50+.
 *
 * Rows the ranking drops anyway (description under 60 chars) are removed BEFORE the limit (push PT2b): 67 of the top
 * 80 Singapore rows had short descriptions, so the plan was built from 13 spots and could not keep a day compact.
 *
 * Only spots within ITINERARY_SPOT_RADIUS_KM of the city center (lib/cities.ts) join: a Hanoi pool with Sapa and
 * Ha Long, or Chiang Mai/Ubud pools spread over 60+ km, could not build one feasible day route (422 for the default
 * plan). Rows without coordinates stay (ranking drops them); an unknown city keeps every row.
 *
 * `spotId` (the "Plan a trip" button on a spot page) is loaded by id with the same public filters and joins the pool
 * even outside the top rows, so pinSelectedSpot can find it. A spot of another city is not added.
 */
export async function itinerarySpotPoolQuery(
  supabase: ReturnType<typeof createSupabaseAdmin>,
  cityName: string,
  spotId?: string,
) {
  const base = () => supabase.from("spots").select("*");
  const ranked = <Q extends ReturnType<typeof base>>(query: Q) =>
    applyPublicSpotVisibilityFilters(query.gte("localley_score", 3))
      .order("verified", { ascending: false, nullsFirst: false })
      .order("localley_score", { ascending: false })
      .order("local_percentage", { ascending: false })
      .limit(ITINERARY_SPOT_QUERY_LIMIT);

  const [byColumn, byAddress, byId] = await Promise.all([
    ranked(base().eq("city", cityName)),
    ranked(base().is("city", null).ilike("address->>en", `%${cityName}%`)),
    spotId
      ? applyPublicSpotVisibilityFilters(base().eq("id", spotId).gte("localley_score", 3)).limit(1)
      : Promise.resolve({ data: [], error: null }),
  ]);
  const error = byColumn.error ?? byAddress.error;
  if (error) return { data: null, error };
  // Rows keep the query's own row type (select("*")); only the sort reads the score fields.
  const inRadius = withinCityRadius(cityName);
  const rows = [...(byColumn.data ?? []), ...(byAddress.data ?? [])]
    .filter(inRadius)
    .filter((spot) => hasGroundingDescription(spot as { description?: string }))
    .sort(byPoolOrder)
    .slice(0, ITINERARY_SPOT_POOL_LIMIT);
  // A failed pin lookup only loses the pin, never the plan.
  const pinned = (byId.error ? [] : byId.data ?? []).find((spot) => pinnedSpotInCity(spot, cityName));
  if (pinned && !rows.some((spot) => (spot as SpotPoolRow).id === (pinned as SpotPoolRow).id)) rows.push(pinned);
  return { data: rows, error: null };
}

type CityRow = { city?: string | null; address?: unknown };

function pinnedSpotInCity(spot: unknown, cityName: string): boolean {
  const { city, address } = spot as CityRow;
  if (city) return city === cityName;
  const en = typeof address === "object" && address ? (address as { en?: unknown }).en : address;
  return typeof en === "string" && en.toLowerCase().includes(cityName.toLowerCase());
}

function withinCityRadius(cityName: string): (spot: unknown) => boolean {
  const city = getCityByName(cityName);
  const center = city?.center;
  // Jeju's destination covers the island, including Seogwipo. The catalog center is on the north coast.
  // Keep the normal per-day leg and spread checks even when the trip spans both coasts.
  const radius = city?.slug === "jeju" ? 40 : ITINERARY_SPOT_RADIUS_KM;
  if (!center) return () => true;
  return (spot) => {
    const point = parseSpotCoordinates((spot as { location?: unknown }).location);
    return !point || distanceKm(center.lat, center.lng, point.lat, point.lng) <= radius;
  };
}
