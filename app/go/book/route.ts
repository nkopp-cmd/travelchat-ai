import { NextResponse, type NextRequest } from "next/server";
import {
    bookGoTrackingId, bookingAffiliateId, bookingStayUrl, bookNearSource, cleanCity, cleanSpotId, cleanCoords, klookAffiliateId, klookToursUrl,
} from "@/lib/booking/book-near";
import { recordPartnerGo } from "@/lib/booking/gyg-go-record";

export const dynamic = "force-dynamic";

const HEADERS = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" };

/** Push BK1: the "Book near" block links here; the partner id from the Worker env is added at click time. */
export function GET(request: NextRequest) {
    const query = request.nextUrl.searchParams;
    const partner = query.get("p");
    const source = bookNearSource(query.get("src"));
    const city = cleanCity(query.get("city"));
    const spot = cleanSpotId(query.get("spot"));
    let url: string | null = null;
    if (city && partner === "booking") {
        url = bookingStayUrl({ city, coords: cleanCoords(query.get("lat"), query.get("lng")) }, bookingAffiliateId(), source);
    } else if (city && partner === "klook") {
        url = klookToursUrl({ city }, klookAffiliateId());
    }
    if (!url || !city || (partner !== "booking" && partner !== "klook")) {
        return new NextResponse("Not found", { status: 404, headers: HEADERS });
    }
    try {
        recordPartnerGo(request, {
            partner, trackingId: bookGoTrackingId(partner, city, source),
            activityName: `${city} ${partner === "booking" ? "stay" : "tours"}${spot ? ` spot:${spot}` : ""}`, affiliateUrl: url,
        });
    } catch { /* the redirect wins */ }
    const res = NextResponse.redirect(url, 302);
    for (const [k, v] of Object.entries(HEADERS)) res.headers.set(k, v);
    return res;
}
