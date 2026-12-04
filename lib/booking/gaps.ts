import { gygSpotLink } from "@/lib/booking/gyg";

/**
 * Push UA2: visible spot pages that get no GetYourGuide booking step, counted per category.
 * The spot page always has a city, and gygSpotLink only needs a non-empty one, so a fixed city stands in.
 */
export function bookingGaps(spots: Array<{ name?: string | null; category?: string | null }>): {
    total: number;
    gaps: Record<string, number>;
} {
    const gaps: Record<string, number> = {};
    for (const spot of spots) {
        if (gygSpotLink({ name: spot.name, category: spot.category, city: "City" }, "probe")) continue;
        const key = (spot.category ?? "").trim().toLowerCase() || "none";
        gaps[key] = (gaps[key] ?? 0) + 1;
    }
    return { total: spots.length, gaps };
}
