import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ admin: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase", () => ({ createSupabaseAdmin: mocks.admin }));

import { refreshApifySpotDiscovery, collectActiveApifySpotDiscovery } from "@/lib/apify-spot-discovery";
import { refreshWeeklySocialTrends } from "@/lib/weekly-social-trends";

/** Supabase-like chain: every call returns the chain; awaiting it gives no rows and no error. */
function chain(calls: string[]) {
  const handler: ProxyHandler<object> = {
    get(_target, prop) {
      if (prop === "then") return (resolve: (v: unknown) => void) => resolve({ data: [], error: null });
      if (prop === "maybeSingle") return () => Promise.resolve({ data: null, error: null });
      return (...args: unknown[]) => { calls.push(`${String(prop)}(${args.map((a) => JSON.stringify(a)).join(",")})`); return proxy; };
    },
  };
  const proxy: object = new Proxy({}, handler);
  return proxy;
}

describe("paid Apify sources are off by default (Nils 2026-12-09)", () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

  it("monthly spot discovery keeps candidate retention but never calls Apify", async () => {
    vi.stubEnv("APIFY_SPOT_DISCOVERY_ENABLED", "true"); vi.stubEnv("APIFY_API_TOKEN", "must-not-be-used");
    const calls: string[] = []; mocks.admin.mockReturnValue(chain(calls));
    const fetch = vi.fn(); vi.stubGlobal("fetch", fetch);
    expect(await refreshApifySpotDiscovery(new Date("2027-01-01T02:23:00Z"))).toMatchObject({ state: "disabled", candidates: 0 });
    expect(fetch).not.toHaveBeenCalled();
    expect(calls.filter((c) => c === "delete()")).toHaveLength(3);
    expect(calls).toContain('from("apify_spot_candidates")');
  });

  it("daily collect mode does nothing without the paid flag", async () => {
    vi.stubEnv("APIFY_SPOT_DISCOVERY_ENABLED", "true"); vi.stubEnv("APIFY_API_TOKEN", "must-not-be-used");
    const fetch = vi.fn(); vi.stubGlobal("fetch", fetch);
    expect(await collectActiveApifySpotDiscovery()).toMatchObject({ state: "disabled" });
    expect(mocks.admin).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
  });

  it("weekly trends only clean up and build rankings from free-source rows; no token needed, no Apify call", async () => {
    vi.stubEnv("WEEKLY_SOCIAL_TRENDS_ENABLED", "true"); vi.stubEnv("APIFY_API_TOKEN", "");
    const calls: string[] = []; mocks.admin.mockReturnValue(chain(calls));
    const fetch = vi.fn(); vi.stubGlobal("fetch", fetch);
    const summary = await refreshWeeklySocialTrends(new Date("2026-12-14T05:00:00Z"));
    expect(summary).toMatchObject({ weekStart: "2026-12-14", started: [], processed: [], builtCities: [] });
    expect(fetch).not.toHaveBeenCalled();
    expect(calls).not.toContain(expect.stringContaining("insert("));
    expect(calls).toContain('from("weekly_social_trend_runs")');
  });

  it("the paid path still needs its token when the flag is set", async () => {
    vi.stubEnv("WEEKLY_SOCIAL_TRENDS_ENABLED", "true"); vi.stubEnv("APIFY_PAID_SOURCES_ENABLED", "true"); vi.stubEnv("APIFY_API_TOKEN", "");
    await expect(refreshWeeklySocialTrends()).rejects.toThrow("APIFY_API_TOKEN is not configured.");
  });
});
