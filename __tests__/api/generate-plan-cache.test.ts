// Push BL1: the second identical anonymous/free plan request is served from KV (no spot query, no model call),
// still spends the free plan, and paid tiers never read or write the cache.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { generateItineraryTextWithFallback } from "@/app/api/itineraries/generate/provider-fallback";
import { itinerarySpotPoolQuery } from "@/app/api/itineraries/generate/spot-pool";
import { checkAndIncrementUsage, checkUsageLimit } from "@/lib/usage-tracking";

const DRAFT_ID = "3f2b8c4e-9a1d-4c6e-8b7a-1d2e3f4a5b6c";
const state = vi.hoisted(() => ({
  anonCookie: undefined as string | undefined,
  kept: [] as unknown[],
  userId: null as string | null,
  tier: "free" as string,
  kv: new Map<string, string>(),
  kvTtls: [] as Array<number | undefined>,
  kvReads: 0,
}));

vi.mock("@/lib/rate-limit", () => ({ rateLimiters: { strict: vi.fn(async () => null) } }));
vi.mock("@/lib/auth/server", () => ({ auth: vi.fn(async () => ({ userId: state.userId })) }));
vi.mock("@/lib/usage-tracking", () => ({
  getUserTier: vi.fn(async () => state.tier),
  checkUsageLimit: vi.fn(async () => ({ allowed: true, currentUsage: 0, limit: 10, periodResetAt: null })),
  checkAndIncrementUsage: vi.fn(async () => ({ allowed: true, usage: { currentUsage: 1, limit: 10, periodResetAt: null }, tier: state.tier })),
}));
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({
    get: (name: string) => (name === "localley_anon_usage" && state.anonCookie !== undefined ? { name, value: state.anonCookie } : undefined),
    set: vi.fn(),
  })),
}));
vi.mock("@/lib/supabase", () => ({ createSupabaseAdmin: vi.fn(() => ({})) }));
vi.mock("@/app/api/itineraries/generate/spot-pool", () => ({
  itinerarySpotPoolQuery: vi.fn(async () => ({ data: [{ id: "s1" }], error: null })),
}));
vi.mock("@/lib/spots/public-quality", () => ({ shouldShowPublicSpot: () => true }));
vi.mock("@/lib/itineraries/grounded-generation", () => ({
  buildItinerarySpotContext: () => "",
  getPaceStopRange: () => ({ min: 2, max: 6 }),
  groundCoveredDays: (plans: unknown) => plans,
  hasItineraryGroundingCoverage: () => true,
  rankItineraryGroundingSpots: (spots: unknown) => spots,
  pinSelectedSpot: (spots: unknown) => ({ spots }),
  fitItineraryPool: (spots: unknown, effective: unknown) => ({ spots, effective, covered: true }),
  groundItineraryPool: (spots: unknown) => ({ spots, covered: true }),
  ensurePinnedSpot: (plans: unknown) => plans,
  keepPinnedDayNear: (plans: unknown) => plans,
  pinnedPromptLine: () => "",
}));
vi.mock("@/lib/geocoding", () => ({ geocodeItineraryActivities: async (plans: unknown) => plans }));
vi.mock("@/lib/activity-images", () => ({
  addThumbnailsToItinerary: (plans: unknown) => plans,
  addAIThumbnailsToItinerary: async (plans: unknown) => plans,
}));
vi.mock("@/lib/trips/preview-draft-store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/trips/preview-draft-store")>()),
  keepServerDraft: vi.fn(async (itinerary: unknown) => {
    state.kept.push(itinerary);
    return { id: DRAFT_ID };
  }),
  previewDraftKv: () => ({
    get: async (key: string) => { state.kvReads += 1; return state.kv.get(key) ?? null; },
    put: async (key: string, value: string, options?: { expirationTtl?: number }) => {
      state.kv.set(key, value);
      state.kvTtls.push(options?.expirationTtl);
    },
    delete: async (key: string) => { state.kv.delete(key); },
  }),
}));

const day = (n: number) => ({
  day: n,
  theme: `Day ${n}`,
  activities: [
    { time: "10:00", type: "morning", name: `Gwangjang Market ${n}`, address: "Jongno-gu, Seoul", description: "Mung bean pancakes at the counter." },
    { time: "14:00", type: "afternoon", name: `Ikseon-dong Lanes ${n}`, address: "Jongno-gu, Seoul", description: "Hanok cafes and small shops." },
  ],
});
const modelJson = (days: number) => JSON.stringify({
  title: "Seoul like a local",
  subtitle: "Markets and lanes",
  localScore: 8,
  dailyPlans: Array.from({ length: days }, (_, i) => day(i + 1)),
});

vi.mock("@/app/api/itineraries/generate/provider-fallback", () => ({
  generateItineraryTextWithFallback: vi.fn(async () => ({
    rawContent: modelJson(2),
    provider: "glm",
    model: "glm-5.2",
    fallbackUsed: false,
    fallbackReason: undefined,
    primaryProvider: "glm",
    primaryModel: "glm-5.2",
    primaryConfigured: true,
  })),
}));

vi.mock("@/app/api/itineraries/generate/shared", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/api/itineraries/generate/shared")>()),
  getOrCreateUserDbId: vi.fn(async () => null),
  generateWithOpenAI: vi.fn(async () => "{}"),
}));

const post = (body: unknown) => new NextRequest("https://www.localley.io/api/itineraries/generate", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});
const outcomes = (info: { mock: { calls: unknown[][] } }) =>
  info.mock.calls.filter((call) => call[0] === "[generate] outcome").map((call) => call[1] as Record<string, unknown>);

describe("POST /api/itineraries/generate plan cache", () => {
  beforeEach(() => {
    state.anonCookie = undefined;
    state.kept = [];
    state.userId = null;
    state.tier = "free";
    state.kv.clear();
    state.kvTtls = [];
    state.kvReads = 0;
    vi.mocked(generateItineraryTextWithFallback).mockClear();
    vi.mocked(itinerarySpotPoolQuery).mockClear();
    vi.mocked(checkAndIncrementUsage).mockClear();
  });

  it.each([null, "user-free"])("expands one-day stops before preview and cache for %s", async (userId) => {
    state.userId = userId;
    const { POST } = await import("@/app/api/itineraries/generate/route");
    const generate = vi.mocked(generateItineraryTextWithFallback);
    const rawContent = JSON.stringify({
      title: "Seoul like a local", subtitle: "Markets and lanes", localScore: 8, estimatedCost: "$15",
      highlights: [], insights: [], theme: "Day 1",
      stops: [[1, "Gwangjang Market", "10:00", "morning", "1 h", "$10"], [2, "Ikseon-dong Lanes", "14:00", "afternoon", "1 h", "$5"]],
    });
    generate.mockResolvedValueOnce({ ...await generate.getMockImplementation()!({} as never), rawContent });
    const body = { city: "seoul", days: 1 };
    const first = await (await POST(post(body))).json();
    const cached = await (await POST(post(body))).json();
    expect(generate).toHaveBeenCalledTimes(1);
    expect(generate.mock.calls[0][0].systemPrompt).toContain('"stops"');
    expect(first.itinerary).toMatchObject({
      city: "Seoul", days: 1,
      dailyPlans: [{ day: 1, theme: "Day 1", activities: [{ name: "Gwangjang Market" }, { name: "Ikseon-dong Lanes" }] }],
    });
    expect(first.itinerary).not.toHaveProperty("stops");
    expect(cached.itinerary).toEqual(first.itinerary);
    expect(cached.meta.cached).toBe(true);
  });

  it.each([
    ["broken JSON", "{"],
    ["swapped columns", { stops: [[1, "Gwangjang Market", "10:00", "morning", "$10", "1 h"], [2, "Ikseon-dong Lanes", "14:00", "afternoon", "$5", "1 h"]] }],
    ["too few places", { stops: [[1, "Gwangjang Market", "10:00", "morning", "1 h", "$10"]] }],
  ])("asks once in the long format after a short answer with %s", async (_case, answer) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { POST } = await import("@/app/api/itineraries/generate/route");
    const shared = await import("@/app/api/itineraries/generate/shared");
    const generate = vi.mocked(generateItineraryTextWithFallback);
    const rawContent = typeof answer === "string" ? answer : JSON.stringify({
      title: "Seoul", subtitle: "", localScore: 8, estimatedCost: "$15", highlights: [], insights: [], theme: "Day 1", ...answer,
    });
    generate.mockResolvedValueOnce({ ...await generate.getMockImplementation()!({} as never), rawContent, provider: "openai" });
    vi.mocked(shared.generateWithOpenAI).mockClear();
    vi.mocked(shared.generateWithOpenAI).mockResolvedValueOnce(modelJson(1));
    const response = await POST(post({ city: "Seoul", days: 1 }));
    warn.mockRestore();
    expect(response.status).toBe(200);
    expect((await response.json()).itinerary.dailyPlans[0].activities).toHaveLength(2);
    expect(shared.generateWithOpenAI).toHaveBeenCalledTimes(1);
    expect(vi.mocked(shared.generateWithOpenAI).mock.calls[0][0]).toBe(shared.SYSTEM_PROMPT);
  });

  it("stops after one second try", async () => {
    const quiet = [vi.spyOn(console, "warn"), vi.spyOn(console, "error")].map((spy) => spy.mockImplementation(() => {}));
    const { POST } = await import("@/app/api/itineraries/generate/route");
    const shared = await import("@/app/api/itineraries/generate/shared");
    const generate = vi.mocked(generateItineraryTextWithFallback);
    generate.mockResolvedValueOnce({ ...await generate.getMockImplementation()!({} as never), rawContent: "{", provider: "openai" });
    vi.mocked(shared.generateWithOpenAI).mockClear();
    vi.mocked(shared.generateWithOpenAI).mockResolvedValueOnce("{");
    const response = await POST(post({ city: "Seoul", days: 1 }));
    quiet.forEach((spy) => spy.mockRestore());
    expect(response.status).toBe(500);
    expect(shared.generateWithOpenAI).toHaveBeenCalledTimes(1);
    expect(state.kv.size).toBe(0);
  });

  it("serves the second identical anonymous request from the cache with the same response shape", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const { POST } = await import("@/app/api/itineraries/generate/route");
    const first = await POST(post({ city: "Seoul", days: 2, interests: ["food", "markets"] }));
    const second = await POST(post({ city: "seoul", days: 2, interests: ["markets", "food"] }));
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(generateItineraryTextWithFallback).toHaveBeenCalledTimes(1);
    expect(itinerarySpotPoolQuery).toHaveBeenCalledTimes(1);
    expect(outcomes(info).map((o) => [o.cache, o.provider, o.reason])).toEqual([["miss", "glm", "ok"], ["hit", "glm", "ok"]]);
    info.mockRestore();

    const [a, b] = [await first.json(), await second.json()];
    expect(b.itinerary).toEqual(a.itinerary);
    expect(b.isAnonymous).toBe(true);
    expect(b.requiresSaveUpgrade).toBe(true);
    expect(b.preview.id).toBe(DRAFT_ID);
    expect(b.meta).toMatchObject({ provider: "glm", cached: true });
    expect(state.kept).toHaveLength(2);
    expect(second.cookies.get("lly_draft")?.value).toBe(DRAFT_ID);
    expect(second.cookies.get("localley_anon_usage")?.value).toBe("1");
  });

  it("keeps the wizard preset 8 d and a custom request 24 h (Push BM1)", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const { POST } = await import("@/app/api/itineraries/generate/route");
    const preset = { city: "Tokyo", days: 3, interests: [], budget: "moderate", localnessLevel: 3, pace: "moderate", groupType: "solo" };
    const threeDays = { ...(await vi.mocked(generateItineraryTextWithFallback).getMockImplementation()!({} as never)), rawContent: modelJson(3) };
    vi.mocked(generateItineraryTextWithFallback).mockResolvedValueOnce(threeDays).mockResolvedValueOnce(threeDays);
    expect((await POST(post(preset))).status).toBe(200);
    expect((await POST(post({ ...preset, groupType: "couple" }))).status).toBe(200);
    info.mockRestore();
    expect(state.kvTtls.filter((ttl) => ttl === 8 * 86_400 || ttl === 86_400)).toEqual([8 * 86_400, 86_400]);
  });

  it("still spends a signed-in free user's monthly plan on a cache hit", async () => {
    state.userId = "user-free";
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const { POST } = await import("@/app/api/itineraries/generate/route");
    await POST(post({ city: "Seoul", days: 2 }));
    const hit = await POST(post({ city: "Seoul", days: 2 }));
    info.mockRestore();
    expect(hit.status).toBe(200);
    expect(generateItineraryTextWithFallback).toHaveBeenCalledTimes(1);
    expect(checkAndIncrementUsage).toHaveBeenCalledTimes(2);
  });

  it("reads the stored plan beside the trip count, and takes no trip before the count is checked", async () => {
    state.userId = "user-free";
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    let answer!: (value: Awaited<ReturnType<typeof checkUsageLimit>>) => void;
    vi.mocked(checkUsageLimit).mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    const { POST } = await import("@/app/api/itineraries/generate/route");
    const response = POST(post({ city: "Seoul", days: 2 }));
    await vi.waitFor(() => expect(state.kvReads).toBe(1));
    expect(itinerarySpotPoolQuery).not.toHaveBeenCalled();
    expect(checkAndIncrementUsage).not.toHaveBeenCalled();
    answer({ allowed: false, currentUsage: 1, limit: 1, periodResetAt: "2027-02-01" } as Awaited<ReturnType<typeof checkUsageLimit>>);
    expect((await response).status).toBe(429);
    info.mockRestore();
    expect(checkAndIncrementUsage).not.toHaveBeenCalled();
    expect(generateItineraryTextWithFallback).not.toHaveBeenCalled();
  });

  it("never reads or writes the cache for a paid tier", async () => {
    state.userId = "user-pro";
    state.tier = "pro";
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}")));
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const { POST } = await import("@/app/api/itineraries/generate/route");
    await POST(post({ city: "Seoul", days: 2 }));
    await POST(post({ city: "Seoul", days: 2 }));
    expect(outcomes(info).every((o) => !("cache" in o))).toBe(true);
    info.mockRestore();
    vi.unstubAllGlobals();
    expect(generateItineraryTextWithFallback).toHaveBeenCalledTimes(2);
    expect(state.kvReads).toBe(0);
    expect(state.kv.size).toBe(0);
  });

  describe("a reload while the free plan is made (10WH)", () => {
    const body = { city: "Seoul", days: 2, interests: ["food"] };
    const atLimit = () => vi.mocked(checkUsageLimit).mockResolvedValueOnce({ allowed: false, currentUsage: 1, limit: 1, periodResetAt: "2027-01-01T00:00:00Z" } as never);
    beforeEach(() => { state.userId = "user_1"; vi.mocked(checkUsageLimit).mockClear(); });

    it("returns the plan the account already spent its trip on, without a second model call or trip", async () => {
      const { POST } = await import("@/app/api/itineraries/generate/route");
      const first = await (await POST(post(body))).json(); // the visitor never saw this answer
      atLimit();
      const again = await POST(post(body));
      expect(again.status).toBe(200);
      expect((await again.json()).itinerary).toEqual(first.itinerary);
      expect(generateItineraryTextWithFallback).toHaveBeenCalledTimes(1);
      expect(checkAndIncrementUsage).toHaveBeenCalledTimes(1);
    });

    it("waits for the first request when it still runs", async () => {
      const { POST } = await import("@/app/api/itineraries/generate/route");
      const answer = await vi.mocked(generateItineraryTextWithFallback)({} as never, {} as never);
      vi.mocked(generateItineraryTextWithFallback).mockClear();
      let finish!: () => void;
      vi.mocked(generateItineraryTextWithFallback).mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve(answer); }));
      const first = POST(post(body));
      await vi.waitFor(() => expect(generateItineraryTextWithFallback).toHaveBeenCalledTimes(1));
      atLimit();
      const again = POST(post(body));
      setTimeout(finish, 100);
      expect((await again).status).toBe(200);
      expect((await first).status).toBe(200);
      expect(generateItineraryTextWithFallback).toHaveBeenCalledTimes(1);
    });

    it("still refuses another trip, another account and a plan that was never made", async () => {
      const { POST } = await import("@/app/api/itineraries/generate/route");
      atLimit();
      expect((await POST(post(body))).status).toBe(429);
      await POST(post(body));
      atLimit();
      expect((await POST(post({ ...body, days: 3 }))).status).toBe(429);
      state.userId = "user_2";
      atLimit();
      expect((await POST(post(body))).status).toBe(429);
      expect(generateItineraryTextWithFallback).toHaveBeenCalledTimes(1);
    });
  });
});
