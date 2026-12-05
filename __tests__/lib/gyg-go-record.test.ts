import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { gygGoTrackingId, recordGygGo } from "@/lib/booking/gyg-go-record";

const CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36";
const URL_ = "https://www.getyourguide.com/s/?q=Seoul&partner_id=AB12CDE&cmp=localley-blog";
const req = (headers: Record<string, string> = {}) =>
    new NextRequest("https://www.localley.io/go/gyg?city=Seoul", { headers: { "user-agent": CHROME, "cf-connecting-ip": "203.0.113.9", ...headers } });

function run(headers: Record<string, string>, cf: Record<string, unknown> = { asn: 4766 }) {
    const insert = vi.fn<(row: Record<string, unknown>) => Promise<unknown>>(async () => undefined);
    const waitUntil = vi.fn();
    const stored = recordGygGo(req(headers), "Seoul", "blog", URL_, { insert, context: { cf, ctx: { waitUntil } }, now: () => new Date("2026-12-05T10:00:00Z") });
    return { stored, insert, waitUntil };
}

describe("recordGygGo (Push YA1)", () => {
    it("stores one getyourguide click row for a real visitor and hands the write to waitUntil", () => {
        const { stored, insert, waitUntil } = run({});
        expect(stored).toBe(true);
        expect(insert).toHaveBeenCalledTimes(1);
        expect(waitUntil).toHaveBeenCalledTimes(1);
        const row = insert.mock.calls[0][0];
        expect(row).toMatchObject({
            clerk_user_id: null, partner: "getyourguide", tracking_id: "gyg-go-seoul-blog", event_type: "click",
            activity_name: "Seoul tours", affiliate_url: URL_, created_at: "2026-12-05T10:00:00.000Z",
        });
        expect(String(row.ip_hash)).not.toContain("203.0.113.9");
    });

    it("skips our own checks, verified bots, automated clients and datacenter networks", () => {
        expect(run({ "x-localley-check": "1" }).insert).not.toHaveBeenCalled();
        expect(run({}, { asn: 4766, verifiedBotCategory: "Search Engine Crawler" }).insert).not.toHaveBeenCalled();
        expect(run({ "user-agent": "curl/8.5.0" }).insert).not.toHaveBeenCalled();
        expect(run({ "sec-purpose": "prefetch" }).insert).not.toHaveBeenCalled();
        expect(run({}, { asn: 24940 }).insert).not.toHaveBeenCalled();
    });

    it("never throws when the database write fails", async () => {
        const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
        const writes: Promise<unknown>[] = [];
        const stored = recordGygGo(req(), "Tokyo", "trending", URL_, {
            insert: async () => { throw new Error("D1 down"); },
            context: { cf: { asn: 4766 }, ctx: { waitUntil: (p) => writes.push(p) } },
        });
        expect(stored).toBe(true);
        await expect(Promise.all(writes)).resolves.toBeDefined();
        expect(errors).toHaveBeenCalled();
        errors.mockRestore();
    });

    it("builds a tracking id whose suffix is the probe placement", () => {
        expect(gygGoTrackingId("South Korea", "help")).toBe("gyg-go-south-korea-help");
        expect(gygGoTrackingId("Ho Chi Minh City", "trending")).toBe("gyg-go-ho-chi-minh-city-trending");
        expect(gygGoTrackingId("Tokyo", "blog")).toMatch(/^[A-Za-z0-9._:-]{1,120}$/);
    });
});
