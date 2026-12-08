import { describe, expect, it, vi } from "vitest";
import fc from "fast-check";
import { NextRequest } from "next/server";
import { gygGoTrackingId, recordGygGo } from "@/lib/booking/gyg-go-record";
import type { GygGoSource } from "@/lib/booking/gyg";
// @ts-expect-error plain ESM probe script without types
import { bookingClicksNote, PLACEMENTS } from "../../scripts/business-metrics.mjs";

const CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36";
const BOTS = ["", "curl/8.5.0", "python-requests/2.32", "Googlebot/2.1 (+http://www.google.com/bot.html)"];
const SOURCES: GygGoSource[] = ["blog", "blog-top", "help", "trending", "trending-top", "city-top", "spot-top", "az-top", "help-top"];
const URL_ = "https://www.getyourguide.com/s/?q=Seoul&partner_id=AB12CDE&cmp=localley-blog";

const visit = fc.record({
    city: fc.string({ maxLength: 50 }),
    source: fc.constantFrom(...SOURCES),
    ownCheck: fc.boolean(),
    verifiedBot: fc.option(fc.constantFrom("Search Engine Crawler", "Monitoring & Analytics"), { nil: undefined }),
    ua: fc.oneof(fc.constant(CHROME), fc.constantFrom(...BOTS)),
    prefetch: fc.boolean(),
    asn: fc.constantFrom(4766, 9318, 24940, 16509, 14061),
});

// Push YA3: the guard that keeps partner click counts clean.
describe("recordGygGo property (Push YA3)", () => {
    it("stores no row for an own check, a verified bot or an automated client, and at most one row per redirect", () => {
        fc.assert(fc.property(visit, (v) => {
            const headers: Record<string, string> = { "user-agent": v.ua, "cf-connecting-ip": "203.0.113.9" };
            if (v.ownCheck) headers["x-localley-check"] = "1";
            if (v.prefetch) headers["sec-purpose"] = "prefetch";
            const insert = vi.fn(async () => undefined);
            const stored = recordGygGo(new NextRequest("https://www.localley.io/go/gyg", { headers }), v.city, v.source, URL_,
                { insert, context: { cf: { asn: v.asn, verifiedBotCategory: v.verifiedBot }, ctx: { waitUntil: () => undefined } } });
            const automated = v.ownCheck || !!v.verifiedBot || v.ua !== CHROME || v.prefetch || [24940, 16509, 14061].includes(v.asn);
            expect(insert.mock.calls.length).toBeLessThanOrEqual(1);
            expect(stored).toBe(insert.mock.calls.length === 1);
            if (automated) expect(insert).not.toHaveBeenCalled();
            else expect(insert).toHaveBeenCalledTimes(1);
        }), { numRuns: 300 });
    });

    it("tracking_id is always valid and ends in the probe placement of its source", () => {
        fc.assert(fc.property(fc.string({ maxLength: 80 }), fc.constantFrom(...SOURCES), (city, source) => {
            const id = gygGoTrackingId(city, source);
            expect(id).toMatch(/^[A-Za-z0-9._:-]{1,120}$/);
            expect((PLACEMENTS as string[]).find((p) => id.endsWith(`-${p}`))).toBe(source);
            expect(bookingClicksNote([{ partner: "getyourguide", tracking_id: id, event_type: "click", created_at: new Date().toISOString() }]))
                .toBe(`1 (getyourguide ${source} 1)`);
        }), { numRuns: 300 });
    });
});
