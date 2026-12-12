import { NextRequest, NextResponse } from "next/server";
import { reservePlacesCall } from "@/lib/places-quota";
import { isAutomatedPlacesRequest } from "@/lib/places-guard";
import { getGooglePlacesApiKey, normalizePhotoWidth } from "@/lib/place-images";
import { rateLimit, strictPlatformLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";
const developmentLimit = rateLimit({ windowMs: 60_000, maxRequests: 120 });
const noStore = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

function unavailable(status = 502) {
    return new NextResponse("Place photo unavailable", {
        status, headers: { ...noStore, "Content-Type": "text/plain; charset=utf-8" },
    });
}

/**
 * public/placeholder-spot.svg, sent as the body (Push NX2): the old 302 to that file made a second request after the
 * redirect, and on a page whose LCP image is a card photo (/trending/<event>) the lab LCP waited on that extra hop
 * (PSI mobile LCP 1.2-1.5 s). Real visitors get the photo in one request, so one request here matches what they see.
 */
const AUTOMATED_PLACEHOLDER_SVG = '<svg width="800" height="600" viewBox="0 0 800 600" fill="none" xmlns="http://www.w3.org/2000/svg">'
    + '<defs><linearGradient id="bgGrad" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" style="stop-color:#f5f3ff"/>'
    + '<stop offset="100%" style="stop-color:#ede9fe"/></linearGradient></defs><rect width="800" height="600" fill="url(#bgGrad)"/>'
    + '<g transform="translate(400, 250)"><path d="M0,-80 C-45,-80 -70,-45 -70,0 C-70,35 0,100 0,100 C0,100 70,35 70,0 C70,-45 45,-80 0,-80 Z" '
    + 'fill="#8b5cf6" opacity="0.3" stroke="#7c3aed" stroke-width="3"/><circle cx="0" cy="-10" r="25" fill="#ffffff" opacity="0.9"/>'
    + '<circle cx="0" cy="-10" r="12" fill="#8b5cf6" opacity="0.6"/></g></svg>';

/** Static, no billed call; no-store so a shared edge cache never gives a real visitor this placeholder. */
function automatedPlaceholder() {
    return new NextResponse(AUTOMATED_PLACEHOLDER_SVG, { status: 200, headers: { ...noStore, "Content-Type": "image/svg+xml; charset=utf-8" } });
}

function trustedImageUrl(value: string): URL {
    const url = new URL(value);
    const host = url.hostname;
    if (url.protocol !== "https:" || url.username || url.password || url.port ||
        !(host === "googleusercontent.com" || host.endsWith(".googleusercontent.com") ||
          host === "ggpht.com" || host.endsWith(".ggpht.com"))) {
        throw new Error("Untrusted image host");
    }
    return url;
}

async function readBounded(response: Response, limit: number): Promise<Uint8Array<ArrayBuffer>> {
    if (Number(response.headers.get("content-length")) > limit) {
        await response.body?.cancel();
        throw new Error("Response too large");
    }
    const reader = response.body?.getReader();
    if (!reader) throw new Error("Empty response");
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > limit) throw new Error("Response too large");
            chunks.push(value);
        }
    } finally {
        await reader.cancel();
        reader.releaseLock();
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    return bytes;
}

function imageType(bytes: Uint8Array): string | null {
    const starts = (...signature: number[]) => signature.every((byte, i) => bytes[i] === byte);
    const text = (start: number, end: number) => String.fromCharCode(...bytes.slice(start, end));
    if (bytes.length < 12) return null;
    if (starts(0xff, 0xd8, 0xff)) return "image/jpeg";
    if (starts(137, 80, 78, 71, 13, 10, 26, 10)) return "image/png";
    if (text(0, 4) === "RIFF" && text(8, 12) === "WEBP") return "image/webp";
    if (["GIF87a", "GIF89a"].includes(text(0, 6))) return "image/gif";
    if (text(4, 8) === "ftyp") {
        const boxSize = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0);
        if (boxSize >= 16 && boxSize <= bytes.length) {
            if (["avif", "avis"].includes(text(8, 12))) return "image/avif";
            for (let i = 16; i + 4 <= boxSize; i += 4) {
                if (["avif", "avis"].includes(text(i, i + 4))) return "image/avif";
            }
        }
    }
    return null;
}

const PHOTO_NAME = /^places\/[A-Za-z0-9_-]{1,256}\/photos\/[A-Za-z0-9_-]{1,4096}$/;

/**
 * The current name of the requested photo. Photo names expire, so a name still in the place's current list is served
 * as it is; an expired one falls back to the photo at the same gallery position (`i`, default 0: the card photo).
 * Before this, every request got photos[0], so a 4-photo gallery showed the same image 4 times.
 */
async function currentPhotoName(placeId: string, requested: string, index: number, apiKey: string, signal: AbortSignal): Promise<string | null> {
    const response = await fetch(`https://places.googleapis.com/v1/places/${placeId}`, { cache: "no-store", redirect: "manual",
        signal, headers: { "X-Goog-Api-Key": apiKey, "X-Goog-FieldMask": "photos.name" } });
    if (!response.ok) {
        await response.body?.cancel();
        if (response.status === 404) return null;
        throw new Error("Place details unavailable");
    }
    const data = JSON.parse(new TextDecoder().decode(await readBounded(response, 64 * 1024)));
    const names: string[] = (Array.isArray(data?.photos) ? data.photos : []).map((photo: { name?: unknown }) => photo?.name)
        .filter((fresh: unknown): fresh is string => typeof fresh === "string" && fresh.startsWith(`places/${placeId}/photos/`) && PHOTO_NAME.test(fresh));
    return names.includes(requested) ? requested : names[index] ?? null;
}

export async function GET(req: NextRequest) {
    const params = req.nextUrl.searchParams;
    const name = params.get("name");
    const ref = params.get("ref");
    if ((!!name === !!ref) || params.getAll("name").length > 1 || params.getAll("ref").length > 1 ||
        (name && !PHOTO_NAME.test(name)) ||
        (ref && !/^[A-Za-z0-9_-]{1,4096}$/.test(ref)) ||
        params.getAll("i").length > 1 || (params.has("i") && !/^[0-9]$/.test(params.get("i")!))) return unavailable(400);
    const index = Number(params.get("i") ?? 0);

    // Bots, Lighthouse and prefetches never cost a billed Places call.
    // They get the static placeholder, not a 404: crawlers and Lighthouse saw broken <img> tags on /spots (DW2).
    if (isAutomatedPlacesRequest(req.headers)) return automatedPlaceholder();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12_000);
    try {
        // The shared helper deliberately fails open. Production must not use that fallback.
        if (process.env.NODE_ENV === "production") {
            const verdict = await strictPlatformLimit(req, 120, "venue_images_v2");
            if (verdict === "unavailable") return unavailable(503);
            if (verdict === "limited") return unavailable(429);
        } else {
            const limited = await developmentLimit(req);
            if (limited) return unavailable(limited.status);
        }
        const apiKey = getGooglePlacesApiKey();
        if (!apiKey) return unavailable(503);
        const width = normalizePhotoWidth(params.get("w"));
        // Photo names expire (Google: "retrieve it from Places API endpoints"), so a Details call with photos only
        // (IDs Only SKU, no charge) confirms the requested name or finds the current photo at the same position.
        const photoName = name ? await currentPhotoName(name.split("/")[1], name, index, apiKey, controller.signal) : null;
        if (name && !photoName) return unavailable(404);
        const upstream = name
            ? new URL(`https://places.googleapis.com/v1/${photoName}/media`)
            : new URL("https://maps.googleapis.com/maps/api/place/photo");
        if (name) {
            upstream.searchParams.set("maxWidthPx", String(width));
            upstream.searchParams.set("skipHttpRedirect", "true");
        } else {
            upstream.searchParams.set("maxwidth", String(width));
            upstream.searchParams.set("photo_reference", ref!);
            // The shipped legacy API requires its key in the query string.
            upstream.searchParams.set("key", apiKey);
        }
        if (!(await reservePlacesCall("photo"))) return unavailable(503);
        const response = await fetch(upstream.toString(), { cache: "no-store", redirect: "manual",
            signal: controller.signal, headers: name ? { "X-Goog-Api-Key": apiKey } : {} });
        let imageUrl: URL;
        if (name) {
            if (!response.ok) { await response.body?.cancel(); return unavailable(response.status === 404 ? 404 : 502); }
            const data = JSON.parse(new TextDecoder().decode(await readBounded(response, 256 * 1024)));
            if (typeof data?.photoUri !== "string") return unavailable();
            imageUrl = trustedImageUrl(data.photoUri);
        } else {
            await response.body?.cancel();
            if (![301, 302, 303, 307, 308].includes(response.status)) return unavailable();
            imageUrl = trustedImageUrl(response.headers.get("location") || "");
        }
        for (let redirects = ref ? 1 : 0; redirects <= 2; redirects++) {
            const image = await fetch(imageUrl.toString(), { cache: "no-store", redirect: "manual", signal: controller.signal });
            if ([301, 302, 303, 307, 308].includes(image.status)) {
                await image.body?.cancel();
                const location = image.headers.get("location");
                if (!location || redirects === 2) return unavailable();
                imageUrl = trustedImageUrl(new URL(location, imageUrl).toString());
                continue;
            }
            if (!image.ok) { await image.body?.cancel(); return unavailable(); }
            const bytes = await readBounded(image, 10 * 1024 * 1024);
            const contentType = imageType(bytes);
            if (!contentType) return unavailable();
            // The visitor's own browser may keep the bytes for a day ("private": never the edge or a shared cache),
            // so a repeat view or back-navigation does not bill another Places call.
            return new NextResponse(bytes, { headers: { "Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff", "Content-Type": contentType } });
        }
        return unavailable();
    } catch {
        return unavailable(controller.signal.aborted ? 504 : 502);
    } finally {
        clearTimeout(timeout);
    }
}
