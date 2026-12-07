// @vitest-environment node
// Push MT1: engagement points decide each guide's share of the monthly payout pool. A point row is written only when
// a paid (pro/premium) viewer who is not the creator engages with an approved guide's content; every other case
// writes nothing and never throws. The monthly summary adds up exactly the stored points and counts per type.
import fc from "fast-check";
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  tier: vi.fn(),
  guide: { data: null as { status: string } | null },
  rpc: vi.fn(),
  rows: { data: [] as Array<{ content_type: string; engagement_points: number }> | null, error: null as unknown },
  eqs: [] as Array<[string, unknown]>,
}));
vi.mock("@/lib/usage-tracking", () => ({ getUserTier: m.tier }));
vi.mock("@/lib/supabase", () => ({
  createSupabaseAdmin: () => ({
    from: (table: string) => {
      const q = {
        select: () => q,
        eq: (c: string, v: unknown) => { m.eqs.push([c, v]); return q; },
        single: async () => (table === "guide_profiles" ? m.guide : { data: null }),
        then: (res: (v: unknown) => unknown) => Promise.resolve(m.rows).then(res),
      };
      return q;
    },
    rpc: m.rpc,
  }),
}));
import { getGuideEngagement, trackEngagement, type EngagementType } from "@/lib/engagement-tracking";

const types: EngagementType[] = ["itinerary_view", "itinerary_save", "spot_view", "spot_save"];
const user = fc.constantFrom("u1", "u2", "u3");
const tier = fc.constantFrom("free", "pro", "premium", "unknown");
const status = fc.constantFrom(null, "pending", "approved", "rejected", "suspended");
const rpcResult = fc.constantFrom("ok", "dup", "error", "throw");

beforeEach(() => { vi.clearAllMocks(); m.eqs = []; vi.spyOn(console, "error").mockImplementation(() => {}); });

describe("trackEngagement", () => {
  it("writes a point row only for a paid non-creator viewer on an approved guide, and never throws", async () => {
    await fc.assert(fc.asyncProperty(user, user, tier, status, rpcResult, fc.constantFrom(...types), async (viewer, creator, t, s, r, type) => {
      m.rpc.mockReset(); m.tier.mockReset();
      m.tier.mockResolvedValue(t);
      m.guide = { data: s === null ? null : { status: s } };
      if (r === "throw") m.rpc.mockRejectedValue(new Error("down"));
      else m.rpc.mockResolvedValue({ error: r === "ok" ? null : { code: r === "dup" ? "23505" : "500" } });

      const out = await trackEngagement(viewer, type, "content-1", creator);
      const eligible = viewer !== creator && (t === "pro" || t === "premium") && s === "approved";
      expect(m.rpc).toHaveBeenCalledTimes(eligible ? 1 : 0);
      expect(out).toBe(eligible && r === "ok");
      if (eligible) expect(m.rpc).toHaveBeenCalledWith("track_content_engagement", {
        p_viewer_clerk_user_id: viewer, p_viewer_tier: t, p_content_type: type, p_content_id: "content-1", p_creator_clerk_user_id: creator,
      });
      if (viewer === creator) expect(m.tier).not.toHaveBeenCalled();
    }), { numRuns: 300 });
  });

  it("returns false when the tier lookup fails", async () => {
    m.tier.mockRejectedValue(new Error("db"));
    m.guide = { data: { status: "approved" } };
    await expect(trackEngagement("a", "spot_save", "s1", "b")).resolves.toBe(false);
    expect(m.rpc).not.toHaveBeenCalled();
  });
});

describe("getGuideEngagement", () => {
  it("totalPoints is the exact sum of stored points and each known type is counted once per row", async () => {
    const row = fc.record({ content_type: fc.constantFrom(...types, "other"), engagement_points: fc.integer({ min: 0, max: 5 }) });
    await fc.assert(fc.asyncProperty(fc.array(row, { maxLength: 40 }), async (rows) => {
      m.rows = { data: rows, error: null };
      const s = await getGuideEngagement("g1", new Date(Date.UTC(2026, 10, 17)));
      expect(s?.totalPoints).toBe(rows.reduce((a, r) => a + r.engagement_points, 0));
      expect(s?.itineraryViews).toBe(rows.filter((r) => r.content_type === "itinerary_view").length);
      expect(s?.itinerarySaves).toBe(rows.filter((r) => r.content_type === "itinerary_save").length);
      expect(s?.spotViews).toBe(rows.filter((r) => r.content_type === "spot_view").length);
      expect(s?.spotSaves).toBe(rows.filter((r) => r.content_type === "spot_save").length);
    }), { numRuns: 200 });
  });

  it("reads only the guide's own rows for that UTC month in any host time zone, and gives null on a read error", async () => {
    m.rows = { data: [], error: null };
    await getGuideEngagement("g9", new Date(Date.UTC(2026, 10, 17)));
    expect(m.eqs).toContainEqual(["creator_clerk_user_id", "g9"]);
    expect(m.eqs.find(([c]) => c === "engagement_month")?.[1]).toBe("2026-11-01");
    m.eqs = [];
    await getGuideEngagement("g9", new Date(Date.UTC(2026, 11, 31, 23, 30)));
    expect(m.eqs.find(([c]) => c === "engagement_month")?.[1]).toBe("2026-12-01");
    m.rows = { data: null, error: { message: "x" } };
    await expect(getGuideEngagement("g9")).resolves.toBeNull();
  });
});
