// Push TH1: a booking click is only money evidence if the server stores it AND the probe counts it under its
// placement. Invariants: every trackClickBody() passes parseAffiliateClick(); bookingClicksNote() files it under
// the same placement (never "legacy"); the placement lists in the app and the probe are the same set.
import fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseAffiliateClick } from "@/lib/affiliate-click";
import { BOOKABLE_PLACEMENTS, trackClick, trackClickBody, type TrackClickItem } from "@/lib/booking/track-click";
// @ts-expect-error plain ESM probe script without types
import { bookingClicksNote, PLACEMENTS } from "../../scripts/business-metrics.mjs";

const NOW = Date.parse("2026-12-03T12:00:00Z");
const item: fc.Arbitrary<TrackClickItem> = fc.record({
    partner: fc.constantFrom("viator" as const, "getyourguide" as const),
    productCode: fc.oneof(fc.string({ maxLength: 300 }), fc.uuid(), fc.constantFrom("5010SYDNEY", "d3", "", "a b/c?d")),
    title: fc.string({ maxLength: 400 }),
    url: fc.option(fc.oneof(
        fc.webUrl({ validSchemes: ["https"] }),
        fc.webUrl({ validSchemes: ["http"] }),
        fc.constantFrom("/go/gyg?city=Tokyo", "javascript:alert(1)", "https://x.example/" + "a".repeat(2100)),
    ), { nil: undefined }),
});
const placement = fc.constantFrom(...BOOKABLE_PLACEMENTS);

describe("trackClick -> server -> probe contract", () => {
    afterEach(() => vi.unstubAllGlobals());

    it("the app and the probe know the same placements", () => {
        expect([...PLACEMENTS].sort()).toEqual([...BOOKABLE_PLACEMENTS].sort());
    });

    it("every click body is accepted by the server and counted under its placement", () => {
        fc.assert(
            fc.property(item, placement, (it, place) => {
                const body = trackClickBody(it, place);
                const click = parseAffiliateClick(body);
                expect(click).not.toBeNull();
                expect(click!.partner).toBe(it.partner);
                expect(click!.trackingId.endsWith(`-${place}`)).toBe(true);
                const note = bookingClicksNote(
                    [{ partner: click!.partner, tracking_id: click!.trackingId, event_type: "click", created_at: new Date(NOW).toISOString() }],
                    new Set(), NOW,
                );
                expect(note).toBe(`1 (${it.partner} ${place} 1)`);
            }),
            { numRuns: 500 },
        );
    });

    it("keeps a valid https link and drops any other link instead of losing the click", () => {
        const ok = "https://www.viator.com/tours/Tokyo/x/d334-5010SYDNEY";
        expect(trackClickBody({ partner: "viator", productCode: "5010SYDNEY", title: "Walk", url: ok }, "spot").url).toBe(ok);
        expect(trackClickBody({ partner: "viator", productCode: "5010SYDNEY", title: "Walk", url: "/go/gyg" }, "spot").url).toBeUndefined();
        expect(trackClickBody({ partner: "getyourguide", productCode: "aa54476b-cb8c-4e97-95b8-9fd6a534dc49", title: "Shop", }, "spot").trackingId)
            .toBe("getyourguide-aa54476b-cb8c-4e97-95b8-9fd6a534dc49-spot");
    });

    it("trackClick posts the body once and never throws when fetch fails", () => {
        const fetchMock = vi.fn(() => Promise.reject(new Error("offline")));
        vi.stubGlobal("fetch", fetchMock);
        expect(() => trackClick({ partner: "getyourguide", productCode: "d2", title: "Day 2 tours" }, "itinerary-day")).not.toThrow();
        expect(fetchMock).toHaveBeenCalledTimes(1);
        const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
        expect(url).toBe("/api/affiliates/track");
        expect(JSON.parse(String(init.body)).trackingId).toBe("getyourguide-d2-itinerary-day");
        vi.stubGlobal("fetch", () => { throw new Error("no fetch"); });
        expect(() => trackClick({ partner: "viator", productCode: "x", title: "t" }, "spot")).not.toThrow();
    });
});
