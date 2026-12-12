/** Where a booking link sits. The probe (scripts/business-metrics.mjs PLACEMENTS) counts clicks by this suffix. */
export const BOOKABLE_PLACEMENTS = [
    "book-spot", "book-city", "itinerary", "spot-spa", "spot-beauty", "spot", "inline", "checklist", "itinerary-day", "city-hub", "blog", "blog-top", "help", "trending", "trending-top", "city-top", "spot-top", "az-top", "help-top", "beauty-top",
] as const;
export type BookablePlacement = (typeof BOOKABLE_PLACEMENTS)[number];

export type TrackClickItem = { partner: "viator" | "getyourguide"; productCode: string; title: string; url?: string };

// Same limits as lib/affiliate-click.ts parseAffiliateClick: a body outside them is rejected with 400 and the
// click is lost from the money probe, so the body is made valid here instead of trusting partner data (Push TH1).
const TRACKING_ID_MAX = 120;

/** Pure: the POST body for /api/affiliates/track. Always passes parseAffiliateClick; the id ends in `-<placement>`. */
export function trackClickBody(item: TrackClickItem, placement: BookablePlacement) {
    const suffix = `-${placement}`;
    const room = TRACKING_ID_MAX - item.partner.length - 1 - suffix.length;
    const code = String(item.productCode ?? "").replace(/[^A-Za-z0-9._:-]/g, "_").slice(0, room) || "x";
    const title = String(item.title ?? "").trim().slice(0, 200);
    const url = typeof item.url === "string" && /^https:\/\//.test(item.url) && item.url.length <= 2048 ? item.url : undefined;
    return {
        partner: item.partner,
        trackingId: `${item.partner}-${code}${suffix}`,
        activityName: title,
        productCode: item.productCode,
        url,
        eventType: "click" as const,
    };
}

/** Push NZ3 + OC1: a Beauty spa or beauty tour search link counts in its own probe bucket ("getyourguide spot-spa" / "spot-beauty"), other spot links in "spot". */
export function gygSpotPlacement(kind?: string): BookablePlacement {
    if (kind === "spa") return "spot-spa";
    return kind === "beauty" ? "spot-beauty" : "spot";
}

/** Booking plan B8: one fire-and-forget click row per partner link; tracking never blocks the link. */
export function trackClick(item: TrackClickItem, placement: BookablePlacement) {
    try {
        void fetch("/api/affiliates/track", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            keepalive: true,
            body: JSON.stringify(trackClickBody(item, placement)),
        }).catch(() => undefined);
    } catch {
        // Tracking must never block the booking link.
    }
}
