import { describe, expect, it } from "vitest";
import { matchedChatCategories } from "@/lib/chat/spot-context";
import { calculateCategoryPreferences } from "@/lib/recommendations";
import {
  hasItineraryGroundingCoverage,
  rankItineraryGroundingSpots,
  type ItineraryGroundingSpot,
} from "@/lib/itineraries/grounded-generation";
import { plannerStartFromQuery } from "@/lib/trips/planner-query";

// localley-beauty-spots.md B8: chat and planner know the Beauty category.

function spot(id: string, name: string, category: string, subcategories: string[] = []): ItineraryGroundingSpot {
  return {
    id,
    name: { en: name },
    description: { en: `${name} is a real local place with a specific experience worth planning around.` },
    address: { en: `${id} Example-ro, Seoul` },
    category,
    subcategories,
    localley_score: 5,
    local_percentage: 85,
    photos: [`https://localley.io/images/spots/${id}.jpg`],
    location: `POINT(${126.97 + Number(id) / 100} ${37.55 + Number(id) / 100})`,
    verified: true,
  };
}

describe("chat category match", () => {
  it("routes spa, massage, sauna and cosmetics asks to Beauty", () => {
    expect(matchedChatCategories("where can I get a massage near Hongdae")).toEqual(["Beauty"]);
    expect(matchedChatCategories("Is there a jjimjilbang or sauna open late?")).toContain("Beauty");
    expect(matchedChatCategories("best place for K-beauty skincare")).toContain("Beauty");
    expect(matchedChatCategories("a day spa for my mom")).toContain("Beauty");
  });

  it("does not match lookalike words or clinics", () => {
    expect(matchedChatCategories("a quiet work space with coffee")).toEqual(["Cafe"]);
    expect(matchedChatCategories("spaghetti for dinner")).toEqual(["Food"]);
    expect(matchedChatCategories("recommend a plastic surgery clinic in Gangnam")).not.toContain("Beauty");
    expect(matchedChatCategories("coffee and lunch")).toEqual(["Food", "Cafe"]);
  });
});

describe("planner interest", () => {
  it("accepts Beauty & Spa from the planner link and keeps unknown interests out", () => {
    const start = plannerStartFromQuery("?city=Seoul&interests=Beauty%20%26%20Spa,Nope", null);
    expect(start.initialData.interests).toEqual(["Beauty & Spa"]);
  });

  it("ranks Beauty spots first and needs one for coverage when Beauty & Spa is asked", () => {
    const prefs = { days: 1, interests: ["Beauty & Spa"], localnessLevel: 3, pace: "relaxed" as const };
    const pool = [
      spot("1", "Hongdae Record Bar", "Nightlife"),
      spot("2", "Spa Lei", "Beauty", ["Spa & bath"]),
      spot("3", "Mangwon Market", "Market"),
      spot("4", "Seongsu Cafe Row", "Cafe"),
    ];
    expect(rankItineraryGroundingSpots(pool, prefs)[0].id).toBe("2");
    expect(hasItineraryGroundingCoverage(pool, prefs)).toBe(true);
    expect(hasItineraryGroundingCoverage(pool.filter((s) => s.id !== "2"), prefs)).toBe(false);
  });
});

describe("recommendation preferences", () => {
  it("counts spa and massage stops as Beauty interest, never clinics", () => {
    const prefs = calculateCategoryPreferences([{
      id: "i1",
      city: "Seoul",
      created_at: "2026-12-12T00:00:00Z",
      activities: [{ activities: [
        { name: "Dragon Hill Spa sauna night" },
        { name: "Foot massage in Myeongdong" },
        { name: "Dermatology clinic visit" },
      ] }],
    }]);
    expect(prefs).toEqual([{ category: "Beauty", count: 2, weight: 1 }]);
  });
});
