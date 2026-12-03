// @vitest-environment node
// Push TH2: /api/affiliates/track on the production host. Invariants for ANY body or query:
// never a 5xx or a throw; a body the parser rejects gives 400 and no write; a valid click writes exactly one row
// with the parsed fields; a signed-out click from another origin gives 401 and no write; the pixel is always a gif.
import fc from "fast-check";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const mocks = vi.hoisted(() => ({ auth: vi.fn(), insert: vi.fn(), limit: vi.fn() }));
vi.mock("@/lib/auth/server", () => ({ auth: mocks.auth }));
vi.mock("@/lib/supabase", () => ({ createSupabaseAdmin: () => ({ from: () => ({ insert: mocks.insert }) }) }));
vi.mock("@/lib/rate-limit", () => ({ rateLimiters: { relaxed: mocks.limit } }));
import { GET, POST } from "@/app/api/affiliates/track/route";
import { parseAffiliateClick } from "@/lib/affiliate-click";

const ORIGIN = "https://www.localley.io";
const post = (body: string, origin: string | null = ORIGIN) => new NextRequest(`${ORIGIN}/api/affiliates/track`, {
    method: "POST", body,
    headers: { "content-type": "application/json", "cf-connecting-ip": "203.0.113.9", ...(origin ? { origin } : {}) },
});
const validClick = fc.record({
    partner: fc.constantFrom("viator", "booking", "getyourguide", "klook"),
    trackingId: fc.stringMatching(/^[A-Za-z0-9._:-]{1,120}$/),
    eventType: fc.constant("click"),
    activityName: fc.option(fc.string({ maxLength: 250 }), { nil: undefined }),
    url: fc.option(fc.webUrl({ validSchemes: ["https"] }).filter((u) => u.length <= 2048), { nil: undefined }),
});
const anyBody = fc.oneof(
    fc.string({ maxLength: 300 }),
    fc.jsonValue().map((v) => JSON.stringify(v)),
    fc.record({ partner: fc.oneof(fc.string(), fc.constantFrom("viator", "klook")), trackingId: fc.anything(),
        eventType: fc.anything(), activityName: fc.anything(), url: fc.anything() }, { requiredKeys: [] })
        .map((v) => JSON.stringify(v)),
    validClick.map((v) => JSON.stringify(v)),
);
const signedIn = fc.option(fc.constantFrom("user_a", "user_b"), { nil: null });

beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    mocks.limit.mockResolvedValue(null);
    mocks.insert.mockResolvedValue({ error: null });
});

describe("POST /api/affiliates/track (production host)", () => {
    it("never 5xx; invalid -> 400 and no write; valid -> one row with the parsed fields", async () => {
        await fc.assert(fc.asyncProperty(anyBody, signedIn, async (body, userId) => {
            mocks.insert.mockClear();
            mocks.auth.mockResolvedValue({ userId });
            const res = await POST(post(body));
            let parsed: unknown = null;
            try { parsed = JSON.parse(body); } catch { /* not json */ }
            const click = parsed && typeof parsed === "object" ? parseAffiliateClick(parsed as Record<string, unknown>) : null;
            expect(res.status).toBeLessThan(500);
            if (!click) {
                expect(res.status).toBe(400);
                expect(mocks.insert).not.toHaveBeenCalled();
                return;
            }
            const allowed = Boolean(userId) || click.eventType === "click";
            expect(res.status).toBe(allowed ? 200 : 401);
            expect(mocks.insert).toHaveBeenCalledTimes(allowed ? 1 : 0);
            if (allowed) {
                const row = mocks.insert.mock.calls[0][0];
                expect(row).toMatchObject({ clerk_user_id: userId, partner: click.partner, tracking_id: click.trackingId,
                    event_type: click.eventType, activity_name: click.activityName, affiliate_url: click.affiliateUrl });
                expect(JSON.stringify(row)).not.toContain("203.0.113.9");
            }
        }), { numRuns: 300 });
    });

    it("a signed-out click from another or no origin is refused without a write", async () => {
        await fc.assert(fc.asyncProperty(validClick, fc.constantFrom(null, "https://evil.example", "http://www.localley.io"),
            async (click, origin) => {
                mocks.insert.mockClear();
                mocks.auth.mockResolvedValue({ userId: null });
                expect((await POST(post(JSON.stringify(click), origin))).status).toBe(401);
                expect(mocks.insert).not.toHaveBeenCalled();
            }), { numRuns: 50 });
    });

    it("a failing store or auth never breaks the booking link", async () => {
        const body = JSON.stringify({ partner: "getyourguide", trackingId: "getyourguide-d2-itinerary-day", eventType: "click" });
        mocks.auth.mockResolvedValue({ userId: null });
        mocks.insert.mockResolvedValue({ error: { message: "db down" } });
        expect((await POST(post(body))).status).toBe(200);
        mocks.insert.mockRejectedValue(new Error("network"));
        expect((await POST(post(body))).status).toBe(200);
        mocks.auth.mockRejectedValue(new Error("auth down"));
        expect((await POST(post(body))).status).toBe(200);
    });

    it("a rate-limited request returns the limiter response and writes nothing", async () => {
        mocks.limit.mockResolvedValue(new Response("slow down", { status: 429 }));
        mocks.auth.mockResolvedValue({ userId: "user_a" });
        expect((await POST(post(JSON.stringify({ partner: "viator", trackingId: "v-1", eventType: "click" })))).status).toBe(429);
        expect(mocks.insert).not.toHaveBeenCalled();
    });
});

describe("GET pixel (production host)", () => {
    it("always returns the gif and writes at most one row, only for a valid query", async () => {
        const param = fc.option(fc.oneof(fc.string({ maxLength: 130 }), fc.constantFrom("viator", "klook", "view", "click", "v-1")), { nil: null });
        await fc.assert(fc.asyncProperty(param, param, param, signedIn, async (partner, tid, event, userId) => {
            mocks.insert.mockClear();
            mocks.auth.mockResolvedValue({ userId });
            const q = new URLSearchParams();
            if (partner !== null) q.set("partner", partner);
            if (tid !== null) q.set("tid", tid);
            if (event !== null) q.set("event", event);
            const res = await GET(new NextRequest(`${ORIGIN}/api/affiliates/track?${q}`));
            expect(res.status).toBe(200);
            expect(res.headers.get("Content-Type")).toBe("image/gif");
            const valid = parseAffiliateClick({ partner, trackingId: tid, eventType: event || "view" });
            expect(mocks.insert).toHaveBeenCalledTimes(valid ? 1 : 0);
        }), { numRuns: 200 });
    });
});
