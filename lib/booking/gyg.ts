import { isFreeStop } from "@/lib/booking/match";
import { beautyGroup } from "@/lib/spots/beauty-category.mjs";

/**
 * Push DR1 / booking plan B7: one GetYourGuide search link for a paid-entry landmark spot.
 * It needs no partner API call, so it renders in the cached HTML for every visitor
 * (the Viator card needs a session and a matched product).
 */

/** Spot category words where a name search on GetYourGuide finds tickets or tours for that place. */
const GYG_CATEGORY_WORDS = [
    "temple", "palace", "shrine", "museum", "gallery", "attraction", "landmark", "tower", "observatory",
    "theme park", "amusement", "zoo", "aquarium", "castle", "fortress", "class", "workshop", "activity", "market",
    // Push GD1: the biggest spot categories in our data (culture 246, entertainment 84, historic 8 on 2026-12-01).
    "culture", "historic", "entertainment",
];

const PLACEHOLDER_IDS = new Set(["localley", "placeholder", "changeme", "test"]);

/** The real GetYourGuide partner id from the Worker env, or null (no link without it). */
export function gygPartnerId(env: Record<string, string | undefined> = process.env): string | null {
    const value = (env.GETYOURGUIDE_PARTNER_ID ?? "").trim();
    if (!/^[A-Za-z0-9]{3,32}$/.test(value) || PLACEHOLDER_IDS.has(value.toLowerCase())) return null;
    return value;
}

export function isGygSpotCategory(category?: string | null): boolean {
    const text = (category ?? "").toLowerCase();
    return GYG_CATEGORY_WORDS.some((word) => text.includes(word));
}

/** Push UA1: a transport spot that is itself a ride people buy a ticket for (Peak Tram, Star Ferry). Whole words only. */
const RIDE_NAME = /\b(tram|trams|tramway|tramways|ferry|cable car|ropeway|funicular|scenic railway|river cruise)\b/;
/** A station, stop, terminal or pier is where a ride starts, not the ride; a public escalator or road link has no ticket. */
const NOT_RIDE_NAME = /\b(station|stop|terminal|pier|link|escalator)\b/;

export function isBookableRide(spot: { name?: string | null; category?: string | null }): boolean {
    if (!(spot.category ?? "").toLowerCase().includes("transport")) return false;
    const name = (spot.name ?? "").toLowerCase();
    return RIDE_NAME.test(name) && !NOT_RIDE_NAME.test(name);
}

/** Search URL for one spot, or null when the spot is free, not a landmark type, or no partner id exists. */
export function gygSpotSearchUrl(
    spot: { name?: string | null; category?: string | null; city?: string | null },
    partnerId: string | null,
): string | null {
    const name = spot.name?.trim();
    const city = spot.city?.trim();
    if (!partnerId || !name || !city) return null;
    if (!isGygSpotCategory(spot.category) && !isBookableRide(spot)) return null;
    if (isFreeStop({ name, category: spot.category?.toLowerCase() })) return null;
    const params = new URLSearchParams({ q: `${name} ${city}`, partner_id: partnerId, cmp: "localley-spot" });
    return `https://www.getyourguide.com/s/?${params.toString()}`;
}

/** Spot category words for eating places: a GetYourGuide city food-tour search fits them (Push GC2). */
const FOOD_CATEGORY_WORDS = ["food", "cafe", "café", "restaurant", "dessert", "bakery", "noodle", "bbq"];

export function isFoodSpotCategory(category?: string | null): boolean {
    const text = (category ?? "").toLowerCase();
    return FOOD_CATEGORY_WORDS.some((word) => text.includes(word));
}

/**
 * Push GC2: food, cafe and street-food spots have no tickets, so a name search finds nothing. They get one
 * GetYourGuide food-tour search for their city instead. Null for other categories, a free stop or no partner id.
 */
export function gygFoodTourUrl(
    spot: { name?: string | null; category?: string | null; city?: string | null },
    partnerId: string | null,
): string | null {
    const city = spot.city?.trim();
    if (!partnerId || !city || !isFoodSpotCategory(spot.category)) return null;
    if (isFreeStop({ name: spot.name ?? undefined, category: spot.category?.toLowerCase() })) return null;
    const params = new URLSearchParams({ q: `${city} food tour`, partner_id: partnerId, cmp: "localley-spot-food" });
    return `https://www.getyourguide.com/s/?${params.toString()}`;
}

/** Spot category words for nightlife places (Push GD2) and outdoor places (Push GD3). */
const NIGHT_CATEGORY_WORDS = ["nightlife", "bar", "pub", "club"];
const OUTDOOR_CATEGORY_WORDS = ["outdoor", "nature", "hiking", "mountain", "island", "beach"];

/** Push TG2: shops are free to enter, so the city shopping-tour search is the bookable step. Whole words only. */
const SHOPPING_CATEGORY = /\b(shopping|shop|shops|boutique|fashion|mall|department store)\b/;
/** A coffee shop, barber shop or repair shop is not a shopping stop. */
const NOT_SHOPPING_CATEGORY = /\b(coffee|cafe|café|tea|barber|repair|tattoo|workshop|bakery)\b/;

/** Push UA3: a pier or ferry terminal is where boat trips start; a station or road link is not. */
const BOAT_START_NAME = /\b(pier|piers|ferry terminal|ferry pier|wharf|jetty)\b/;

export type GygSpotLinkKind = "spot" | "food" | "night" | "outdoor" | "shopping" | "boat" | "transport" | "spa" | "beauty";

/**
 * Beauty plan B9: cities where a "<city> spa massage" search finds real, bookable spa or massage products that name
 * the city (Viator partner freetext check 2026-12-12, at least 2 such products; evidence in CyberLink
 * claude-work/evidence/localley-beauty/b9/). Other cities get no spa link, so the page never shows an empty search.
 * Push OA3 (18:10Z re-check, viator-spa-oa3-2026-12-12.json): Seoul now has 2 (Hongdae K-beauty scalp spa), Tokyo
 * still 1, so Seoul is in and Tokyo stays out.
 */
export const SPA_BOOKABLE_CITIES: ReadonlySet<string> = new Set([
    "bangkok", "singapore", "seoul", "osaka", "kyoto", "hanoi", "ubud, bali", "ubud", "chiang mai", "da nang", "phuket", "siem reap", "hoi an",
]);

type SpaSpot = { name?: string | null; category?: string | null; city?: string | null; subcategories?: readonly string[] | null };

/** The Beauty group of a spot: its first known subcategory, else the keyword group of its name. */
function spotBeautyGroup(spot: SpaSpot): string | null {
    const tags = (spot.subcategories ?? []).map((tag) => String(tag).trim());
    const known = tags.find((tag) => ["Spa & bath", "Beauty services", "Cosmetics", "Clinics"].includes(tag));
    return known ?? beautyGroup(`${spot.name ?? ""} ${tags.join(" ")}`);
}

/**
 * Beauty plan B9: one GetYourGuide "<city> spa massage" search for a Spa & bath spot in a city with proven spa
 * products. Null for every other Beauty group (clinics never get a booking link), other cities, or no partner id.
 */
export function gygSpaUrl(spot: SpaSpot, partnerId: string | null): string | null {
    const city = spot.city?.trim();
    if (!partnerId || !city) return null;
    if ((spot.category ?? "").trim().toLowerCase() !== "beauty") return null;
    if (spotBeautyGroup(spot) !== "Spa & bath") return null;
    if (!SPA_BOOKABLE_CITIES.has(city.toLowerCase())) return null;
    const params = new URLSearchParams({ q: `${city.split(",")[0]} spa massage`, partner_id: partnerId, cmp: "localley-spot-spa" });
    return `https://www.getyourguide.com/s/?${params.toString()}`;
}
/**
 * Push OC1: cities where a "<city> beauty tour" search finds at least 2 bookable beauty tours that name the city
 * (Viator partner freetext check 2026-12-12 22:50Z, CyberLink claude-work/evidence/localley-beauty/oc1/): Seoul has a
 * Gangnam personal color tour, a skincare + hair spa tour and K-beauty scalp spas; Tokyo has 2 beauty tours and 2
 * makeup experiences. Busan and Bangkok had 0. Other cities get no beauty link.
 */
export const BEAUTY_TOUR_CITIES: ReadonlySet<string> = new Set(["seoul", "tokyo"]);

/**
 * Push OC1: one GetYourGuide "<city> beauty tour" search for a Cosmetics or Beauty services spot in a city with proven
 * beauty tours. Null for clinics (never a booking link), spas (gygSpaUrl), other cities, or no partner id.
 */
export function gygBeautyTourUrl(spot: SpaSpot, partnerId: string | null): string | null {
    const city = spot.city?.trim();
    if (!partnerId || !city) return null;
    if ((spot.category ?? "").trim().toLowerCase() !== "beauty") return null;
    const group = spotBeautyGroup(spot);
    if (group !== "Cosmetics" && group !== "Beauty services") return null;
    if (!BEAUTY_TOUR_CITIES.has(city.toLowerCase())) return null;
    const params = new URLSearchParams({ q: `${city} beauty tour`, partner_id: partnerId, cmp: "localley-spot-beauty" });
    return `https://www.getyourguide.com/s/?${params.toString()}`;
}

type GygCitySearchKind = "night" | "outdoor" | "shopping" | "boat" | "transport";

/** City-wide search per spot kind: a nightlife spot or a trail has no ticket, so the city tour search fits it. */
const CITY_SEARCH: Record<GygCitySearchKind, { matches: (category: string, name: string) => boolean; query: (city: string) => string; cmp: string; freeStopOk?: boolean }> = {
    night: { matches: (text) => NIGHT_CATEGORY_WORDS.some((word) => text.includes(word)), query: (city) => `${city} nightlife tour`, cmp: "localley-spot-night" },
    // Push UA1: a beach is a free stop, but the city day trip that goes there is a paid, bookable product.
    outdoor: { matches: (text) => OUTDOOR_CATEGORY_WORDS.some((word) => text.includes(word)), query: (city) => `${city} day trip`, cmp: "localley-spot-outdoor", freeStopOk: true },
    // A shop is a free stop by design; the city shopping tour is still a paid, bookable product.
    shopping: { matches: (text) => SHOPPING_CATEGORY.test(text) && !NOT_SHOPPING_CATEGORY.test(text), query: (city) => `${city} shopping tour`, cmp: "localley-spot-shopping", freeStopOk: true },
    // Push UA3: a pier is free to stand on; the city boat trip that leaves from it is the bookable product.
    boat: { matches: (text, name) => text.includes("transport") && BOAT_START_NAME.test(name), query: (city) => `${city} boat tour`, cmp: "localley-spot-boat", freeStopOk: true },
    // Push QD3: a station or terminal has no ticket of its own; a city tour is the first paid thing a new arrival books.
    // Checked after "boat", so a pier keeps the boat search.
    transport: { matches: (text) => text.includes("transport"), query: (city) => `${city} city tour`, cmp: "localley-spot-transport", freeStopOk: true },
};

/** Push GD2/GD3/TG2: one city nightlife, day-trip or shopping-tour search for that kind of spot. Null otherwise. */
export function gygCitySearchUrl(
    kind: GygCitySearchKind,
    spot: { name?: string | null; category?: string | null; city?: string | null },
    partnerId: string | null,
): string | null {
    const city = spot.city?.trim();
    const text = (spot.category ?? "").toLowerCase();
    const rule = CITY_SEARCH[kind];
    if (!partnerId || !city || !rule.matches(text, (spot.name ?? "").toLowerCase())) return null;
    if (!rule.freeStopOk && isFreeStop({ name: spot.name ?? undefined, category: spot.category?.toLowerCase() })) return null;
    const params = new URLSearchParams({ q: rule.query(city), partner_id: partnerId, cmp: rule.cmp });
    return `https://www.getyourguide.com/s/?${params.toString()}`;
}

/** The spot page link: the named search first, else the city food tour, nightlife tour, day trip, shopping, boat or city tour. */
export function gygSpotLink(
    spot: SpaSpot,
    partnerId: string | null,
): { url: string; kind: GygSpotLinkKind } | null {
    // Beauty plan B9 + Push OC1: a Beauty spot gets the spa search, the beauty tour search or nothing (no landmark, food or shopping search for a salon).
    if ((spot.category ?? "").trim().toLowerCase() === "beauty") {
        const spa = gygSpaUrl(spot, partnerId);
        if (spa) return { url: spa, kind: "spa" };
        const beauty = gygBeautyTourUrl(spot, partnerId);
        return beauty ? { url: beauty, kind: "beauty" } : null;
    }
    const named = gygSpotSearchUrl(spot, partnerId);
    if (named) return { url: named, kind: "spot" };
    const food = gygFoodTourUrl(spot, partnerId);
    if (food) return { url: food, kind: "food" };
    for (const kind of ["night", "outdoor", "shopping", "boat", "transport"] as const) {
        const url = gygCitySearchUrl(kind, spot, partnerId);
        if (url) return { url, kind };
    }
    return null;
}

/**
 * Push DR2: one GetYourGuide link per itinerary day, built from the day's top bookable stop
 * (highest localleyScore; the earlier stop wins a tie). Null when no stop on that day is a paid-entry landmark.
 */
export function gygDayLink(
    activities: Array<{ name?: string | null; category?: string | null; type?: string | null; localleyScore?: number | null }>,
    city: string | null | undefined,
    partnerId: string | null,
): { url: string; spotName: string } | null {
    let best: { url: string; spotName: string; score: number } | null = null;
    for (const activity of activities) {
        const url = gygSpotSearchUrl({ name: activity.name, category: activity.category || activity.type, city }, partnerId);
        if (!url) continue;
        const score = Number.isFinite(activity.localleyScore) ? Number(activity.localleyScore) : 0;
        if (!best || score > best.score) {
            best = { url: url.replace("cmp=localley-spot", "cmp=localley-day"), spotName: activity.name!.trim(), score };
        }
    }
    return best && { url: best.url, spotName: best.spotName };
}

/** A planner city name as blog posts carry it ("Seoul", "Chiang Mai"): letters and single spaces, max 40 chars. */
export const CITY_NAME = /^[A-Z][A-Za-z]*(?: [A-Z][A-Za-z]*){0,3}$/;

/** Push GC5: "seoul", "SEOUL", " new  york " -> "Seoul", "New York"; a hand-typed or lowercased link still books. */
export function titleCaseCity(city: string | null | undefined): string {
    const raw = (city ?? "").trim();
    // ASCII only: "ı".toUpperCase() is "I", so a non-ASCII letter could pass CITY_NAME after casing.
    if (/[^\x20-\x7e]/.test(raw.replace(/\s/g, " "))) return "";
    return raw
        .split(/\s+/)
        .map((word) => (word ? word[0].toUpperCase() + word.slice(1).toLowerCase() : word))
        .join(" ");
}

/**
 * Push GC1: one GetYourGuide city search for a blog post's city (tours, food tours, day trips).
 * Blog pages are static HTML built without the Worker secret, so the page links to /go/gyg and this
 * runs there at click time. Null for an unknown city shape or without a partner id.
 */
export function gygCityToursUrl(city: string | null | undefined, partnerId: string | null, source: GygGoSource = "blog"): string | null {
    const name = titleCaseCity(city);
    if (!partnerId || name.length > 40 || !CITY_NAME.test(name)) return null;
    // Push OC2: the Beauty landing's top link searches "<city> beauty tour" where GYG/Viator list such tours (Seoul, Tokyo).
    const q = source === "beauty-top" && BEAUTY_TOUR_CITIES.has(name.toLowerCase()) ? `${name} beauty tour` : name;
    const params = new URLSearchParams({ q, partner_id: partnerId, cmp: `localley-${source}` });
    return `https://www.getyourguide.com/s/?${params.toString()}`;
}

/** Which page sent the click (Push GC3: help country guides; TG1: viral event pages); sets the GetYourGuide campaign. */
/**
 * Push PW1: "blog-top" = the compact link after a post's first section; "blog" = the end box.
 * Push PW2: "trending-top" = the compact link under the first spot card's plan button on a trending page.
 * Push PX3: "city-top" = the compact link under the plan button in a city hub header (/spots/city/<city>).
 * Push PY1: "spot-top" = the compact link under the top plan button on a spot page (mobile).
 * Push OC2: "beauty-top" = the compact "beauty tours" link under the plan button on a Seoul/Tokyo Beauty landing.
 */
/** Every /go/gyg src. The probe (scripts/business-metrics.mjs GYG_GO_SOURCES + PLACEMENTS) must bucket each one (Push PY4). */
/** Push BK1: "book-spot" / "book-city" = the tours row of the "Book near" block on spot and city pages. */
export const GYG_GO_SOURCE_VALUES = ["book-spot", "book-city", "blog", "blog-top", "help", "trending", "trending-top", "city-top", "spot-top", "az-top", "help-top", "beauty-top"] as const;
export type GygGoSource = (typeof GYG_GO_SOURCE_VALUES)[number];
const GYG_GO_NON_DEFAULT: readonly string[] = GYG_GO_SOURCE_VALUES.filter((s) => s !== "blog");

export function gygGoSource(value: string | null | undefined): GygGoSource {
    return value && GYG_GO_NON_DEFAULT.includes(value) ? (value as GygGoSource) : "blog";
}

/** The same-origin link a static page renders; /go/gyg turns it into the partner URL. */
export function gygCityGoHref(city: string, source: GygGoSource = "blog"): string {
    const params = new URLSearchParams({ city });
    if (source !== "blog") params.set("src", source);
    return `/go/gyg?${params.toString()}`;
}
