import "server-only";
import { unstable_cache } from "next/cache";
import { createSupabaseClient } from "@/lib/supabase";
import { ENABLED_CITIES, CityConfig } from "@/lib/cities";
import {
  applyPublicSpotVisibilityFilters,
  PUBLIC_SPOT_VISIBILITY_CACHE_VERSION,
  type PublicSpotQualityInput,
} from "@/lib/spots/public-quality";
import { dataBackend } from "@/lib/app-data/backend";
import { countSpotsByCity, sumCityCounts } from "@/lib/city-spot-counts";
import { d1CityCounts } from "@/lib/spots/d1-queries";
import { isPlannerCity } from "@/lib/trips/planner-cities";
import { runCityGeographyShadowComparison } from "@/lib/geography/city-shadow";

// Public city catalog with live spot counts: GET /api/cities and the planner's server render
// (app/itineraries/new) read the same cached result.

// Thresholds for city status
export const THRESHOLDS = {
  recommended: 150,  // Full experience
  available: 60,     // Good coverage
  beta: 1,           // Limited but available
};

export type CityStatus = "recommended" | "available" | "beta" | "hidden";

export interface CityWithCount extends CityConfig {
  spotCount: number;
  status: CityStatus;
}

async function readCityCounts(): Promise<Map<string, number> | null> {
  // D1 counts itself: about 40 small rows. The read below sent 6 MB (every photo address) and used 0.4 s of CPU.
  if (dataBackend() === "d1") return sumCityCounts(await d1CityCounts());

  // ONE read of the visible spots for all cities: a '%city%' match cannot use an index, so one query per
  // city read the whole table 30 times (D1 2026-10-27: 13,382 runs, 44.1M rows read for 1.2M returned).
  const { data, error } = await applyPublicSpotVisibilityFilters(
    createSupabaseClient().from("spots").select("name, address, city, location, photos, google_place_id"),
  );
  if (!error) return countSpotsByCity((data || []) as PublicSpotQualityInput[]);
  console.error("[api/cities] Supabase error:", error.message);
  return null;
}

export async function fetchCitiesWithCounts(): Promise<CityWithCount[]> {
  let counts: Map<string, number> | null = null;
  try {
    counts = await readCityCounts();
  } catch (err) {
    console.error("[api/cities] Failed to fetch city counts:", err);
  }

  const results = ENABLED_CITIES.map((city) => {
    const spotCount = counts?.get(city.slug) ?? 0;
    const status: CityStatus = spotCount >= THRESHOLDS.recommended ? "recommended"
                 : spotCount >= THRESHOLDS.available ? "available"
                 : spotCount >= THRESHOLDS.beta ? "beta"
                 : "hidden";
    return { ...city, spotCount, status };
  });

  // Log summary for debugging
  const visibleCount = results.filter(c => c.status !== "hidden").length;
  const totalSpots = results.reduce((sum, c) => sum + c.spotCount, 0);
  console.log(`[api/cities] Fetched ${results.length} cities: ${visibleCount} visible, ${totalSpots} total spots`);

  if (visibleCount === 0 && ENABLED_CITIES.length > 0) {
    console.warn("[api/cities] WARNING: 0 visible cities! Possible Supabase connection issue or empty spots table.");
  }

  await runCityGeographyShadowComparison(
    results.map((city) => ({ slug: city.slug, spotCount: city.spotCount })),
  );

  return results;
}

// One hour: the read scans every visible spot (~90 ms, 3,300 rows; D1 2026-11-03: 194 runs/day at 300 s) and the
// counts move slowly. Only this timer refreshes them: the "spots" and "cities" tags do not reach the tag database
// (cloudflare/opennext/tag-cache-filter.ts).
export const CITY_COUNTS_REVALIDATE_SECONDS = 3600;
export const getCachedCities = unstable_cache(
  fetchCitiesWithCounts,
  ["cities-with-counts", PUBLIC_SPOT_VISIBILITY_CACHE_VERSION],
  { revalidate: CITY_COUNTS_REVALIDATE_SECONDS, tags: ["spots", "cities"] }
);


/** Planner destination list: the rows of GET /api/cities?minSpots=1 that can fill a trip (isPlannerCity), same order. */
export interface PlannerCity {
  slug: string;
  name: string;
  emoji: string;
  vibe?: string;
  heroImage?: string;
  spotCount: number;
  status: "recommended" | "available" | "beta";
}

export function toPlannerCities(cities: CityWithCount[]): PlannerCity[] {
  return cities
    .filter((city) => isPlannerCity(city) && city.status !== "hidden")
    .sort((a, b) => b.spotCount - a.spotCount)
    .map(({ slug, name, emoji, vibe, heroImage, spotCount, status }) => ({
      slug, name, emoji, ...(vibe ? { vibe } : {}), ...(heroImage ? { heroImage } : {}), spotCount,
      status: status as PlannerCity["status"],
    }));
}

export async function plannerCities(): Promise<PlannerCity[]> {
  return toPlannerCities(await getCachedCities());
}
