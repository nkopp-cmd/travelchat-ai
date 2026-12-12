import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { bookingGaps } from "@/lib/booking/gaps";
import { gygSpotLink } from "@/lib/booking/gyg";

describe("bookingGaps (Push UA2)", () => {
    it("counts only spots without a GetYourGuide link, per lower-case category", () => {
        expect(bookingGaps([
            { name: "National Museum", category: "Museum" },
            { name: "Seoul Station", category: "Transportation" },
            { name: "Gimpo Airport Station", category: "transportation" },
            { name: "Mystery", category: null },
        ])).toEqual({ total: 4, gaps: { none: 1 } });
    });

    it("Push QD3: every visible kind on 2026-12-09 gets a link; transport spots get the city tour", () => {
        const kinds = ["Museum", "Culture", "Entertainment", "Historic", "Restaurant", "Cafe", "Nightlife", "Outdoor",
            "Shopping", "Market", "Transportation", "transportation"];
        expect(bookingGaps(kinds.map((category) => ({ name: "Seoul Station", category })))).toEqual({ total: kinds.length, gaps: {} });
        const link = gygSpotLink({ name: "Gimpo Airport Station", category: "Transportation", city: "Seoul" }, "P1");
        expect(link?.kind).toBe("transport");
        expect(new URL(link!.url).searchParams.get("q")).toBe("Seoul city tour");
        expect(new URL(link!.url).searchParams.get("cmp")).toBe("localley-spot-transport");
        expect(gygSpotLink({ name: "Saphan Taksin Pier", category: "Transportation", city: "Bangkok" }, "P1")?.kind).toBe("boat");
    });

    it("Push OC1: Beauty gaps use the row city and subcategories (D1 JSON text or array)", () => {
        expect(bookingGaps([
            { name: "Olive Young Myeongdong", category: "Beauty", city: "Seoul", subcategories: '["Cosmetics"]' },
            { name: "Dragon Hill Spa", category: "Beauty", city: "Seoul", subcategories: ["Spa & bath"] },
            { name: "Gangnam Skin Clinic", category: "Beauty", city: "Seoul", subcategories: '["Clinics"]' },
            { name: "Seomyeon Nail Salon", category: "Beauty", city: "Busan", subcategories: "not json" },
        ])).toEqual({ total: 4, gaps: { beauty: 2 } });
    });

    it("property: gaps + linked spots = total, and a gap is exactly a spot the page gives no link", () => {
        const word = fc.constantFrom("Museum", "Transportation", "Beach", "Shopping", "Cafe", "Park", "Nightlife", "", "Temple");
        const spot = fc.record({ name: fc.constantFrom("Station", "Tower", "Market", "Pier", "Tram"), category: word });
        fc.assert(fc.property(fc.array(spot, { maxLength: 40 }), (spots) => {
            const { total, gaps } = bookingGaps(spots);
            const missing = spots.filter((s) => !gygSpotLink({ ...s, city: "Seoul" }, "P1"));
            expect(total).toBe(spots.length);
            expect(Object.values(gaps).reduce((a, b) => a + b, 0)).toBe(missing.length);
        }));
    });
});
