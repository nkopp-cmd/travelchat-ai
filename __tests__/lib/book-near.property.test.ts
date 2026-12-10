import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
    BOOK_NEAR_SOURCES, bookGoTrackingId, bookingAffiliateId, bookingStayUrl, bookNearRows, cleanCoords, klookToursUrl,
} from "@/lib/booking/book-near";
// @ts-expect-error plain ESM probe script without types
import { PLACEMENTS } from "../../scripts/business-metrics.mjs";

const bucket = (id: string) => (PLACEMENTS as string[]).find((p) => id.endsWith(`-${p}`));
const ENV_ALL = { BOOKING_AFFILIATE_ID: "1234567", KLOOK_AFFILIATE_ID: "98765", GETYOURGUIDE_PARTNER_ID: "AB12CDE" };

describe("Push BK1: book-near rows and partner URLs", () => {
    it("no partner URL and no row without a real affiliate id (placeholders count as missing)", () => {
        fc.assert(fc.property(fc.constantFrom(undefined, "", " ", "localley", "x", "a b c", "<script>", "test"), (id) => {
            expect(bookingAffiliateId({ BOOKING_AFFILIATE_ID: id })).toBeNull();
            expect(bookingStayUrl({ city: "Seoul" }, null, "book-spot")).toBeNull();
            expect(klookToursUrl({ city: "Seoul" }, null)).toBeNull();
            expect(bookNearRows({ city: "Seoul", countryCode: "KR" }, "book-spot",
                { BOOKING_AFFILIATE_ID: id, KLOOK_AFFILIATE_ID: id, GETYOURGUIDE_PARTNER_ID: id })).toEqual([]);
        }));
    });

    it("cleanCoords returns a point on Earth rounded to 4 decimals, or null", () => {
        fc.assert(fc.property(fc.oneof(fc.double(), fc.string(), fc.constant(null)), fc.oneof(fc.double(), fc.string(), fc.constant(null)), (a, b) => {
            const c = cleanCoords(a, b);
            if (c === null) return;
            expect(Number.isFinite(c.lat) && Number.isFinite(c.lng)).toBe(true);
            expect(Math.abs(c.lat)).toBeLessThanOrEqual(90);
            expect(Math.abs(c.lng)).toBeLessThanOrEqual(180);
            expect(Math.round(c.lat * 1e4) / 1e4).toBe(c.lat);
            expect(c.lat === 0 && c.lng === 0).toBe(false);
        }));
        expect(cleanCoords(0, 0)).toBeNull();
        expect(cleanCoords(91, 10)).toBeNull();
        expect(cleanCoords("37.56651", "126.97801")).toEqual({ lat: 37.5665, lng: 126.978 });
    });

    it("every tracking id falls in its own probe bucket (book-spot never counts as spot)", () => {
        fc.assert(fc.property(fc.constantFrom("booking", "klook") as fc.Arbitrary<"booking" | "klook">, fc.string(), fc.constantFrom(...BOOK_NEAR_SOURCES), (p, city, src) => {
            const id = bookGoTrackingId(p, city, src);
            expect(bucket(id)).toBe(src);
            expect(id.length).toBeLessThanOrEqual(120);
        }));
    });

    it("Klook takes the tours row in the Asian countries it covers; GetYourGuide elsewhere or without a Klook id", () => {
        const kr = bookNearRows({ city: "Seoul", countryCode: "KR", coords: { lat: 37.5, lng: 127 }, spotId: "abc-123" }, "book-spot", ENV_ALL);
        expect(kr.map((r) => `${r.kind}:${r.partner}`)).toEqual(["stay:booking", "tours:klook"]);
        expect(kr[0].href).toBe("/go/book?p=booking&city=Seoul&src=book-spot&spot=abc-123&lat=37.5&lng=127");
        const fr = bookNearRows({ city: "Paris", countryCode: "FR" }, "book-city", ENV_ALL);
        expect(fr[1].partner).toBe("getyourguide");
        expect(fr[1].href).toContain("/go/gyg?");
        const gygOnly = bookNearRows({ city: "Tokyo", countryCode: "JP" }, "book-city", { GETYOURGUIDE_PARTNER_ID: "AB12CDE" });
        expect(gygOnly.map((r) => r.partner)).toEqual(["getyourguide"]);
    });

    it("the rendered HTML never carries an affiliate id (it is added at click time)", () => {
        fc.assert(fc.property(fc.constantFrom(...BOOK_NEAR_SOURCES), fc.constantFrom("KR", "JP", "FR", null), (src, cc) => {
            for (const row of bookNearRows({ city: "Seoul", countryCode: cc, coords: { lat: 37.5, lng: 127 } }, src, ENV_ALL)) {
                expect(row.href.startsWith("/go/")).toBe(true);
                for (const id of Object.values(ENV_ALL)) expect(row.href).not.toContain(id);
            }
        }));
    });

    it("a booking URL keeps the label per placement and the search point", () => {
        const u = new URL(bookingStayUrl({ city: "seoul", coords: { lat: 37.5, lng: 127 } }, "1234567", "book-city")!);
        expect(u.hostname).toBe("www.booking.com");
        expect(u.searchParams.get("aid")).toBe("1234567");
        expect(u.searchParams.get("label")).toBe("localley-book-city");
        expect(u.searchParams.get("ss")).toBe("Seoul");
        expect(u.searchParams.get("latitude")).toBe("37.5");
    });
});
