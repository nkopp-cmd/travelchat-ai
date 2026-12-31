// @vitest-environment node
// The plans count trips, chat messages and picture credits. This runs the real routes and the real counter SQL on the
// real D1 schema; the AI, R2, sign-in and spot data are stand-ins. Invariants: a request that ends without a result
// costs nothing (up to 5 a period), a picture that exists costs nothing, and paid calls stay at or below limit + 5.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import fc from "fast-check";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { D1Sqlite } from "@/__tests__/helpers/d1-sqlite";

const m = vi.hoisted(() => ({ db: null as unknown, duringTier: vi.fn(), tier: "pro" as string, picture: vi.fn(), chat: vi.fn(), plan: vi.fn(), objects: new Map<string, unknown>() }));
vi.mock("@/lib/app-data/backend", async (original) => ({
  ...(await original<typeof import("@/lib/app-data/backend")>()), appDataDb: () => m.db,
}));
vi.mock("@/lib/supabase", async () => {
  const { withMigratedTables } = await import("@/lib/app-data/hybrid-client");
  return { createSupabaseAdmin: () => withMigratedTables({ rpc: vi.fn(), from: vi.fn() }, { role: "service" }), createSupabaseClient: vi.fn() };
});
vi.mock("next/cache", async (original) => ({ ...(await original<object>()), unstable_cache: () => async () => { m.duringTier(); return m.tier; } }));
vi.mock("@/lib/early-adopters", () => ({ isBetaMode: () => false, isEarlyAdopter: async () => false }));
vi.mock("@/lib/lifetime-premium", () => ({ isLifetimePremiumEmail: () => false }));
vi.mock("@/lib/auth/server", () => ({ auth: async () => ({ userId: "u1" }), currentUser: async () => null }));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: () => async () => null, rateLimiters: { strict: async () => null } }));
vi.mock("@/lib/imagen", () => ({ isImagenAvailable: () => true }));
vi.mock("@/lib/image-library", () => ({ libraryStoryBackground: () => null }));
vi.mock("@/lib/image-provider", () => ({ getImageProvider: () => "gemini", isAnyProviderAvailable: () => true, generateStoryBackground: m.picture, generateDayBackground: m.picture }));
vi.mock("@/lib/weather/chat-conditions", () => ({ chatConditions: async () => "" }));
vi.mock("@/lib/llm/chat-provider", () => ({ generateChatReplyWithFallback: m.chat }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set: vi.fn() }) }));
vi.mock("@/app/api/itineraries/generate/spot-pool", () => ({ itinerarySpotPoolQuery: async () => ({ data: [{ id: "s1" }], error: null }) }));
vi.mock("@/lib/spots/public-quality", () => ({ shouldShowPublicSpot: () => true }));
vi.mock("@/lib/itineraries/grounded-generation", () => ({
  buildItinerarySpotContext: () => "", getPaceStopRange: () => ({ min: 1, max: 6 }), groundCoveredDays: (plans: unknown) => plans,
  fitItineraryPool: (spots: unknown, effective: unknown) => ({ spots, effective, covered: true }),
  groundItineraryPool: (spots: unknown) => ({ spots, covered: true }),
  ensurePinnedSpot: (plans: unknown) => plans, keepPinnedDayNear: (plans: unknown) => plans, pinnedPromptLine: () => "",
}));
vi.mock("@/lib/geocoding", () => ({ geocodeItineraryActivities: async (plans: unknown) => plans }));
vi.mock("@/lib/activity-images", () => ({ addThumbnailsToItinerary: (p: unknown) => p, addAIThumbnailsToItinerary: async (p: unknown) => p }));
vi.mock("@/lib/trips/preview-draft-store", async (original) => ({
  ...(await original<object>()), keepServerDraft: async () => ({ id: "3f2b8c4e-9a1d-4c6e-8b7a-1d2e3f4a5b6c" }), previewDraftKv: () => null,
}));
vi.mock("@/app/api/itineraries/generate/provider-fallback", () => ({ generateItineraryTextWithFallback: m.plan }));

import { POST as picture } from "@/app/api/images/story-background/route";
import { POST as chat } from "@/app/api/chat/route";
import { POST as trip } from "@/app/api/itineraries/generate/route";
import { atomicCheckAndIncrement, giveBackUsage } from "@/lib/usage-tracking";

const context = Symbol.for("__cloudflare-context__");
const png = `data:image/png;base64,${Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(600, 7)]).toString("base64")}`;
let db: D1Sqlite;
const count = (type: string) => (db.sqlite.prepare("SELECT COALESCE(SUM(count),0) AS n FROM legacy_usage WHERE usageType=?").get(type) as { n: number }).n;
const send = (route: (r: NextRequest) => Promise<Response>, url: string, body: unknown) =>
  route(new NextRequest(`https://www.localley.io${url}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
const slide = (cacheKey?: string) => send(picture, "/api/images/story-background", { type: "cover", city: "Seoul", cacheKey });
const ask = () => send(chat, "/api/chat", { messages: [{ role: "user", content: "Where can I eat?" }] });
const plan = () => send(trip, "/api/itineraries/generate", { city: "Seoul", days: 1 });
const planText = (activities: number) => ({
  rawContent: JSON.stringify({ title: "Seoul", subtitle: "Lanes", localScore: 8, dailyPlans: [{ day: 1, theme: "Lanes",
    activities: Array.from({ length: activities }, (_, i) => ({ time: "10:00", type: "morning", name: `Market ${i}`, address: "Jongno-gu, Seoul", description: "Pancakes." })) }] }),
  provider: "openai", model: "x", fallbackUsed: false, primaryProvider: "openai", primaryModel: "x", primaryConfigured: true,
});

function freshDb() {
  db = new D1Sqlite();
  const dir = path.resolve(__dirname, "../../migrations/app-preview");
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) db.sqlite.exec(readFileSync(path.join(dir, f), "utf8"));
  m.db = db;
}
beforeEach(() => {
  vi.stubEnv("DATA_BACKEND", "d1");
  for (const level of ["log", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  freshDb();
  m.tier = "pro";
  m.objects.clear();
  m.picture.mockReset().mockResolvedValue(png);
  m.chat.mockReset().mockResolvedValue({ content: "Try the market." });
  m.plan.mockReset().mockResolvedValue(planText(2));
  (globalThis as Record<symbol, unknown>)[context] = { env: { STORY_MEDIA_R2: {
    put: async (key: string, body: unknown) => { m.objects.set(key, body); return {}; },
    get: async (key: string) => m.objects.has(key) ? { text: async () => String(m.objects.get(key)) } : null,
  } } };
});
afterEach(() => { delete (globalThis as Record<symbol, unknown>)[context]; vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("story pictures (3 credits each)", () => {
  it("the same slide again costs no credits and no picture call", async () => {
    const first = await (await slide("i1-cover")).json();
    expect(first).toMatchObject({ success: true, source: "ai" });
    expect(count("ai_images_generated")).toBe(3);
    for (let i = 0; i < 4; i++) expect(await (await slide("i1-cover")).json()).toMatchObject({ image: first.image, source: "cache" });
    expect(count("ai_images_generated")).toBe(3);
    expect(m.picture).toHaveBeenCalledTimes(1);
  });

  it.each([["an error", () => m.picture.mockRejectedValue(new Error("down"))], ["an empty answer", () => m.picture.mockResolvedValue("")],
    ["a picture that cannot be stored", () => { delete (globalThis as Record<symbol, unknown>)[context]; }]])("%s costs nothing", async (_, fail) => {
    fail();
    expect(await (await slide("i1-cover")).json()).toMatchObject({ success: false });
    expect(count("ai_images_generated")).toBe(0);
    expect(count("ai_images_generated_failed")).toBe(1);
  });

  it.each([1, 7])("failing pictures stop at 16 + 5 calls (%i at a time)", async (parallel) => {
    m.picture.mockRejectedValue(new Error("down"));
    for (let i = 0; i < 35; i += parallel) await Promise.all(Array.from({ length: parallel }, (_, n) => slide(`i1-day-${n}`)));
    expect(m.picture).toHaveBeenCalledTimes(16 + 5);
    expect(count("ai_images_generated")).toBe(48);
  });
});

describe("chat messages", () => {
  it.each([
    ["tier lookup", "2027-01-01"],
    ["reply", "2026-12-31"],
  ])("refunds the actual reservation day when the %s crosses midnight UTC", async (step, day) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-12-31T23:59:59.950Z"));
      m.tier = "free";
      const crossMidnight = () => vi.setSystemTime(new Date("2027-01-01T00:00:00.050Z"));
      if (step === "tier lookup") m.duringTier.mockImplementationOnce(crossMidnight);
      m.chat.mockImplementationOnce(async () => {
        if (step === "reply") crossMidnight();
        throw new Error("down");
      });
      expect((await ask()).status).toBeGreaterThanOrEqual(500);
      expect(m.chat).toHaveBeenCalledTimes(1);
      expect(db.sqlite.prepare("SELECT periodStart, usageType, count FROM legacy_usage ORDER BY usageType").all()).toEqual([
        { periodStart: day, usageType: "chat_messages", count: 0 },
        { periodStart: day, usageType: "chat_messages_failed", count: 1 },
      ]);
    } finally { vi.useRealTimers(); }
  });

  it("a failed answer costs nothing, a good one costs one", async () => {
    m.chat.mockRejectedValueOnce(new Error("down"));
    expect((await ask()).status).toBeGreaterThanOrEqual(500);
    expect(count("chat_messages")).toBe(0);
    expect((await ask()).status).toBe(200);
    expect(count("chat_messages")).toBe(1);
  });

  it("failing answers of a free account stop at 10 + 5 calls", async () => {
    m.tier = "free";
    m.chat.mockRejectedValue(new Error("down"));
    for (let i = 0; i < 20; i++) await ask();
    expect(m.chat).toHaveBeenCalledTimes(15);
  });
});

describe("the one trip a month of a free account", () => {
  beforeEach(() => { m.tier = "free"; });

  it("stays available after a provider error or an incomplete plan", async () => {
    m.plan.mockRejectedValueOnce(new Error("down"));
    expect((await plan()).status).toBe(500);
    m.plan.mockResolvedValueOnce(planText(0));
    expect((await plan()).status).toBeGreaterThanOrEqual(422);
    expect(count("itineraries_created")).toBe(0);
    expect((await plan()).status).toBe(200);
    expect(count("itineraries_created")).toBe(1);
    expect((await plan()).status).toBeGreaterThanOrEqual(400);
    expect(m.plan).toHaveBeenCalledTimes(3);
  });

  it("failing plans stop at 1 + 5 calls, also in parallel", async () => {
    m.plan.mockRejectedValue(new Error("down"));
    for (let i = 0; i < 6; i++) await Promise.all([plan(), plan(), plan()]);
    expect(m.plan.mock.calls.length).toBeLessThanOrEqual(6);
    expect(count("itineraries_created")).toBe(1);
  });
});

describe("give-back counter", () => {
  it("property: calls stay at or below limit + 5 and the count stays between 0 and the limit", async () => {
    await fc.assert(fc.asyncProperty(fc.integer({ min: 0, max: 8 }), fc.array(fc.array(fc.boolean(), { minLength: 1, maxLength: 4 }), { minLength: 1, maxLength: 8 }), async (limit, bursts) => {
      freshDb();
      let paid = 0, failures = 0;
      for (const burst of bursts) {
        await Promise.all(burst.map(async (fails) => {
          const at = new Date();
          if (!(await atomicCheckAndIncrement("u1", "chat_messages", limit)).allowed) return;
          paid++;
          if (fails) { failures++; await giveBackUsage("u1", "chat_messages", at); }
        }));
        expect(count("chat_messages")).toBe(paid - Math.min(failures, 5));
        expect(count("chat_messages")).toBeLessThanOrEqual(limit);
        expect(paid).toBeLessThanOrEqual(limit + 5);
      }
    }), { numRuns: 25 });
  }, 60_000);

  it("a call that fails after midnight lowers the day it was counted in, and never below zero", async () => {
    await atomicCheckAndIncrement("u1", "chat_messages", 10);
    const yesterday = new Date(Date.now() - 86_400_000);
    await giveBackUsage("u1", "chat_messages", yesterday);
    expect(count("chat_messages")).toBe(1);
    await giveBackUsage("u1", "chat_messages", new Date(), 3);
    expect(count("chat_messages")).toBe(0);
  });
});
