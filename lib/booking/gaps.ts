import { gygSpotLink } from "@/lib/booking/gyg";

/**
 * Push UA2: visible spot pages that get no GetYourGuide booking step, counted per category.
 * The spot page always has a city, and most kinds only need a non-empty one, so a fixed city stands in when the row
 * has none. Push OC1: Beauty links depend on the real city and subcategories (spa / beauty tour cities), so the row
 * passes them when D1 has them (subcategories as a JSON array or its D1 text).
 */
type GapSpot = { name?: string | null; category?: string | null; city?: string | null; subcategories?: readonly string[] | string | null };

function tags(value: GapSpot["subcategories"]): string[] {
    if (Array.isArray(value)) return value.map(String);
    if (typeof value !== "string") return [];
    try {
        const parsed: unknown = JSON.parse(value);
        return Array.isArray(parsed) ? parsed.map(String) : [];
    } catch {
        return [];
    }
}

export function bookingGaps(spots: GapSpot[]): {
    total: number;
    gaps: Record<string, number>;
} {
    const gaps: Record<string, number> = {};
    for (const spot of spots) {
        if (gygSpotLink({ name: spot.name, category: spot.category, city: spot.city?.trim() || "City", subcategories: tags(spot.subcategories) }, "probe")) continue;
        const key = (spot.category ?? "").trim().toLowerCase() || "none";
        gaps[key] = (gaps[key] ?? 0) + 1;
    }
    return { total: spots.length, gaps };
}
