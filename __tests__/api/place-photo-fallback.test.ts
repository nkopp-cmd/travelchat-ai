import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@/lib/places-quota", () => ({ reservePlacesCall: vi.fn(async () => true) })); // the cap has its own test
import { GET } from "@/app/api/places/photo/route";

const mocks = vi.hoisted(() => ({ limit: vi.fn(), productionLimit: vi.fn() }));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: () => mocks.limit, strictPlatformLimit: mocks.productionLimit }));

const name = "places/ChIJabc/photos/stored";
const fresh = "places/ChIJabc/photos/fresh";
const details = () => Response.json({ photos: [{ name: fresh }] });
const cdn = "https://lh3.googleusercontent.com/photo";
const browser = { headers: { "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1" } };
const request = (query = `name=${encodeURIComponent(name)}`) => new NextRequest(`https://localley.io/api/places/photo?${query}`, browser);
const jpeg = new Uint8Array([255, 216, 255, 224, 0, 0, 0, 0, 0, 0, 0, 0]);

describe("place photo proxy without substitution", () => {
    beforeEach(() => {
        vi.stubEnv("GOOGLE_PLACES_API_KEY", "test-key");
        vi.stubEnv("NEXT_PUBLIC_GOOGLE_MAPS_API_KEY", "");
        mocks.limit.mockReset().mockResolvedValue(null);
        mocks.productionLimit.mockReset().mockResolvedValue("ok");
        vi.stubGlobal("fetch", vi.fn());
    });
    afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.useRealTimers(); });

    it("does not fetch stock when the key is missing", async () => {
        vi.stubEnv("GOOGLE_PLACES_API_KEY", "");
        const response = await GET(request(`name=${name}&fallback=https://images.unsplash.com/photo`));
        expect(response.status).toBe(503);
        expect(response.headers.get("cache-control")).toBe("no-store");
        expect(fetch).not.toHaveBeenCalled();
    });

    it.each(["", "name=places/abc/photos/../x", "name=places/abc/photos/a%3Fkey=x", "ref=a%26key=x",
        "name=places/abc/photos/x&ref=abc", "name=places/abc/photos/x&name=places/abc/photos/y", `ref=${"x".repeat(4097)}`])(
        "rejects invalid input: %s", async query => {
            expect((await GET(request(query))).status).toBe(400);
            expect(fetch).not.toHaveBeenCalled();
        },
    );

    it("returns magic-byte JPEG with clamped width and header authentication", async () => {
        vi.mocked(fetch).mockResolvedValueOnce(details()).mockResolvedValueOnce(Response.json({ photoUri: cdn }))
            .mockResolvedValueOnce(new Response(jpeg, { headers: { "Content-Type": "text/html;charset=UTF-8" } }));
        const response = await GET(request(`name=${name}&w=99999&v=venue-photos-2`));
        expect(response.status).toBe(200);
        expect(response.headers.get("content-type")).toBe("image/jpeg");
        // Browser-only reuse; never an edge or shared cache.
        expect(response.headers.get("cache-control")).toBe("private, max-age=86400");
        expect(response.headers.get("x-content-type-options")).toBe("nosniff");
        expect(fetch).toHaveBeenNthCalledWith(1, "https://places.googleapis.com/v1/places/ChIJabc",
            expect.objectContaining({ headers: { "X-Goog-Api-Key": "test-key", "X-Goog-FieldMask": "photos.name" } }));
        expect(fetch).toHaveBeenNthCalledWith(2,
            `https://places.googleapis.com/v1/${fresh}/media?maxWidthPx=1600&skipHttpRedirect=true`,
            expect.objectContaining({ cache: "no-store", redirect: "manual", headers: { "X-Goog-Api-Key": "test-key" } }));
        expect(fetch).toHaveBeenNthCalledWith(3, cdn, expect.objectContaining({ cache: "no-store", redirect: "manual" }));
    });

    it("serves the requested gallery photo, not always the first one (one image 3x on spot pages)", async () => {
        const second = "places/ChIJabc/photos/second";
        vi.mocked(fetch).mockResolvedValueOnce(Response.json({ photos: [{ name: fresh }, { name: second }] }))
            .mockResolvedValueOnce(Response.json({ photoUri: cdn })).mockResolvedValueOnce(new Response(jpeg));
        expect((await GET(request(`name=${second}&i=1`))).status).toBe(200);
        expect(fetch).toHaveBeenNthCalledWith(2, expect.stringContaining(`/v1/${second}/media`), expect.anything());
    });

    it("falls back to the same gallery position when the requested name has expired", async () => {
        const second = "places/ChIJabc/photos/second";
        vi.mocked(fetch).mockResolvedValueOnce(Response.json({ photos: [{ name: fresh }, { name: second }] }))
            .mockResolvedValueOnce(Response.json({ photoUri: cdn })).mockResolvedValueOnce(new Response(jpeg));
        expect((await GET(request(`name=${name}&i=1`))).status).toBe(200);
        expect(fetch).toHaveBeenNthCalledWith(2, expect.stringContaining(`/v1/${second}/media`), expect.anything());
    });

    it("never repeats photo 0 for a missing gallery position", async () => {
        vi.mocked(fetch).mockResolvedValueOnce(details());
        expect((await GET(request(`name=${name}&i=2`))).status).toBe(404);
        expect(fetch).toHaveBeenCalledTimes(1);
    });

    it.each(["i=a", "i=10", "i=1&i=2", "i=-1"])("rejects an invalid gallery position: %s", async query => {
        expect((await GET(request(`name=${name}&${query}`))).status).toBe(400);
        expect(fetch).not.toHaveBeenCalled();
    });

    it.each([400, 403, 404, 429, 500])("never replaces a denied or expired photo (%s)", async status => {
        vi.mocked(fetch).mockResolvedValueOnce(details()).mockResolvedValueOnce(new Response("secret upstream body", { status }));
        const response = await GET(request(`name=${name}&fallback=https://images.pexels.com/stock.jpg`));
        expect(response.status).toBe(status === 404 ? 404 : 502);
        expect(await response.text()).toBe("Place photo unavailable");
        expect(response.headers.get("cache-control")).toBe("no-store");
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it.each([
        ["no photos", Response.json({}), 404],
        ["another place's photo", Response.json({ photos: [{ name: "places/ChIJother/photos/x" }] }), 404],
        ["unknown place", new Response("gone", { status: 404 }), 404],
        ["details error", new Response("secret upstream body", { status: 500 }), 502],
    ] as const)("never bills a photo call when details give no current photo (%s)", async (_case, response, status) => {
        vi.mocked(fetch).mockResolvedValueOnce(response);
        expect((await GET(request())).status).toBe(status);
        expect(fetch).toHaveBeenCalledTimes(1);
    });

    it.each(["https://evil.test/image", "http://lh3.googleusercontent.com/image", "https://lh3.googleusercontent.com.evil.test/image",
        "https://user:password@lh3.googleusercontent.com/image", "https://lh3.googleusercontent.com:8443/image", "http://127.0.0.1/image"])(
        "rejects untrusted media URL %s", async photoUri => {
            vi.mocked(fetch).mockResolvedValueOnce(details()).mockResolvedValueOnce(Response.json({ photoUri }));
            expect((await GET(request())).status).toBe(502);
            expect(fetch).toHaveBeenCalledTimes(2);
        },
    );

    it("checks every redirect before fetching", async () => {
        vi.mocked(fetch).mockResolvedValueOnce(details()).mockResolvedValueOnce(Response.json({ photoUri: cdn }))
            .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: "https://evil.test/image" } }));
        expect((await GET(request())).status).toBe(502);
        expect(fetch).toHaveBeenCalledTimes(3);
    });

    it("allows two verified CDN redirects, then stops", async () => {
        vi.mocked(fetch).mockResolvedValueOnce(details()).mockResolvedValueOnce(Response.json({ photoUri: cdn }))
            .mockImplementation(async () => new Response(null, { status: 302, headers: { location: "https://lh3.ggpht.com/next" } }));
        expect((await GET(request())).status).toBe(502);
        expect(fetch).toHaveBeenCalledTimes(5);
    });

    it("still serves a valid legacy ref without forwarding credentials to the CDN", async () => {
        vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: cdn } }))
            .mockResolvedValueOnce(new Response(jpeg));
        expect((await GET(request("ref=legacy_ref&w=1&fallback=https://evil.test"))).status).toBe(200);
        expect(fetch).toHaveBeenNthCalledWith(1, expect.stringContaining("maxwidth=240&photo_reference=legacy_ref&key=test-key"),
            expect.objectContaining({ cache: "no-store", redirect: "manual" }));
        expect(vi.mocked(fetch).mock.calls[1][1]).not.toHaveProperty("headers");
    });

    it("does not follow a Location header on a denied legacy response", async () => {
        vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 403, headers: { location: cdn } }));
        expect((await GET(request("ref=legacy"))).status).toBe(502);
        expect(fetch).toHaveBeenCalledTimes(1);
    });

    it("counts the legacy lookup redirect toward the two-redirect limit", async () => {
        vi.mocked(fetch).mockImplementation(async () => new Response(null, { status: 302, headers: { location: cdn } }));
        expect((await GET(request("ref=legacy"))).status).toBe(502);
        expect(fetch).toHaveBeenCalledTimes(3);
    });

    it.each(["<svg xmlns='http://www.w3.org/2000/svg'></svg>", "<html>not a photo</html>"])("rejects non-image bytes", async body => {
        vi.mocked(fetch).mockResolvedValueOnce(details()).mockResolvedValueOnce(Response.json({ photoUri: cdn }))
            .mockResolvedValueOnce(new Response(body, { headers: { "content-type": "image/jpeg" } }));
        expect((await GET(request())).status).toBe(502);
    });

    it.each([
        ["image/png", [137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]],
        ["image/webp", Array.from(new TextEncoder().encode("RIFF0000WEBP0000"))],
        ["image/gif", Array.from(new TextEncoder().encode("GIF89a000000"))],
        ["image/avif", [0, 0, 0, 16, 102, 116, 121, 112, 97, 118, 105, 102, 0, 0, 0, 0]],
    ] as const)("allows browser format %s", async (type, bytes) => {
        vi.mocked(fetch).mockResolvedValueOnce(details()).mockResolvedValueOnce(Response.json({ photoUri: cdn }))
            .mockResolvedValueOnce(new Response(new Uint8Array(bytes)));
        expect((await GET(request())).headers.get("content-type")).toBe(type);
    });

    it.each([true, false])("rejects oversized images (declared: %s)", async declared => {
        vi.mocked(fetch).mockResolvedValueOnce(details()).mockResolvedValueOnce(Response.json({ photoUri: cdn }))
            .mockResolvedValueOnce(new Response(declared ? jpeg : new Uint8Array(10 * 1024 * 1024 + 1),
                { headers: declared ? { "content-length": String(10 * 1024 * 1024 + 1) } : {} }));
        expect((await GET(request())).status).toBe(502);
    });

    it.each(["not json", "null", JSON.stringify({ photoUri: "x".repeat(256 * 1024) })])("rejects malformed or oversized metadata", async body => {
        vi.mocked(fetch).mockResolvedValueOnce(details()).mockResolvedValueOnce(new Response(body));
        expect((await GET(request())).status).toBe(502);
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it("aborts a provider timeout", async () => {
        vi.useFakeTimers();
        vi.mocked(fetch).mockImplementation((_url, init) => new Promise((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        }));
        const pending = GET(request());
        await vi.advanceTimersByTimeAsync(12_000);
        expect((await pending).status).toBe(504);
    });

    it("enforces the development limit before fetching", async () => {
        mocks.limit.mockResolvedValue(new Response(null, { status: 429 }));
        expect((await GET(request())).status).toBe(429);
        expect(fetch).not.toHaveBeenCalled();
    });

    it("uses the strict platform limiter in production and never the development helper", async () => {
        vi.stubEnv("NODE_ENV", "production");
        mocks.productionLimit.mockResolvedValue("limited");
        const response = await GET(request());
        expect(response.status).toBe(429);
        expect(mocks.productionLimit).toHaveBeenCalledWith(expect.anything(), 120, "venue_images_v2");
        expect(mocks.limit).not.toHaveBeenCalled();
        expect(fetch).not.toHaveBeenCalled();
    });

    it.each(["unavailable", "error", "limited"])("fails closed in production: %s", async mode => {
        vi.stubEnv("NODE_ENV", "production");
        if (mode === "error") mocks.productionLimit.mockRejectedValue(new Error("unavailable"));
        else mocks.productionLimit.mockResolvedValue(mode);
        const response = await GET(request());
        expect(response.status).toBe(mode === "limited" ? 429 : mode === "error" ? 502 : 503);
        expect(mocks.limit).not.toHaveBeenCalled();
        expect(fetch).not.toHaveBeenCalled();
    });

    it.each(["Googlebot/2.1 (+http://www.google.com/bot.html)", "Mozilla/5.0 (Linux; Android 11) Chrome/136.0.0.0 Mobile Safari/537.36 Chrome-Lighthouse"])(
        "sends crawlers the static placeholder, never a 404 or a billed call: %s", async ua => {
            const response = await GET(new NextRequest(`https://localley.io/api/places/photo?name=${encodeURIComponent(name)}`, { headers: { "user-agent": ua } }));
            // Push NX2: the SVG itself in one response, no redirect hop that delays the lab LCP.
            expect(response.status).toBe(200);
            expect(response.headers.get("location")).toBeNull();
            expect(response.headers.get("content-type")).toBe("image/svg+xml; charset=utf-8");
            expect(await response.text()).toMatch(/^<svg [^>]*viewBox="0 0 800 600"[\s\S]*<\/svg>$/);
            expect(response.headers.get("cache-control")).toBe("no-store");
            expect(fetch).not.toHaveBeenCalled();
        },
    );
});
