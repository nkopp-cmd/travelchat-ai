import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "@/app/go/book/route";

const req = (qs: string) => new NextRequest(`https://www.localley.io/go/book${qs}`, { headers: { "x-localley-check": "1" } });

describe("/go/book (Push BK1)", () => {
    afterEach(() => vi.unstubAllEnvs());

    it("redirects to Booking.com with the id from the env, the point and the placement label; not cached, not indexed", () => {
        vi.stubEnv("BOOKING_AFFILIATE_ID", "1234567");
        const res = GET(req("?p=booking&city=Seoul&src=book-spot&lat=37.5665&lng=126.978"));
        expect(res.status).toBe(302);
        const to = new URL(res.headers.get("location")!);
        expect(to.hostname).toBe("www.booking.com");
        expect(to.searchParams.get("aid")).toBe("1234567");
        expect(to.searchParams.get("label")).toBe("localley-book-spot");
        expect(to.searchParams.get("latitude")).toBe("37.5665");
        expect(res.headers.get("cache-control")).toBe("private, no-store");
        expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    });

    it("stores partner, city, placement and spot in the click row", async () => {
        vi.stubEnv("BOOKING_AFFILIATE_ID", "1234567");
        const { recordPartnerGo } = await import("@/lib/booking/gyg-go-record");
        const rows: Record<string, unknown>[] = [];
        const r = new NextRequest("https://www.localley.io/go/book?p=booking&city=Seoul&src=book-spot&spot=abc-123",
            { headers: { "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1", "accept-language": "en" } });
        recordPartnerGo(r, { partner: "booking", trackingId: "booking-go-seoul-book-spot", activityName: "Seoul stay spot:abc-123", affiliateUrl: "https://www.booking.com/" },
            { insert: async (row) => { rows.push(row); }, context: undefined });
        await Promise.resolve();
        expect(rows[0]).toMatchObject({ partner: "booking", tracking_id: "booking-go-seoul-book-spot", activity_name: "Seoul stay spot:abc-123" });
    });

    it("redirects to Klook with its id", () => {
        vi.stubEnv("KLOOK_AFFILIATE_ID", "98765");
        const to = new URL(GET(req("?p=klook&city=Tokyo&src=book-city")).headers.get("location")!);
        expect(to.hostname).toBe("www.klook.com");
        expect(to.searchParams.get("aid")).toBe("98765");
    });

    it("answers 404 without an id, for an unknown partner, or a bad city; bad coordinates fall back to the city", () => {
        expect(GET(req("?p=booking&city=Seoul")).status).toBe(404);
        vi.stubEnv("BOOKING_AFFILIATE_ID", "1234567");
        vi.stubEnv("KLOOK_AFFILIATE_ID", "98765");
        expect(GET(req("?p=evil&city=Seoul")).status).toBe(404);
        expect(GET(req("?p=booking&city=https://evil.example")).status).toBe(404);
        const to = new URL(GET(req("?p=booking&city=Seoul&lat=999&lng=abc")).headers.get("location")!);
        expect(to.searchParams.get("latitude")).toBeNull();
    });
});
