/** Where a booking link sits. The probe (scripts/business-metrics.mjs PLACEMENTS) counts clicks by this suffix. */
export type BookablePlacement = "itinerary" | "spot" | "inline" | "checklist" | "itinerary-day" | "city-hub" | "blog" | "help";

/** Booking plan B8: one fire-and-forget click row per partner link; tracking never blocks the link. */
export function trackClick(
    item: { partner: "viator" | "getyourguide"; productCode: string; title: string; url?: string },
    placement: BookablePlacement,
) {
    try {
        void fetch("/api/affiliates/track", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            keepalive: true,
            body: JSON.stringify({
                partner: item.partner,
                trackingId: `${item.partner}-${item.productCode}-${placement}`,
                activityName: item.title.slice(0, 200),
                productCode: item.productCode,
                url: item.url,
                eventType: "click",
            }),
        }).catch(() => undefined);
    } catch {
        // Tracking must never block the booking link.
    }
}
