import { NextResponse, type NextRequest } from "next/server";
import { gygCityToursUrl, gygPartnerId } from "@/lib/booking/gyg";

export const dynamic = "force-dynamic";

const HEADERS = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" };

/** Push GC1: static blog posts link here; the partner id from the Worker env is added at click time. */
export function GET(request: NextRequest) {
    const url = gygCityToursUrl(request.nextUrl.searchParams.get("city"), gygPartnerId());
    if (!url) return new NextResponse("Not found", { status: 404, headers: HEADERS });
    const res = NextResponse.redirect(url, 302);
    for (const [k, v] of Object.entries(HEADERS)) res.headers.set(k, v);
    return res;
}
