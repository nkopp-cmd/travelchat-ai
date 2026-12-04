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
        ])).toEqual({ total: 4, gaps: { transportation: 2, none: 1 } });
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
