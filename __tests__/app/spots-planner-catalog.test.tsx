import { beforeEach, describe, expect, it, vi } from "vitest";
import SpotsPage from "@/app/spots/page";
import { plannerCities } from "@/lib/cities-catalog";
import { fetchFilterOptions } from "@/lib/spots";

vi.mock("@/lib/cities-catalog", () => ({ plannerCities: vi.fn(async () => []) }));
vi.mock("@/lib/spots", () => ({
    fetchFilterOptions: vi.fn(async () => ({ cities: [], categories: [], scores: [] })),
}));

describe("Spots page planner catalog", () => {
    beforeEach(() => vi.clearAllMocks());

    it.each([undefined, "unknown-city"])("skips the planner catalog when city is %s", async (city) => {
        await SpotsPage({ searchParams: Promise.resolve({ city }) });

        expect(fetchFilterOptions).toHaveBeenCalledOnce();
        expect(plannerCities).not.toHaveBeenCalled();
    });

    it("still checks which cities the planner offers for a city hub", async () => {
        await SpotsPage({ searchParams: Promise.resolve({ city: "seoul" }) });

        expect(fetchFilterOptions).toHaveBeenCalledOnce();
        expect(plannerCities).toHaveBeenCalledOnce();
    });
});
