import type { NextRequest } from "next/server";
import { clickIp, clickUserAgent, hashIP } from "@/lib/affiliate-click";
import { isAutomatedPlacesRequest } from "@/lib/places-guard";
import { createSupabaseAdmin } from "@/lib/supabase";
import type { GygGoSource } from "@/lib/booking/gyg";

type CfContext = { cf?: { verifiedBotCategory?: unknown; asn?: unknown }; ctx?: { waitUntil?: (p: Promise<unknown>) => void } };

/** The OpenNext request context (cf + ctx); undefined outside the Worker (tests, next dev). */
function cloudflareContext(): CfContext | undefined {
    return (globalThis as Record<symbol, CfContext | undefined>)[Symbol.for("__cloudflare-context__")];
}

/** gyg-go-<city>-<src>: the probe reads the placement from the suffix (blog | help | trending). */
export function gygGoTrackingId(city: string, source: GygGoSource): string {
    const slug = city.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "x";
    return `gyg-go-${slug}-${source}`;
}

/**
 * True when the redirect comes from a person: not our own checks (x-localley-check), not a verified bot
 * (Cloudflare verifiedBotCategory), not an automated or datacenter client (same guard as the Places quota).
 */
export function isRealGygGo(headers: Headers, cf: CfContext["cf"], asn?: number): boolean {
    if (headers.has("x-localley-check")) return false;
    if (cf?.verifiedBotCategory) return false;
    return !isAutomatedPlacesRequest(headers, asn);
}

type Insert = (row: Record<string, unknown>) => Promise<unknown>;

const d1Insert: Insert = async (row) => {
    const { error } = await createSupabaseAdmin().from("affiliate_clicks").insert(row);
    if (error) throw new Error(String((error as { message?: string }).message ?? error));
};

/**
 * Push YA1: store one affiliate_clicks row per real /go/gyg redirect, so the probe sees 30 days per source and city
 * (the Worker log keeps 7 days). The write runs after the response (waitUntil) and never throws.
 */
export function recordGygGo(
    request: NextRequest, city: string, source: GygGoSource, affiliateUrl: string,
    deps: { insert?: Insert; context?: CfContext | undefined; now?: () => Date } = {},
): boolean {
    const context = "context" in deps ? deps.context : cloudflareContext();
    const asnValue = Number(context?.cf?.asn);
    const asn = Number.isInteger(asnValue) && asnValue > 0 ? asnValue : undefined;
    if (!isRealGygGo(request.headers, context?.cf, asn)) return false;
    const row = {
        clerk_user_id: null,
        partner: "getyourguide",
        tracking_id: gygGoTrackingId(city, source),
        event_type: "click",
        activity_name: `${city} tours`.slice(0, 200),
        affiliate_url: affiliateUrl.slice(0, 2048),
        user_agent: clickUserAgent(request),
        ip_hash: hashIP(clickIp(request)),
        created_at: (deps.now?.() ?? new Date()).toISOString(),
    };
    const write = (deps.insert ?? d1Insert)(row).catch((error) => {
        console.error("gyg go click not stored:", error instanceof Error ? error.message : error);
    });
    context?.ctx?.waitUntil?.(write);
    return true;
}
