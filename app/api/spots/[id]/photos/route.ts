import { NextRequest, NextResponse } from "next/server";
import { reservePlacesCall } from "@/lib/places-quota";
import { isAutomatedPlacesRequest } from "@/lib/places-guard";
import { HUMAN_COOKIE, hasHumanPass } from "@/lib/human-pass";
import { z } from "zod";
import { createSupabaseAdmin } from "@/lib/supabase";
import { dataBackend } from "@/lib/app-data/backend";
import { d1SpotSource } from "@/lib/spots/d1-queries";
import { rateLimit, strictPlatformLimit } from "@/lib/rate-limit";
import { spotCityCandidates } from "@/lib/cities";
import { distanceKm } from "@/lib/geocoding";
import { getGooglePlaceIdsFromSpotPhotos, getGooglePlacesApiKey, getPlacePhotoMatchQuality } from "@/lib/place-images";
import { canOpenPublicSpotPage } from "@/lib/spots/public-quality";
import { getLocalizedText, normalizeSpotPhotos } from "@/lib/spots/transform";
import { getTrustedSpotGooglePlaceId } from "@/lib/spots/detail-normalization";
import { parseSpotCoordinates } from "@/lib/spots/coordinates";
import type { PhotoGalleryResponse } from "@/lib/spots/photo-contract";
import type { RawSpot } from "@/lib/spots/transform";
import { isPreviewSpotPhotosCandidate, previewSpotPhotoSource } from "@/lib/app-data/preview-spot-photos";

export const dynamic = "force-dynamic";
const developmentLimit = rateLimit({ windowMs: 60_000, maxRequests: 40 });
const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
// Billing (Places API New, highest field tier wins): id + photos = Essentials IDs Only (no usage
// cap), location = Essentials; displayName = Pro ($17/1000). Cards ask Essentials only; the Pro
// name fields are fetched only for spots without stored coordinates (name evidence).
const ESSENTIALS_MASK = "id,location,photos";
const NAME_MASK = "id,displayName,formattedAddress";
const detailsSchema = z.object({
    id: z.string(),
    displayName: z.object({ text: z.string().min(1) }).optional(),
    formattedAddress: z.string().min(1).optional(),
    location: z.object({ latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180) }).optional(),
    photos: z.array(z.object({
        name: z.string(),
        authorAttributions: z.array(z.object({ displayName: z.string(), uri: z.string().optional() })).optional(),
    })).optional(),
});

// Identity conflicts are listing data faults, not outages: remember the verdict (our own result
// plus the place ID, no Places content) at the edge so later visitors skip the billed Details call.
// The key carries the place ID and coordinates, so a corrected listing is checked again at once.
const CONFLICT_TTL_SECONDS = 7 * 86_400;
/** Listing within this distance of the stored coordinates: same place without a name check. */
const COORDINATE_MATCH_KM = 1;
/** Listing 1-5 km away: the listing name must match; farther is a coordinate conflict. */
const COORDINATE_NAME_CHECK_KM = 5;
const IDENTITY_CONFLICTS = new Set(["listing_id_conflict", "listing_city_conflict", "listing_coordinate_conflict", "listing_name_conflict"]);
interface VerdictCache {
    match(request: Request): Promise<Response | undefined>;
    put(request: Request, response: Response): Promise<void>;
}
const verdictCache = () => (globalThis as { caches?: { default?: VerdictCache } }).caches?.default;

function unavailable(status = 200, message = "Listing photos are unavailable.") {
    return NextResponse.json({ status: "unavailable", photos: [], message } satisfies PhotoGalleryResponse, { status, headers });
}

// Push AQ2: one outcome line per request, so a 200 "unavailable" (no log before) splits into its cause and we learn how
// often a real visitor gets the empty hero tile. Fixed codes and the public spot id only; never headers or provider data.
type PhotoOutcome = { reason?: string };

export async function GET(req: NextRequest, context: { params: Promise<{ id: string }> }) {
    const started = Date.now();
    const outcome: PhotoOutcome = {};
    const response = await photoGallery(req, context, outcome);
    const { id } = await context.params;
    console.log("[spot-photos] outcome", JSON.stringify({
        status: response.status,
        result: response.status === 200 && outcome.reason === "ok" ? "available" : outcome.reason === "human_check" ? "challenge" : "unavailable",
        reason: outcome.reason ?? "unknown",
        ms: Date.now() - started,
        ...(z.uuid().safeParse(id).success ? { spotId: id } : {}),
    }));
    return response;
}

async function photoGallery(req: NextRequest, context: { params: Promise<{ id: string }> }, outcome: PhotoOutcome) {
    const candidate = isPreviewSpotPhotosCandidate(req);
    const withSource = (response: NextResponse) => {
        if (candidate) response.headers.set("X-Localley-Data-Source", "d1-preview");
        return response;
    };
    const unavailableForRequest = (status = 200, message = "Listing photos are unavailable.", reason?: string) => {
        if (reason) outcome.reason = reason;
        return withSource(unavailable(status, message));
    };
    const { id } = await context.params;
    if (!z.uuid().safeParse(id).success) return unavailableForRequest(400, undefined, "invalid_id");
    // Bots, Lighthouse and prefetches never cost a billed Places call.
    if (isAutomatedPlacesRequest(req.headers)) return unavailableForRequest(200, undefined, "automated");
    // Public source identity and fixed codes only: never log provider bodies,
    // photo references, request headers, account identities or exception text.
    let conflictKey: Request | undefined;
    let pending: Promise<unknown> | undefined;
    const failureForRequest = (status: 502 | 503 | 504, reason: string, upstreamStatus?: number, errorName?: string) => {
        outcome.reason = reason;
        console.error(`[spot-photos] ${JSON.stringify({ spotId: id, reason, status,
            ...(upstreamStatus === undefined ? {} : { upstreamStatus }), ...(errorName ? { errorName } : {}) })}`);
        if (conflictKey && IDENTITY_CONFLICTS.has(reason)) {
            const key = conflictKey;
            pending = verdictCache()?.put(key, new Response(reason, {
                headers: { "Cache-Control": `public, max-age=${CONFLICT_TTL_SECONDS}` },
            })).catch(() => undefined);
        }
        return unavailableForRequest(status);
    };
    let exceptionReason = "request_exception";
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);
    try {
        // Use one IP bucket across spot IDs; the development helper keys by pathname.
        // Push CF3: each stage names its own exception reason, so a throw no longer collapses into request_exception.
        exceptionReason = "rate_limit_exception";
        if (process.env.NODE_ENV === "production") {
            const verdict = await strictPlatformLimit(req, 40, "venue_photos_v2");
            if (verdict === "unavailable") return failureForRequest(503, "rate_limit_unavailable");
            if (verdict === "limited") return unavailableForRequest(429, "Too many requests. Please try again later.", "rate_limited");
        } else {
            const limited = await developmentLimit(new NextRequest(new URL("/api/spots/photos", req.url), { headers: req.headers }));
            if (limited) return unavailableForRequest(limited.status, undefined, "rate_limited");
        }
        exceptionReason = "source_exception";
        let spot: (RawSpot & { city?: unknown }) | null;
        if (candidate) {
            try {
                spot = await previewSpotPhotoSource(id);
            } catch {
                return failureForRequest(503, "source_unavailable");
            }
        } else if (dataBackend() === "d1") {
            try {
                spot = await d1SpotSource(id);
            } catch {
                return failureForRequest(503, "source_unavailable");
            }
        } else {
            const result = await createSupabaseAdmin().from("spots").select("*").eq("id", id)
                .abortSignal(controller.signal).maybeSingle();
            if (result.error) return failureForRequest(503, "source_unavailable");
            spot = result.data as RawSpot | null;
        }
        exceptionReason = "request_exception";
        if (!spot || !canOpenPublicSpotPage({
            name: spot.name, address: spot.address, location: spot.location,
            photos: spot.photos, google_place_id: spot.google_place_id,
        })) return unavailableForRequest(404, undefined, "not_public");
        const photos = normalizeSpotPhotos(spot.photos, spot.category, 1600);
        const placeId = getTrustedSpotGooglePlaceId({ photos, storedGooglePlaceId: spot.google_place_id });
        if (!placeId || !/^[A-Za-z0-9_-]{1,256}$/.test(placeId)) return unavailableForRequest(200, undefined, "no_place_id");
        if (getGooglePlaceIdsFromSpotPhotos(photos).some(photoPlaceId => photoPlaceId !== placeId)) return unavailableForRequest(200, undefined, "mixed_place_ids");
        const stored = parseSpotCoordinates(spot.location);
        conflictKey = new Request(`https://spot-photo-verdict.localley.internal/v2/${id}/${placeId}/${stored ? `${stored.lat},${stored.lng}` : "none"}`);
        try {
            if (await verdictCache()?.match(conflictKey)) return unavailableForRequest(200, undefined, "cached_conflict");
        } catch { /* A cache fault only costs one Details call. */ }
        // Nils 2026-12-20: the billed Details call needs a human pass (Turnstile). Without it the browser runs the check
        // and asks again; scrapers that never pass cost nothing.
        if (!(await hasHumanPass(req.headers, req.cookies.get(HUMAN_COOKIE)?.value))) {
            outcome.reason = "human_check";
            return withSource(NextResponse.json({ status: "challenge", photos: [] } satisfies PhotoGalleryResponse, { status: 200, headers }));
        }
        const apiKey = getGooglePlacesApiKey();
        if (!apiKey) return failureForRequest(503, "provider_key_missing");
        const readDetails = async (mask: string) => {
            if (!(await reservePlacesCall("details"))) return { failure: failureForRequest(503, "provider_daily_cap") };
            exceptionReason = "provider_fetch_exception";
            const response = await fetch(`https://places.googleapis.com/v1/places/${placeId}?languageCode=en`, {
                cache: "no-store", redirect: "manual", signal: controller.signal,
                headers: { "X-Goog-Api-Key": apiKey, "X-Goog-FieldMask": mask },
            });
            exceptionReason = "provider_read_exception";
            if (!response.ok) { await response.body?.cancel(); return { failure: failureForRequest(502, "provider_http", response.status) }; }
            const limit = 256 * 1024;
            if (Number(response.headers.get("content-length")) > limit) {
                await response.body?.cancel();
                return { failure: failureForRequest(502, "provider_payload_oversize") };
            }
            const reader = response.body?.getReader();
            if (!reader) return { failure: failureForRequest(502, "provider_payload_missing") };
            const chunks: Uint8Array[] = [];
            let size = 0;
            try {
                for (;;) {
                    const { done, value } = await reader.read();
                    if (done) break;
                    size += value.length;
                    if (size > limit) { exceptionReason = "provider_payload_oversize"; throw new Error("Response too large"); }
                    chunks.push(value);
                }
            } finally {
                await reader.cancel();
                reader.releaseLock();
            }
            const bytes = new Uint8Array(size);
            let offset = 0;
            for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
            exceptionReason = "provider_payload_invalid";
            const parsed = detailsSchema.safeParse(JSON.parse(new TextDecoder().decode(bytes)));
            exceptionReason = "request_exception";
            if (!parsed.success) return { failure: failureForRequest(502, "provider_payload_invalid") };
            if (parsed.data.id !== placeId) return { failure: failureForRequest(502, "listing_id_conflict") };
            return { place: parsed.data };
        };
        const details = await readDetails(ESSENTIALS_MASK);
        if (details.failure) return details.failure;
        const place = details.place;
        const address = getLocalizedText(spot.address);
        // City identity from the listing's coordinates (Essentials) instead of its address text (Pro). The stored city
        // (spots.city) counts as well as the address text: "Tung Choi Street, Mong Kok, Kowloon" names no city, and
        // "Thành phố Hồ Chí Minh" is not "Ho Chi Minh City" (11 of 13 city conflicts 2026-11-15..22 were such spots).
        const cities = spotCityCandidates(spot.city, address);
        if (!cities.length || !place.location || !cities.some(city =>
            distanceKm(city.center.lat, city.center.lng, place.location!.latitude, place.location!.longitude) <= 100)) return failureForRequest(502, "listing_city_conflict");
        const coordinates = stored;
        // Coordinates corroborate listing identity, not an entrance or photo verification.
        // Do not reject a Korean display name merely because the saved name is English.
        const offsetKm = coordinates && (coordinates.lat !== 0 || coordinates.lng !== 0)
            ? distanceKm(coordinates.lat, coordinates.lng, place.location.latitude, place.location.longitude) : undefined;
        // Push CF2: many stored coordinates are rough (a district or station, 1-5 km off). Up to 5 km the listing name
        // decides (one Pro call); beyond 5 km it stays a coordinate conflict.
        if (offsetKm !== undefined && offsetKm > COORDINATE_NAME_CHECK_KM) return failureForRequest(502, "listing_coordinate_conflict");
        if (offsetKm === undefined || offsetKm > COORDINATE_MATCH_KM) {
            // No stored coordinates or rough ones: only then pay for the Pro name fields.
            const named = await readDetails(NAME_MASK);
            if (named.failure) return named.failure;
            if (!named.place.displayName || !named.place.formattedAddress || !getPlacePhotoMatchQuality(getLocalizedText(spot.name), address, spot.category, {
                displayName: named.place.displayName.text, formattedAddress: named.place.formattedAddress, types: [],
            }).acceptable) return failureForRequest(502, "listing_name_conflict");
        }

        const gallery: PhotoGalleryResponse["photos"] = [];
        const names = new Set<string>();
        for (const photo of place.photos || []) {
            if (!/^places\/[A-Za-z0-9_-]{1,256}\/photos\/[A-Za-z0-9_-]{1,4096}$/.test(photo.name) ||
                !photo.name.startsWith(`places/${placeId}/photos/`) || names.has(photo.name)) continue;
            names.add(photo.name);
            const attributions = (photo.authorAttributions || []).filter(author => author.displayName.trim()).map(author => {
                let uri: string | undefined;
                try {
                    const url = new URL(author.uri?.startsWith("//") ? `https:${author.uri}` : author.uri || "");
                    if (url.protocol === "https:" && !url.username && !url.password) uri = url.toString();
                } catch { /* Keep the author's name when their link is unsafe or absent. */ }
                return { displayName: author.displayName, ...(uri ? { uri } : {}) };
            });
            // i = gallery position: the proxy's fallback when this name has expired, so a stale URL never repeats photo 0.
            const params = new URLSearchParams({ name: photo.name, i: String(gallery.length), w: "1600", v: "venue-photos-3" });
            gallery.push({ id: photo.name, url: `/api/places/photo?${params}`, sourceLabel: "Google listing photo", attributions });
            if (gallery.length === 4) break;
        }
        outcome.reason = gallery.length ? "ok" : "no_provider_photos";
        return gallery.length
            // Only the visitor's browser may reuse the gallery briefly ("private": never the edge), so a repeat view
            // asks for the same photo URLs and gets them from the browser cache instead of new Places calls.
            ? withSource(NextResponse.json({ status: "available", photos: gallery } satisfies PhotoGalleryResponse, { headers: { ...headers, "Cache-Control": "private, max-age=600" } }))
            : unavailableForRequest(200, undefined, "no_provider_photos");
    } catch (error) {
        // The error class only (e.g. TypeError), never its message: messages can carry provider or request data.
        const name = error instanceof Error && /^[A-Za-z]{1,40}$/.test(error.name) ? error.name : "unknown";
        return failureForRequest(controller.signal.aborted ? 504 : 502, controller.signal.aborted ? "request_timeout" : exceptionReason, undefined, name);
    } finally {
        clearTimeout(timeout);
        await pending;
    }
}
