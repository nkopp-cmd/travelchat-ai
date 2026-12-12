import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { BEAUTY_PLANNER_INTEREST, hubPlanLink } from "@/lib/seo/category-landing";
import { plannerStartFromQuery } from "@/lib/trips/planner-query";

const queryOf = (href: string) => href.split("?")[1] ?? "";

describe("NZ1 hub plan link", () => {
  it("opens the plain planner without a planner city", () => {
    expect(hubPlanLink(null, "Beauty")).toEqual({ href: "/itineraries/new", label: "Plan a free trip" });
    expect(hubPlanLink(undefined)).toEqual({ href: "/itineraries/new", label: "Plan a free trip" });
  });

  it("keeps the city plan for a hub without the Beauty filter", () => {
    expect(hubPlanLink("Seoul")).toEqual({ href: "/itineraries/new?city=Seoul", label: "Plan a free Seoul trip" });
    expect(hubPlanLink("Seoul", "Food")).toEqual({ href: "/itineraries/new?city=Seoul", label: "Plan a free Seoul trip" });
  });

  it("opens a Beauty & Spa plan on a Beauty hub", () => {
    const link = hubPlanLink("Bangkok", "Beauty");
    expect(link.label).toBe("Plan a free Bangkok trip with spas & beauty");
    const start = plannerStartFromQuery(queryOf(link.href), null);
    expect(start.initialData.city).toBe("Bangkok");
    expect(start.initialData.interests).toEqual([BEAUTY_PLANNER_INTEREST]);
  });

  it("property: the planner reads back the same city, and the Beauty interest only on a Beauty hub", () => {
    const city = fc.string({ minLength: 1, maxLength: 40 }).filter((s) => s.trim() === s && s.length > 0);
    fc.assert(fc.property(city, fc.constantFrom("Beauty", "Food", null, undefined), (name, category) => {
      const link = hubPlanLink(name, category);
      expect(link.href.startsWith("/itineraries/new?")).toBe(true);
      const start = plannerStartFromQuery(queryOf(link.href), null);
      expect(start.initialData.city).toBe(name);
      expect(start.initialData.interests).toEqual(category === "Beauty" ? [BEAUTY_PLANNER_INTEREST] : undefined);
    }));
  });
});
