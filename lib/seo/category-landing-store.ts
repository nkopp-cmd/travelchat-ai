import "server-only";
import { ENABLED_CITIES } from "@/lib/cities";
import { cityDirectory } from "@/lib/spots/city-directory-store";
import { BEAUTY_LANDING_MIN, countBeautyEntries } from "./category-landing";

/** Beauty spots in one city hub (the cached hourly directory read; 0 outside D1). */
export async function beautySpotCount(citySlug: string): Promise<number> {
  return countBeautyEntries(await cityDirectory(citySlug));
}

/** Enabled cities whose Beauty landing is indexable (>= BEAUTY_LANDING_MIN spots), for the sitemap. */
export async function qualifiedBeautyLandings(): Promise<string[]> {
  const counts = await Promise.all(ENABLED_CITIES.map(async (city) => [city.slug, await beautySpotCount(city.slug)] as const));
  return counts.filter(([, count]) => count >= BEAUTY_LANDING_MIN).map(([slug]) => slug);
}
