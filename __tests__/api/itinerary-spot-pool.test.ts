import { describe, expect, it } from "vitest";
import { ITINERARY_SPOT_POOL_LIMIT, ITINERARY_SPOT_QUERY_LIMIT, itinerarySpotPoolQuery } from "@/app/api/itineraries/generate/spot-pool";

type Call = [string, ...unknown[]];
type Result = { data: unknown[] | null; error: { message: string } | null };

/** One recorded chain per from("spots"); awaiting a chain resolves the next queued result. */
function recorder(results: Result[]) {
  const chains: Call[][] = [];
  const client = {
    from: (table: string) => {
      const calls: Call[] = [["from", table]];
      chains.push(calls);
      const result = results[chains.length - 1] ?? { data: [], error: null };
      const query: Record<string, unknown> = new Proxy({}, {
        get: (_target, method: string) => method === "then"
          ? (resolve: (value: Result) => unknown) => resolve(result)
          : (...args: unknown[]) => { calls.push([method, ...args]); return query; },
      });
      return query;
    },
  };
  return { chains, client: client as never };
}

const FULL = { en: "A neighbourhood spot with a description long enough for the plan card to show it in full." };
const row = (id: string, localley_score: number, local_percentage = 50, description: unknown = FULL) =>
  ({ id, localley_score, local_percentage, description });

describe("itinerary spot pool query", () => {
  it("matches the /spots city rule: city column, or no city and the address", async () => {
    const { chains, client } = recorder([]);
    await itinerarySpotPoolQuery(client, "Ho Chi Minh City");

    expect(chains).toHaveLength(2);
    expect(chains[0]).toContainEqual(["eq", "city", "Ho Chi Minh City"]);
    expect(chains[0].some((call) => call[0] === "ilike")).toBe(false);
    expect(chains[1]).toContainEqual(["is", "city", null]);
    expect(chains[1]).toContainEqual(["ilike", "address->>en", "%Ho Chi Minh City%"]);
  });

  it("keeps every public spot of the city, verified first, BEFORE the row limit, in both queries", async () => {
    const { chains, client } = recorder([]);
    await itinerarySpotPoolQuery(client, "Seoul");

    expect(chains).toHaveLength(2);
    for (const calls of chains) {
      expect(calls[0]).toEqual(["from", "spots"]);
      expect(calls).toContainEqual(["gte", "localley_score", 3]);
      expect(calls.some((call) => call[0] === "eq" && call[1] === "verified")).toBe(false);
      const limit = calls.findIndex((call) => call[0] === "limit");
      expect(limit).toBe(calls.length - 1);
      expect(calls[limit]).toEqual(["limit", ITINERARY_SPOT_QUERY_LIMIT]);
      expect(calls).toContainEqual(["not", "photos", "is", null]);
      expect(calls.filter((call) => call[0] === "order").map((call) => call[1])).toEqual(["verified", "localley_score", "local_percentage"]);
      expect(calls).toContainEqual(["order", "verified", { ascending: false, nullsFirst: false }]);
    }
  });

  it("merges both results in score order and cuts to the limit", async () => {
    const byColumn = Array.from({ length: ITINERARY_SPOT_POOL_LIMIT }, (_, i) => row(`c${i}`, i % 2 ? 6 : 4));
    const byAddress = [row("a-top", 7), row("a-tie", 6, 90), row("a-low", 3)];
    const { client } = recorder([{ data: byColumn, error: null }, { data: byAddress, error: null }]);
    const { data, error } = await itinerarySpotPoolQuery(client, "Hanoi");

    expect(error).toBeNull();
    expect(data).toHaveLength(ITINERARY_SPOT_POOL_LIMIT);
    const ids = (data as { id: string }[]).map((spot) => spot.id);
    expect(ids.slice(0, 2)).toEqual(["a-top", "a-tie"]);
    expect(ids).not.toContain("a-low");
    const scores = (data as { localley_score: number }[]).map((spot) => spot.localley_score);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
  });

  it("puts verified rows before higher-scored unverified rows when merging", async () => {
    const { client } = recorder([
      { data: [{ ...row("u", 9), verified: false }], error: null },
      { data: [{ ...row("v", 4), verified: true }], error: null },
    ]);
    const { data } = await itinerarySpotPoolQuery(client, "Tokyo");
    expect((data as { id: string }[]).map((spot) => spot.id)).toEqual(["v", "u"]);
  });

  it("adds the chosen spot of the same city by id even outside the top rows", async () => {
    const byColumn = Array.from({ length: ITINERARY_SPOT_POOL_LIMIT }, (_, i) => row(`c${i}`, 5));
    const { chains, client } = recorder([
      { data: byColumn, error: null },
      { data: [], error: null },
      { data: [{ ...row("pin", 3), city: "Hong Kong" }], error: null },
    ]);
    const { data } = await itinerarySpotPoolQuery(client, "Hong Kong", "pin");

    expect(chains[2]).toContainEqual(["eq", "id", "pin"]);
    expect(chains[2]).toContainEqual(["not", "photos", "is", null]);
    expect(data).toHaveLength(ITINERARY_SPOT_POOL_LIMIT + 1);
    expect((data as { id: string }[]).at(-1)?.id).toBe("pin");
  });

  it("does not add a chosen spot of another city, nor twice, and ignores a failed id lookup", async () => {
    const other = recorder([{ data: [], error: null }, { data: [], error: null }, { data: [{ ...row("x", 5), city: "Seoul" }], error: null }]);
    expect((await itinerarySpotPoolQuery(other.client, "Tokyo", "x")).data).toEqual([]);

    const addressOnly = recorder([{ data: [], error: null }, { data: [], error: null }, { data: [{ ...row("a", 5), city: null, address: { en: "1 Nathan Rd, Hong Kong" } }], error: null }]);
    expect((await itinerarySpotPoolQuery(addressOnly.client, "Hong Kong", "a")).data).toHaveLength(1);

    const twice = recorder([{ data: [row("p", 5)], error: null }, { data: [], error: null }, { data: [{ ...row("p", 5), city: "Tokyo" }], error: null }]);
    expect((await itinerarySpotPoolQuery(twice.client, "Tokyo", "p")).data).toHaveLength(1);

    const failed = recorder([{ data: [row("c", 5)], error: null }, { data: [], error: null }, { data: null, error: { message: "boom" } }]);
    expect(await itinerarySpotPoolQuery(failed.client, "Tokyo", "p")).toEqual({ data: [row("c", 5)], error: null });
  });

  it("keeps only spots within the day-route radius of the city center (rows without coordinates stay)", async () => {
    const at = (id: string, lat: number, lng: number) => ({ ...row(id, 5), location: { type: "Point", coordinates: [lng, lat] } });
    const { client } = recorder([
      { data: [at("old-quarter", 21.03, 105.85), at("sapa", 22.34, 103.84), at("ha-long", 20.95, 107.08), row("no-coords", 5)], error: null },
      { data: [], error: null },
    ]);
    const { data } = await itinerarySpotPoolQuery(client, "Hanoi");
    expect((data as { id: string }[]).map((spot) => spot.id).sort()).toEqual(["no-coords", "old-quarter"]);
  });

  it("includes the south coast of Jeju but excludes distant mainland rows", async () => {
    const { client } = recorder([
      { data: [
        { ...row("seogwipo", 5), location: "POINT(126.56 33.25)" },
        { ...row("busan", 5), location: "POINT(129.07 35.18)" },
      ], error: null },
      { data: [], error: null },
    ]);
    expect((await itinerarySpotPoolQuery(client, "Jeju")).data?.map(spot => spot.id)).toEqual(["seogwipo"]);
  });

  it("drops short-description rows BEFORE the pool limit, so full rows fill it (push PT2b)", async () => {
    // Live Singapore 2026-12-07: 67 of the top 80 rows had descriptions under 60 chars, the plan used 13 spots.
    const short = Array.from({ length: ITINERARY_SPOT_POOL_LIMIT }, (_, i) => row(`short${i}`, 6, 50, { en: "Very local." }));
    const full = Array.from({ length: ITINERARY_SPOT_POOL_LIMIT }, (_, i) => row(`full${i}`, 4));
    const { client } = recorder([{ data: [...short, ...full, row("plain", 4, 50, "Too short")], error: null }, { data: [], error: null }]);
    const { data } = await itinerarySpotPoolQuery(client, "Singapore");
    const ids = (data as { id: string }[]).map((spot) => spot.id);
    expect(ids).toHaveLength(ITINERARY_SPOT_POOL_LIMIT);
    expect(ids.every((id) => id.startsWith("full"))).toBe(true);
    expect(ITINERARY_SPOT_QUERY_LIMIT).toBeGreaterThanOrEqual(500);
  });

  it("keeps every row for a city without a known center", async () => {
    const far = { ...row("far", 5), location: { type: "Point", coordinates: [0, 0] } };
    const { client } = recorder([{ data: [far], error: null }, { data: [], error: null }]);
    expect((await itinerarySpotPoolQuery(client, "Atlantis")).data).toHaveLength(1);
  });

  it("returns the first query error and no rows", async () => {
    const { client } = recorder([{ data: [row("c", 5)], error: null }, { data: null, error: { message: "boom" } }]);
    await expect(itinerarySpotPoolQuery(client, "Tokyo")).resolves.toEqual({ data: null, error: { message: "boom" } });
  });
});
