import { NextResponse, type NextRequest } from "next/server";
import { gygCityToursUrl, gygGoSource, gygPartnerId } from "@/lib/booking/gyg";
import { recordGygGo } from "@/lib/booking/gyg-go-record";

export const dynamic = "force-dynamic";

const HEADERS = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" };

/** Push GC1/GC3: static blog posts and help guides link here; the partner id from the Worker env is added at click time. */
export function GET(request: NextRequest) {
    const query = request.nextUrl.searchParams;
    const source = gygGoSource(query.get("src"));
    const url = gygCityToursUrl(query.get("city"), gygPartnerId(), source);
    if (!url) return new NextResponse("Not found", { status: 404, headers: HEADERS });
    // Push YA1: keep a 30-day D1 record of real partner redirects; runs after the response and never fails it.
    try { recordGygGo(request, new URL(url).searchParams.get("q") ?? "", source, url); } catch { /* the redirect wins */ }
    const res = NextResponse.redirect(url, 302);
    for (const [k, v] of Object.entries(HEADERS)) res.headers.set(k, v);
    return res;
}
