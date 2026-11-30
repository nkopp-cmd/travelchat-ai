import { spotsListingHref } from "@/lib/spots/hub-url";
import { SpotRail } from "@/components/spots/spot-rail";
import { SpotCard } from "@/components/spots/spot-card";
import type { WeeklyTrendingSpot } from "@/lib/spots/weekly-trending";

export function WeeklyTrendingSpots({ items, citySlug, priority = true }: { items: WeeklyTrendingSpot[]; citySlug?: string | null; priority?: boolean }) {
  const allParams = new URLSearchParams({ sort: "trending" });
  if (citySlug) allParams.set("city", citySlug);
  return <SpotRail items={items.map((item, index) => ({ key: `${item.citySlug}-${item.spot.id}`, card: <SpotCard spot={item.spot} priority={priority && index === 0} /> }))}
    eyebrow="Trending now" title="Places worth a detour" lede="From the last two weeks of public social posts."
    trackLabel="Trending spots" seeAll={{ href: `${spotsListingHref(allParams)}#spot-results`, label: "See all" }} />;
}
