import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { BOOKABLE_PLACEMENTS, trackClickBody } from "@/lib/booking/track-click";
import { GYG_GO_SOURCE_VALUES, gygCityGoHref, gygGoSource } from "@/lib/booking/gyg";
import { gygGoTrackingId } from "@/lib/booking/gyg-go-record";
// @ts-expect-error plain ESM probe script without types
import { bookingClicksNote, gygGoD1Note, GYG_GO_SOURCES, PLACEMENTS } from "../../scripts/business-metrics.mjs";

// Push PY4: a link source the probe cannot bucket is counted as "legacy" (or as a shorter suffix such as "blog" for
// "blog-top"), and the click data we decide on is wrong. The lists here are the real code lists, not copies.
const NOW = Date.parse("2026-12-08T12:00:00Z");
const row = (partner: string, tracking_id: string) => ({ partner, tracking_id, event_type: "click", created_at: new Date(NOW - 3_600_000).toISOString() });
const bucket = (list: string[], id: string) => list.find((p) => id.endsWith(`-${p}`));

describe("Push PY4: every link placement has exactly its own probe bucket", () => {
    it("the probe lists hold exactly the code lists (no missing and no orphan bucket)", () => {
        expect([...PLACEMENTS].sort()).toEqual([...BOOKABLE_PLACEMENTS].sort());
        expect([...GYG_GO_SOURCES].sort()).toEqual([...GYG_GO_SOURCE_VALUES].sort());
        expect(new Set(PLACEMENTS).size).toBe(PLACEMENTS.length);
        expect(new Set(GYG_GO_SOURCES).size).toBe(GYG_GO_SOURCES.length);
        for (const s of GYG_GO_SOURCE_VALUES) expect(BOOKABLE_PLACEMENTS as readonly string[]).toContain(s);
    });

    it("a longer suffix always comes before the shorter suffix it ends with (spot-top before spot)", () => {
        for (const list of [PLACEMENTS as string[], GYG_GO_SOURCES as string[]]) {
            list.forEach((a, i) => list.forEach((b, j) => {
                if (a !== b && a.endsWith(`-${b}`)) expect(i).toBeLessThan(j);
            }));
        }
    });

    it("every track-click id lands in its own placement bucket, whatever the partner product code", () => {
        fc.assert(fc.property(
            fc.constantFrom("viator" as const, "getyourguide" as const), fc.string({ maxLength: 200 }), fc.constantFrom(...BOOKABLE_PLACEMENTS),
            (partner, productCode, placement) => {
                const id = trackClickBody({ partner, productCode, title: "t" }, placement).trackingId;
                expect(bucket(PLACEMENTS, id)).toBe(placement);
                expect(bookingClicksNote([row(partner, id)], new Set(), NOW)).toBe(`1 (${partner} ${placement} 1)`);
            }), { numRuns: 500 });
    });

    it("every /go/gyg src round-trips and lands in its own source and placement bucket, whatever the city", () => {
        fc.assert(fc.property(fc.string({ maxLength: 80 }), fc.constantFrom(...GYG_GO_SOURCE_VALUES), (city, source) => {
            expect(gygGoSource(source)).toBe(source);
            expect(new URL(gygCityGoHref("Seoul", source), "https://www.localley.io").searchParams.get("src") ?? "blog").toBe(source);
            const id = gygGoTrackingId(city, source);
            expect(bucket(GYG_GO_SOURCES, id)).toBe(source);
            expect(bucket(PLACEMENTS, id)).toBe(source);
            expect(gygGoD1Note([row("getyourguide", id)], new Set(), NOW)).toMatch(new RegExp(`^1 \\(${source} 1\\); cities `));
        }), { numRuns: 500 });
    });
});
