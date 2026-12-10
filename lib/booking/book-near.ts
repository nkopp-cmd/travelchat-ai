import { CITY_NAME, gygCityGoHref, gygPartnerId, titleCaseCity } from "@/lib/booking/gyg";

/**
 * Push BK1: the "Book near this spot" block on spot and city pages. One row per kind (stay, tours), each a
 * same-origin /go link; the partner id is added at click time from the Worker env, so the HTML holds no id.
 * A partner without a real id in the env has no row (the slot switches on when the key appears).
 * Hotels: Booking.com (BOOKING_AFFILIATE_ID): affiliate_clicks already allows partner "booking" (no schema change)
 * and its search takes coordinates. Tours: Klook (KLOOK_AFFILIATE_ID) for the Asian cities it covers best,
 * else GetYourGuide (live today).
 */

export const BOOK_NEAR_SOURCES = ["book-spot", "book-city"] as const;
export type BookNearSource = (typeof BOOK_NEAR_SOURCES)[number];
export type BookGoPartner = "booking" | "klook";

const PLACEHOLDER_IDS = new Set(["localley", "placeholder", "changeme", "test"]);

function realId(value: string | undefined): string | null {
    const id = (value ?? "").trim();
    if (!/^[A-Za-z0-9_-]{3,40}$/.test(id) || PLACEHOLDER_IDS.has(id.toLowerCase())) return null;
    return id;
}

export function bookingAffiliateId(env: Record<string, string | undefined> = process.env): string | null {
    return realId(env.BOOKING_AFFILIATE_ID);
}

export function klookAffiliateId(env: Record<string, string | undefined> = process.env): string | null {
    return realId(env.KLOOK_AFFILIATE_ID);
}

/** Countries where Klook lists more city tours and tickets than GetYourGuide (Klook's home market is East/SE Asia). */
const KLOOK_COUNTRIES = new Set(["KR", "JP", "TW", "HK", "MO", "SG", "TH", "VN", "MY", "ID", "PH", "CN"]);

export function klookCovers(countryCode: string | null | undefined): boolean {
    return KLOOK_COUNTRIES.has((countryCode ?? "").toUpperCase());
}

export function bookNearSource(value: string | null | undefined): BookNearSource {
    return value === "book-city" ? "book-city" : "book-spot";
}

/** A coordinate pair on Earth, rounded to 4 decimals (about 11 m); null for anything else (0/0 means "unknown"). */
export function cleanCoords(lat: unknown, lng: unknown): { lat: number; lng: number } | null {
    const a = typeof lat === "string" && lat.trim() !== "" ? Number(lat) : typeof lat === "number" ? lat : NaN;
    const b = typeof lng === "string" && lng.trim() !== "" ? Number(lng) : typeof lng === "number" ? lng : NaN;
    if (!Number.isFinite(a) || !Number.isFinite(b) || Math.abs(a) > 90 || Math.abs(b) > 180) return null;
    const y = Math.round(a * 1e4) / 1e4 || 0;
    const x = Math.round(b * 1e4) / 1e4 || 0;
    return y === 0 && x === 0 ? null : { lat: y, lng: x };
}

/** A spot id (uuid or slug) for the click row; null for anything else. */
export function cleanSpotId(value: string | null | undefined): string | null {
    const id = (value ?? "").trim();
    return /^[A-Za-z0-9_-]{1,80}$/.test(id) ? id : null;
}

/** "seoul" -> "Seoul"; null when it is not a plain planner city name. */
export function cleanCity(city: string | null | undefined): string | null {
    const name = titleCaseCity(city);
    return name.length <= 40 && CITY_NAME.test(name) ? name : null;
}

/** Booking.com hotel search around the point (or the city), with our affiliate id and the placement as label. */
export function bookingStayUrl(
    target: { city: string; coords?: { lat: number; lng: number } | null }, aid: string | null, source: BookNearSource,
): string | null {
    const city = cleanCity(target.city);
    if (!aid || !city) return null;
    const params = new URLSearchParams({ ss: city, aid, label: `localley-${source}`, group_adults: "2", no_rooms: "1" });
    if (target.coords) {
        params.set("latitude", String(target.coords.lat));
        params.set("longitude", String(target.coords.lng));
        params.set("dest_type", "latlong");
        params.set("radius", "2");
    }
    return `https://www.booking.com/searchresults.html?${params.toString()}`;
}

/** Klook city search with our affiliate id (Klook credits any klook.com page that carries aid). */
export function klookToursUrl(target: { city: string }, aid: string | null): string | null {
    const city = cleanCity(target.city);
    if (!aid || !city) return null;
    const params = new URLSearchParams({ query: city, aid });
    return `https://www.klook.com/search/result/?${params.toString()}`;
}

/** The same-origin link a page renders; /go/book turns it into the partner URL. */
export function bookGoHref(
    partner: BookGoPartner, target: { city: string; coords?: { lat: number; lng: number } | null; spotId?: string | null },
    source: BookNearSource,
): string {
    const params = new URLSearchParams({ p: partner, city: target.city, src: source });
    const spot = cleanSpotId(target.spotId);
    if (spot) params.set("spot", spot);
    if (target.coords) {
        params.set("lat", String(target.coords.lat));
        params.set("lng", String(target.coords.lng));
    }
    return `/go/book?${params.toString()}`;
}

/** <partner>-go-<city>-<src>: the probe buckets the placement from the suffix (scripts/business-metrics.mjs). */
export function bookGoTrackingId(partner: BookGoPartner, city: string, source: BookNearSource): string {
    const slug = city.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "x";
    return `${partner}-go-${slug}-${source}`;
}

export type BookNearRow = { kind: "stay" | "tours"; partner: "booking" | "klook" | "getyourguide"; href: string; title: string; detail: string };

/** The rows a page shows: at most one stay row and one tours row, only for partners with a real id. */
export function bookNearRows(
    target: {
        city: string | null | undefined; countryCode?: string | null; coords?: { lat: number; lng: number } | null;
        area?: string | null; spotId?: string | null;
    },
    source: BookNearSource,
    env: Record<string, string | undefined> = process.env,
): BookNearRow[] {
    const city = cleanCity(target.city);
    if (!city) return [];
    const coords = target.coords ? cleanCoords(target.coords.lat, target.coords.lng) : null;
    const area = target.area?.trim() && target.area.trim().toLowerCase() !== city.toLowerCase() ? target.area.trim() : null;
    const place = area ?? city;
    const rows: BookNearRow[] = [];
    if (bookingAffiliateId(env)) {
        rows.push({
            kind: "stay", partner: "booking", href: bookGoHref("booking", { city, coords, spotId: target.spotId }, source),
            title: source === "book-spot" ? `Stay near ${place}` : `Where to stay in ${city}`,
            detail: "Hotels and guesthouses close by, compared on Booking.com",
        });
    }
    if (klookAffiliateId(env) && klookCovers(target.countryCode)) {
        rows.push({
            kind: "tours", partner: "klook", href: bookGoHref("klook", { city, spotId: target.spotId }, source),
            title: `Tours and tickets in ${city}`, detail: "Day trips, passes and tickets on Klook",
        });
    } else if (gygPartnerId(env)) {
        rows.push({
            kind: "tours", partner: "getyourguide", href: gygCityGoHref(city, source),
            title: `Tours and tickets in ${city}`, detail: "Guided walks, food tours and day trips on GetYourGuide",
        });
    }
    return rows;
}
