import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  describeCoverageSuggestion,
  suggestCoverageFallback,
  relaxGroundingToFit,
  groundGeneratedDailyPlans,
  hasItineraryGroundingCoverage,
  ensurePinnedSpot,
  keepPinnedDayNear,
  maximumDaySpreadKm,
  PINNED_DAY_RADIUS_KM,
  pinSelectedSpot,
  groundItineraryPool,
  fitItineraryPool,
  groundCoveredDays,
  rankItineraryGroundingSpots,
  type ItineraryGroundingSpot,
} from "@/lib/itineraries/grounded-generation";

function spot(
  id: string,
  name: string,
  category: string,
  options: Partial<ItineraryGroundingSpot> = {},
): ItineraryGroundingSpot {
  return {
    id,
    name: { en: name },
    description: { en: `${name} is a real local place with a specific experience worth planning around.` },
    address: { en: `${id} Example-ro, Seoul` },
    category,
    subcategories: [],
    localley_score: 5,
    local_percentage: 85,
    photos: [`https://localley.io/images/spots/${id}.jpg`],
    location: `POINT(${126.97 + Number(id) / 100} ${37.55 + Number(id) / 100})`,
    verified: true,
    ...options,
  };
}

describe("grounded itinerary generation", () => {
  it("Bangkok: places the replacement meal after the 24-hour stops", () => {
    const pool = [
      spot("1", "Noodle carts", "Food"), spot("2", "Rice house", "Food"),
      spot("3", "Mural walk", "Culture"), spot("4", "Canal cafe", "Cafe"),
    ];
    const activities = pool.map(({ id }, index) => ({
      spotId: id, time: ["09:00", "09:00", "15:00", "18:00"][index], duration: "1 hour",
    }));
    const [day] = groundCoveredDays([{ day: 1, activities }], pool, { days: 1, pace: "active", interests: ["Food & Dining"] });
    expect(day.activities?.map(({ name, time }) => [name, time])).toEqual([
      ["Noodle carts", "09:00"], ["Mural walk", "15:00"], ["Canal cafe", "18:00"], ["Rice house", "9:00 PM"],
    ]);
  });

  it("Taipei: sorts a reversed 24-hour day without detaching stop details", () => {
    const pool = [spot("1", "Dumpling cafe", "Cafe"), spot("2", "Cellar jazz", "Nightlife")];
    const activities = [
      { spotId: "1", time: "15:00", duration: "1 hour", cost: "$8" },
      { spotId: "2", time: "09:00", duration: "2 hours", cost: "$12" },
    ];
    const [day] = groundCoveredDays([{ day: 1, activities }], pool, { days: 1, pace: "relaxed", interests: ["Nightlife & Bars"] });
    expect(day.activities).toMatchObject([activities[1], activities[0]]);
  });

  it("gives the same plan when the model leaves out what the stored spot replaces", () => {
    const candidates = [
      spot("1", "Mangwon Food Alley", "Food"), spot("2", "Namdaemun Market", "Market"),
      spot("3", "Seongsu Roastery", "Cafe"), spot("4", "Huam-dong Stairs", "Nightlife"),
      spot("5", "Inwangsan Trail", "Outdoor"), spot("6", "Buam-dong Gallery", "Culture"),
    ];
    const stops = (extra: (n: number) => object) => [["1", "2", "3"], ["4", "5", "6"]].map((ids, day) => ({
      day: day + 1,
      theme: `Day ${day + 1} walk`,
      activities: ids.map((spotId, index) => ({
        spotId, name: `Spot ${spotId}`, time: ["9:00 AM", "1:00 PM", "7:00 PM"][index],
        type: ["morning", "afternoon", "evening"][index], duration: "1-2 hours", cost: "$5", ...extra(Number(spotId)),
      })),
    }));
    const plan = (extra: (n: number) => object) =>
      groundCoveredDays(stops(extra), candidates, { days: 2, interests: [], localnessLevel: 3, pace: "moderate" });

    const short = plan(() => ({}));
    expect(short).toEqual(plan((n) => ({
      address: `Invented ${n}`, description: "A long text that nobody sees.", category: "cafe", localleyScore: 1,
    })));
    expect(short.flatMap((day) => day.activities ?? []).every(({ address, description, category }) =>
      Boolean(address && description && category))).toBe(true);
  });

  it("excludes tourist-heavy low-localness records from hidden-gem candidates", () => {
    const ranked = rankItineraryGroundingSpots([
      spot("1", "Gwangjang Market Bindaetteok Alley", "Food", {
        localley_score: 2,
        local_percentage: 30,
        subcategories: ["Market", "Tourist-heavy"],
      }),
      spot("2", "Huam-dong Stairs Village", "Nightlife"),
    ], {
      days: 1,
      interests: ["Nightlife & Bars"],
      localnessLevel: 4,
      pace: "relaxed",
    });

    expect(ranked.map((candidate) => candidate.id)).toEqual(["2"]);
  });

  it("keeps unverified public spots and ranks verified ones first at equal quality", () => {
    const ranked = rankItineraryGroundingSpots([
      spot("1", "Unverified Noodle Bar", "Food", { verified: false }),
      spot("2", "Verified Noodle Bar", "Food"),
      spot("3", "Unverified Short Text", "Food", { verified: false, description: { en: "Too short." } }),
    ], { days: 1, interests: [], localnessLevel: 3, pace: "moderate" });

    expect(ranked.map((candidate) => candidate.id)).toEqual(["2", "1"]);
  });

  it("enforces relaxed pacing, category diversity, and real spot hydration", () => {
    const candidates = [
      spot("1", "Mangwon Food Alley", "Market"),
      spot("2", "Namdaemun Market", "Market"),
      spot("3", "Huam Rooftop Bar", "Nightlife"),
      spot("4", "Seoul Forest Walk", "Outdoor"),
    ];

    const result = groundGeneratedDailyPlans([{
      day: 1,
      theme: "Food and drinks",
      activities: [
        { spotId: "1", name: "Mangwon Food Alley", category: "market", description: "Short." },
        { spotId: "2", name: "Namdaemun Market", category: "market", description: "Short." },
        { spotId: "3", name: "Huam Rooftop Bar", category: "bar", description: "Short." },
        { spotId: "4", name: "Seoul Forest Walk", category: "park", description: "Short." },
      ],
    }], candidates, {
      days: 1,
      interests: ["Nightlife & Bars", "Food & Dining"],
      localnessLevel: 4,
      pace: "relaxed",
    });

    expect(result[0].activities).toHaveLength(3);
    expect(result[0].activities?.map((activity) => activity.name)).toEqual([
      "Mangwon Food Alley",
      "Huam Rooftop Bar",
      "Seoul Forest Walk",
    ]);
    expect(result[0].activities?.every((activity) => activity.image?.includes("localley.io/images/spots/"))).toBe(true);
    expect(result[0].activities?.every((activity) => typeof activity.lat === "number" && typeof activity.lng === "number")).toBe(true);
    expect(result[0].activities?.[0].description).toContain("real local place");
  });

  it("fills sparse model output from nearby verified photographed candidates", () => {
    const candidates = [
      spot("1", "Huam Rooftop Bar", "Nightlife"),
      spot("2", "Sindang Food Street", "Food"),
      spot("3", "Seoul Forest Walk", "Outdoor"),
      spot("4", "Dongmyo Vintage Shops", "Shopping"),
    ];
    const result = groundGeneratedDailyPlans([
      { day: 1, activities: [{ spotId: "1", name: "Huam Rooftop Bar" }] },
    ], candidates, { days: 2, localnessLevel: 4, pace: "relaxed" });

    expect(result.map((day) => day.activities?.length)).toEqual([2, 2]);
    const ids = result.flatMap((day) => day.activities?.map((activity) => activity.spotId) || []);
    expect(new Set(ids).size).toBe(4);
  });

  it("requires enough photographed candidates before strict grounding", () => {
    const candidates = [spot("1", "One Place", "Food")];
    expect(hasItineraryGroundingCoverage(candidates, {
      days: 2,
      pace: "relaxed",
    })).toBe(false);
  });

  it("rejects market-heavy coverage that cannot satisfy relaxed days", () => {
    const candidates = [
      spot("1", "Market One", "Market"),
      spot("2", "Market Two", "Market"),
      spot("3", "Market Three", "Market"),
      spot("4", "One Bar", "Nightlife"),
    ];
    expect(hasItineraryGroundingCoverage(candidates, {
      days: 2,
      interests: ["Nightlife & Bars"],
      pace: "relaxed",
    })).toBe(false);
  });

  it("replaces a full off-interest day with a requested interest", () => {
    const candidates = [
      spot("1", "Outdoor One", "Outdoor"),
      spot("2", "Shopping Two", "Shopping"),
      spot("3", "Culture Three", "Culture"),
      spot("4", "Night Bar Four", "Nightlife"),
    ];
    const result = groundGeneratedDailyPlans([{
      day: 1,
      activities: candidates.slice(0, 3).map((candidate) => ({
        spotId: candidate.id,
        name: typeof candidate.name === "object" ? candidate.name.en : candidate.name,
      })),
    }], candidates, {
      days: 1,
      interests: ["Nightlife & Bars"],
      pace: "relaxed",
    });

    expect(result[0].activities).toHaveLength(3);
    expect(result[0].activities?.some((activity) => activity.spotId === "4")).toBe(true);
  });

  it("reserves the relaxed minimum for remaining requested days", () => {
    const candidates = [
      spot("1", "First Food", "Food"),
      spot("2", "Second Cafe", "Cafe"),
      spot("3", "Third Park", "Outdoor"),
      spot("4", "Fourth Bar", "Nightlife"),
    ];
    const result = groundGeneratedDailyPlans([{
      day: 1,
      activities: candidates.slice(0, 3).map((candidate) => ({
        spotId: candidate.id,
        name: typeof candidate.name === "object" ? candidate.name.en : candidate.name,
      })),
    }], candidates, { days: 2, pace: "relaxed" });

    expect(result.map((day) => day.activities?.length)).toEqual([2, 2]);
  });

  it("reserves future non-market capacity for market-heavy catalogs", () => {
    const candidates = [
      spot("1", "Market One", "Market"),
      spot("2", "Market Two", "Market"),
      spot("3", "Park Three", "Outdoor"),
      spot("4", "Cafe Four", "Cafe"),
    ];
    const result = groundGeneratedDailyPlans([{
      day: 1,
      activities: [
        { spotId: "3", name: "Park Three" },
        { spotId: "4", name: "Cafe Four" },
      ],
    }], candidates, { days: 2, pace: "relaxed" });

    expect(result.map((day) => day.activities?.length)).toEqual([2, 2]);
    expect(result.map((day) =>
      day.activities?.filter((activity) => activity.category === "Market").length,
    )).toEqual([1, 1]);
  });

  it("rejects more requested interests than the schedule can hold", () => {
    const candidates = [
      spot("1", "Food One", "Food"),
      spot("2", "Cafe Two", "Cafe"),
      spot("3", "Bar Three", "Nightlife"),
      spot("4", "Park Four", "Outdoor"),
    ];
    expect(hasItineraryGroundingCoverage(candidates, {
      days: 1,
      interests: ["Food & Dining", "Cafes & Coffee", "Nightlife & Bars", "Nature & Parks"],
      pace: "relaxed",
    })).toBe(false);
  });

  it("schedules deterministic nightlife fillers in the evening", () => {
    const candidates = [
      spot("1", "Lunch Counter", "Food", { best_times: { en: "Lunch" } }),
      spot("2", "Late Bar", "Nightlife", { best_times: { en: "Late evening" } }),
    ];
    const result = groundGeneratedDailyPlans([{
      day: 1,
      activities: [{ spotId: "1", name: "Lunch Counter", time: "12:00 PM", type: "afternoon" }],
    }], candidates, {
      days: 1,
      interests: ["Nightlife & Bars"],
      pace: "relaxed",
    });

    const nightlife = result[0].activities?.find((activity) => activity.spotId === "2");
    expect(nightlife).toMatchObject({ time: "7:00 PM", type: "evening" });
  });

  it("repairs a long leg with a nearby same-category spot without changing its time", () => {
    const candidates = [
      spot("1", "Start", "Outdoor", { location: "POINT(126.90 37.55)" }),
      spot("2", "Far Dinner", "Food", { location: "POINT(127.50 37.90)" }),
      spot("3", "Nearby Dinner", "Food", { location: "POINT(126.91 37.56)" }),
    ];
    const result = groundGeneratedDailyPlans([{
      day: 1,
      activities: [
        { spotId: "1", name: "Start", time: "11:00 AM", type: "morning" },
        { spotId: "2", name: "Far Dinner", time: "7:00 PM", type: "evening" },
      ],
    }], candidates, { days: 1, pace: "relaxed" });

    expect(result[0].activities?.[1]).toMatchObject({
      spotId: "3",
      name: "Nearby Dinner",
      time: "7:00 PM",
      type: "evening",
    });
  });

  it("fails instead of publishing an unrepaired long route", () => {
    const candidates = [
      spot("1", "Start", "Outdoor", { location: "POINT(126.90 37.55)" }),
      spot("2", "Far Dinner", "Food", { location: "POINT(127.50 37.90)" }),
    ];
    expect(() => groundGeneratedDailyPlans([{
      day: 1,
      activities: [
        { spotId: "1", name: "Start", time: "11:00 AM" },
        { spotId: "2", name: "Far Dinner", time: "7:00 PM" },
      ],
    }], candidates, { days: 1, pace: "relaxed" })).toThrow("geographically feasible");
  });

  it("reports no coverage when the counts fit but no feasible route exists", () => {
    const candidates = [
      spot("1", "Start", "Outdoor", { location: "POINT(126.90 37.55)" }),
      spot("2", "Far Dinner", "Food", { location: "POINT(127.50 37.90)" }),
    ];
    expect(hasItineraryGroundingCoverage(candidates, { days: 1, pace: "relaxed" })).toBe(false);
  });

  it("keeps coverage for a nearby pool that grounds into a valid schedule", () => {
    const candidates = [
      spot("1", "Morning Walk", "Outdoor"),
      spot("2", "Lunch Counter", "Food"),
      spot("3", "Gallery Lane", "Culture"),
      spot("4", "Night Bar", "Nightlife"),
    ];
    expect(hasItineraryGroundingCoverage(candidates, { days: 2, pace: "relaxed" })).toBe(true);
  });
});

describe("add-to-trip pinned spot", () => {
  const prefs = { days: 1, interests: ["Nightlife & Bars"], localnessLevel: 4, pace: "relaxed" as const };

  it("moves the chosen spot to the front of the candidate list", () => {
    const ranked = [spot("1", "One", "Food"), spot("2", "Two", "Nightlife"), spot("3", "Three", "Outdoor")];
    const result = pinSelectedSpot(ranked, ranked, "3");
    expect(result.pinnedId).toBe("3");
    expect(result.spots.map((candidate) => candidate.id)).toEqual(["3", "1", "2"]);
  });

  it("uses the ranked twin when the chosen row lost the name dedupe", () => {
    const ranked = [spot("1", "One", "Food"), spot("2", "Twin Bar", "Nightlife")];
    const pool = [...ranked, spot("9", "Twin  bar", "Nightlife")];
    expect(pinSelectedSpot(ranked, pool, "9").pinnedId).toBe("2");
  });

  it("pins a chosen spot that the ranking dropped for a short description (Push CG1, HK Sing Kee)", () => {
    const ranked = [spot("1", "One", "Food"), spot("2", "Two", "Nightlife")];
    const short = spot("5", "Sing Kee", "Food", { description: { en: "Dai pai dong with wok hei." }, localley_score: 2 });
    expect(rankItineraryGroundingSpots([...ranked, short], { days: 1, localnessLevel: 3 }).map((s) => s.id)).not.toContain("5");
    const result = pinSelectedSpot(ranked, [...ranked, short], "5");
    expect(result.pinnedId).toBe("5");
    expect(result.spots.map((candidate) => candidate.id)).toEqual(["5", "1", "2"]);
  });

  it("plans without a chosen spot that is too far from the rest of the pool (Push DA1, Min Buri 25 km out)", () => {
    const categories = ["Food", "Culture", "Nightlife", "Shopping", "Nature", "Cafe"];
    const central = Array.from({ length: 12 }, (_, index) => spot(String(index + 1), `Central ${index + 1}`, categories[index % 6], {
      location: `POINT(${100.5 + index * 0.002} ${13.75 + index * 0.002})`,
    }));
    const far = spot("90", "Min Buri Old Market", "Market", { location: "POINT(100.7327 13.8084)" });
    const pool = [...central, far];
    const preferences = { days: 1, localnessLevel: 3, pace: "moderate" };
    const pinnedOnly = pinSelectedSpot(rankItineraryGroundingSpots(pool, preferences), pool, "90");
    expect(pinnedOnly.pinnedId).toBe("90");
    expect(hasItineraryGroundingCoverage(pinnedOnly.spots, preferences)).toBe(false);

    const result = groundItineraryPool(pool, preferences, "90");
    expect(result.covered).toBe(true);
    expect(result.pinSkipped).toBe(true);
    expect(result.pinnedId).toBeUndefined();
    expect(result.spots.map((candidate) => candidate.id)).not.toContain("90");
  });

  it("keeps a reachable chosen spot pinned first", () => {
    const categories = ["Food", "Culture", "Nightlife", "Shopping", "Nature", "Cafe"];
    const pool = Array.from({ length: 12 }, (_, index) => spot(String(index + 1), `Central ${index + 1}`, categories[index % 6], {
      location: `POINT(${100.5 + index * 0.002} ${13.75 + index * 0.002})`,
    }));
    const result = groundItineraryPool(pool, { days: 1, localnessLevel: 3, pace: "moderate" }, "7");
    expect(result).toMatchObject({ covered: true, pinnedId: "7" });
    expect(result.pinSkipped).toBeUndefined();
    expect(result.spots[0].id).toBe("7");
  });

  it("does not pin a chosen spot without a photo or coordinates", () => {
    const ranked = [spot("1", "One", "Food")];
    const noPhoto = spot("6", "No Photo", "Food", { photos: [] });
    const noPlace = spot("7", "No Place", "Food", { location: null as unknown as string });
    expect(pinSelectedSpot(ranked, [...ranked, noPhoto, noPlace], "6")).toEqual({ spots: ranked });
    expect(pinSelectedSpot(ranked, [...ranked, noPhoto, noPlace], "7")).toEqual({ spots: ranked });
  });

  it("changes nothing for an unknown or other-city spot", () => {
    const ranked = [spot("1", "One", "Food"), spot("2", "Two", "Nightlife")];
    expect(pinSelectedSpot(ranked, ranked, "77")).toEqual({ spots: ranked });
    expect(pinSelectedSpot(ranked, ranked, undefined)).toEqual({ spots: ranked });
    const plans = [{ day: 1, activities: [{ spotId: "1", name: "One" }] }];
    expect(ensurePinnedSpot(plans, ranked, undefined, prefs)).toBe(plans);
  });

  it("keeps plans that already include the spot", () => {
    const ranked = [spot("1", "One", "Food"), spot("2", "Two", "Nightlife")];
    const plans = [{ day: 1, activities: [{ spotId: "2", name: "Two" }, { spotId: "1", name: "One" }] }];
    expect(ensurePinnedSpot(plans, ranked, "2", prefs)).toBe(plans);
  });

  it("puts the spot into the slot of the nearest stop and keeps its time and interest cover", () => {
    const ranked = [
      spot("1", "Night Bar", "Nightlife"),
      spot("2", "Food Two", "Food"),
      spot("5", "Outdoor Five", "Outdoor"),
      spot("6", "Chosen Gallery", "Culture"),
    ];
    const plans = [{ day: 1, activities: [
      { spotId: "1", name: "Night Bar", time: "7:00 PM" },
      { spotId: "2", name: "Food Two", time: "12:00 PM" },
      { spotId: "5", name: "Outdoor Five", time: "3:00 PM" },
    ] }];
    const result = ensurePinnedSpot(plans, ranked, "6", prefs);
    const ids = result[0].activities?.map((activity) => activity.spotId);
    expect(ids).toEqual(["1", "2", "6"]);
    expect(result[0].activities?.[2].time).toBe("3:00 PM");
    expect(result[0].activities?.[2].name).toBe("Chosen Gallery");
  });

  it("never removes the only stop that covers a requested interest", () => {
    const ranked = [spot("1", "Night Bar", "Nightlife"), spot("2", "Chosen Gallery", "Culture")];
    const plans = [{ day: 1, activities: [{ spotId: "1", name: "Night Bar" }] }];
    expect(ensurePinnedSpot(plans, ranked, "2", prefs)).toBe(plans);
  });

  it("always includes a chosen spot from the pool when a slot is free of interest duty", () => {
    for (let chosen = 1; chosen <= 6; chosen += 1) {
      const ranked = Array.from({ length: 6 }, (_, index) =>
        spot(String(index + 1), `Place ${index + 1}`, index % 2 ? "Food" : "Outdoor"));
      const plans = [{ day: 1, activities: [1, 2, 3].map((id) => ({ spotId: String(id), name: `Place ${id}` })) }];
      const { pinnedId } = pinSelectedSpot(ranked, ranked, String(chosen));
      const result = ensurePinnedSpot(plans, ranked, pinnedId, { days: 1, localnessLevel: 4, pace: "relaxed" });
      expect(result[0].activities?.some((activity) => activity.spotId === String(chosen))).toBe(true);
      expect(result[0].activities).toHaveLength(3);
    }
  });
});

describe("suggestCoverageFallback (push CG3)", () => {
  it("keeps the trip length first: broader interests, then relaxed pace", () => {
    const seen: string[] = [];
    const result = suggestCoverageFallback({ days: 3, pace: "moderate", interests: ["food"] }, (p) => {
      seen.push(`${p.days}/${p.pace}/${(p.interests ?? []).join(",")}`);
      return p.pace === "relaxed" && (p.interests ?? []).length === 1;
    });
    expect(result).toEqual({ days: 3, pace: "relaxed", interests: ["food"] });
    expect(seen).toEqual(["3/moderate/", "3/relaxed/food"]);
  });

  it("falls back to the largest number of days that passes", () => {
    const result = suggestCoverageFallback({ days: 5, pace: "relaxed", interests: [] }, (p) => p.days <= 2);
    expect(result).toEqual({ days: 2, pace: "relaxed", interests: [] });
  });

  it("returns null when nothing passes and stops after a fixed number of checks", () => {
    let checks = 0;
    const result = suggestCoverageFallback({ days: 14, pace: "packed", interests: ["food", "culture"] }, () => { checks += 1; return false; });
    expect(result).toBeNull();
    expect(checks).toBeLessThanOrEqual(12);
  });

  it("never suggests the same mix that just failed", () => {
    const prefs = { days: 1, pace: "relaxed", interests: [] as string[] };
    expect(suggestCoverageFallback(prefs, () => true)).toBeNull();
  });

  it("describes the suggestion in plain words", () => {
    expect(describeCoverageSuggestion({ days: 2, pace: "relaxed", interests: [] }, ["food"])).toBe("2-day relaxed plan with all interests");
    expect(describeCoverageSuggestion({ days: 2, pace: "relaxed", interests: [] }, [])).toBe("2-day relaxed plan");
    expect(describeCoverageSuggestion({ days: 3, pace: "moderate", interests: ["food"] })).toBe("3-day plan");
  });
});

describe("relaxGroundingToFit (Nils 2026-12-17, Seoul hidden gems)", () => {
  const key = (p: { localnessLevel?: number; pace?: string; interests?: string[] }) =>
    `${p.localnessLevel}/${p.pace}/${(p.interests ?? []).join(",")}`;

  it("lowers the localness bar first and keeps days, pace and interests", () => {
    const seen: string[] = [];
    const result = relaxGroundingToFit([], { days: 5, localnessLevel: 5, pace: "moderate", interests: ["Food & Dining"] }, (p) => {
      seen.push(key(p));
      return (p.localnessLevel ?? 3) <= 4;
    });
    expect(result).toEqual({ days: 5, localnessLevel: 4, pace: "moderate", interests: ["Food & Dining"] });
    expect(seen).toEqual(["4/moderate/Food & Dining"]);
  });

  it("drops only the interests no usable spot serves, keeps the rest", () => {
    const pool = [spot("1", "Gwangjang Market", "Restaurant"), spot("2", "Cafe Onion", "Cafe")];
    const asked = { days: 2, localnessLevel: 5, pace: "moderate", interests: ["Food & Dining", "Beauty & Spa"] };
    const result = relaxGroundingToFit(pool, asked, (p) => !(p.interests ?? []).includes("Beauty & Spa") && (p.interests ?? []).length > 0);
    expect(result).toEqual({ days: 2, localnessLevel: 3, pace: "moderate", interests: ["Food & Dining"] });
  });

  it("never changes the trip length, never retries the asked mix, and stops after a few checks", () => {
    fc.assert(fc.property(
      fc.integer({ min: 1, max: 14 }), fc.integer({ min: 1, max: 5 }),
      fc.constantFrom("relaxed", "moderate", "active", "packed"),
      fc.subarray(["Food & Dining", "Cafes & Coffee", "Nightlife & Bars", "Shopping", "Beauty & Spa"]),
      (days, localnessLevel, pace, interests) => {
        const asked = { days, localnessLevel, pace, interests };
        const seen: string[] = [];
        const result = relaxGroundingToFit([], asked, (p) => { seen.push(key(p)); expect(p.days).toBe(days); return false; });
        expect(result).toBeNull();
        expect(seen).not.toContain(key(asked));
        expect(new Set(seen).size).toBe(seen.length);
        expect(seen.length).toBeLessThanOrEqual(8);
      },
    ));
  });
});

describe("keepPinnedDayNear (push DA1)", () => {
  const at = (id: string, name: string, category: string, lat: number, lng: number) =>
    spot(id, name, category, { location: `POINT(${lng} ${lat})` });
  const prefs1 = { days: 2, interests: [] as string[], localnessLevel: 3, pace: "moderate" };

  it("swaps a far stop of the pinned day for a near spot of the same kind (Sajik Park case)", () => {
    const sajik = at("1", "Sajik Park", "Park", 37.5759, 126.9672);
    const farMarket = at("2", "Changjeon-dong Market", "Market", 37.5501, 126.9294);
    const nearMarket = at("3", "Tongin Market", "Market", 37.5806, 126.9706);
    const farPark = at("4", "Nogosan", "Outdoor", 37.5536, 126.9375);
    const nearPark = at("5", "Inwangsan Trail", "Outdoor", 37.5822, 126.9597);
    const other = at("6", "Majang Market", "Market", 37.5707, 127.0413);
    const ranked = [sajik, farMarket, nearMarket, farPark, nearPark, other];
    const plans = [
      { day: 1, activities: [
        { spotId: "2", name: "Changjeon-dong Market", time: "10:00 AM", localTip: "old tip" },
        { spotId: "1", name: "Sajik Park", time: "1:00 PM" },
        { spotId: "4", name: "Nogosan", time: "4:00 PM" },
      ] },
      { day: 2, activities: [{ spotId: "6", name: "Majang Market", time: "11:00 AM" }] },
    ];
    const result = keepPinnedDayNear(plans, ranked, "1", prefs1);
    expect(result[0].activities?.map((activity) => activity.spotId)).toEqual(["3", "1", "5"]);
    expect(result[0].activities?.[0].time).toBe("10:00 AM");
    expect(result[0].activities?.[0].name).toBe("Tongin Market");
    expect(result[0].activities?.[0]).not.toHaveProperty("localTip");
    expect(result[1]).toBe(plans[1]);
  });

  it("falls back to a near spot of another kind when no same-kind spot is free (live Sadang case)", () => {
    const sajik = at("1", "Sajik Park", "Outdoor", 37.5759, 126.9672);
    const sadang = at("2", "Sadang Station Underground", "Shopping", 37.4766, 126.9816);
    const ddp = at("3", "DDP Night Market", "Shopping", 37.5665, 127.0092);
    const seochon = at("4", "Seochon Village", "Outdoor", 37.5794, 126.9700);
    const tongin = at("5", "Tongin Market Dosirak Cafe", "Food", 37.5806, 126.9706);
    const namdaemun = at("6", "Namdaemun Market", "Market", 37.5592, 126.9773);
    const ranked = [sajik, sadang, ddp, seochon, tongin, namdaemun];
    const plans = [
      { day: 1, activities: [
        { spotId: "2", name: "Sadang Station Underground", time: "10:00 AM" },
        { spotId: "3", name: "DDP Night Market", time: "1:00 PM" },
        { spotId: "1", name: "Sajik Park", time: "4:00 PM" },
      ] },
    ];
    const result = keepPinnedDayNear(plans, ranked, "1", { ...prefs1, days: 1 });
    // Both shopping stops are far (DDP 3.8 km here) and no shopping spot is free: kinds the day does not have yet win
    // over the nearer Outdoor (same kind as the pin), Food first, then Market.
    expect(result[0].activities?.map((activity) => activity.spotId)).toEqual(["5", "6", "1"]);
    expect(result[0].activities?.[0].time).toBe("10:00 AM");
  });

  it("never adds a second market to the pinned day in the fallback", () => {
    const ranked = [at("1", "Pin", "Park", 37.57, 126.97), at("2", "Far Shop", "Shopping", 37.47, 126.98),
      at("3", "Near Market", "Market", 37.571, 126.971), at("4", "Old Market", "Market", 37.572, 126.972)];
    const plans = [{ day: 1, activities: [{ spotId: "1", name: "Pin" }, { spotId: "2", name: "Far Shop" }, { spotId: "4", name: "Old Market" }] }];
    expect(keepPinnedDayNear(plans, ranked, "1", prefs1)).toBe(plans);
  });

  it("keeps a far stop when no near spot is free, and changes nothing without a pin", () => {
    const ranked = [at("1", "Pin", "Park", 37.57, 126.97), at("2", "Far Bar", "Bar", 37.50, 126.90), at("3", "Near Bar", "Bar", 37.571, 126.971)];
    const plans = [
      { day: 1, activities: [{ spotId: "1", name: "Pin" }, { spotId: "2", name: "Far Bar" }] },
      { day: 2, activities: [{ spotId: "3", name: "Near Bar" }] },
    ];
    expect(keepPinnedDayNear(plans, ranked, "1", prefs1)).toBe(plans);
    expect(keepPinnedDayNear(plans, ranked, undefined, prefs1)).toBe(plans);
    expect(keepPinnedDayNear(plans, ranked, "9", prefs1)).toBe(plans);
  });

  it("property: no stop of the pinned day stays outside the radius while a free near spot of its kind exists", () => {
    const categories = ["Food", "Market", "Bar", "Park", "Museum"];
    const interestLabels = ["Food & Dining", "Nightlife & Bars", "Nature & Parks", "Art & Culture", "History"];
    const distanceKm = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
      const r = (v: number) => v * Math.PI / 180;
      const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
      return 6_371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
    };
    fc.assert(fc.property(
      fc.array(fc.record({
        lat: fc.double({ min: 37.50, max: 37.62, noNaN: true }),
        lng: fc.double({ min: 126.88, max: 127.06, noNaN: true }),
        category: fc.constantFrom(...categories),
      }), { minLength: 6, maxLength: 30 }),
      fc.integer({ min: 1, max: 3 }),
      fc.integer({ min: 2, max: 4 }),
      fc.subarray(interestLabels),
      (raw, days, perDay, interests) => {
        const pool = raw.map((row, index) => ({ ...row, id: String(index + 1) }));
        const ranked = pool.map((row) => at(row.id, `Place ${row.id}`, row.category, row.lat, row.lng));
        const planned = pool.slice(0, Math.min(pool.length, days * perDay));
        const plans = Array.from({ length: days }, (_, dayIndex) => ({
          day: dayIndex + 1,
          activities: planned.filter((_, index) => index % days === dayIndex)
            .map((row, index) => ({ spotId: row.id, name: `Place ${row.id}`, time: `${9 + index * 2}:00 AM` })),
        }));
        const result = keepPinnedDayNear(plans, ranked, "1", { days, interests, localnessLevel: 3, pace: "moderate" });

        // Shape, times and the other days never change; ids stay unique.
        expect(result).toHaveLength(plans.length);
        result.forEach((day, dayIndex) => {
          expect(day.activities?.map((activity) => activity.time)).toEqual(plans[dayIndex].activities.map((activity) => activity.time));
          if (dayIndex !== 0) expect(day).toBe(plans[dayIndex]);
        });
        const ids = result.flatMap((day) => (day.activities || []).map((activity) => activity.spotId));
        expect(new Set(ids).size).toBe(ids.length);
        const byId = new Map(pool.map((row) => [row.id, row]));
        const pin = byId.get("1")!;
        const used = new Set(ids);
        // A slot changes kind only when no spot of its kind is still free inside the radius.
        result[0].activities?.forEach((activity, index) => {
          const before = byId.get(plans[0].activities[index].spotId)!;
          if (byId.get(activity.spotId!)?.category === before.category) return;
          expect(distanceKm(byId.get(activity.spotId!)!, pin)).toBeLessThanOrEqual(PINNED_DAY_RADIUS_KM + 1e-9);
          expect(pool.some((candidate) => !used.has(candidate.id) && candidate.category === before.category
            && distanceKm(candidate, pin) <= PINNED_DAY_RADIUS_KM - 1e-6)).toBe(false);
        });
        // No far stop stays while a free spot of its kind lies inside the radius.
        for (const activity of result[0].activities || []) {
          const row = byId.get(activity.spotId!)!;
          if (distanceKm(row, pin) <= PINNED_DAY_RADIUS_KM + 1e-9) continue;
          const freeNear = pool.some((candidate) => !used.has(candidate.id) && candidate.category === row.category
            && distanceKm(candidate, pin) <= PINNED_DAY_RADIUS_KM - 1e-6);
          expect(freeNear).toBe(false);
        }
        // Without interests: no far stop stays while any free near spot exists (unless it would be a second market).
        if (interests.length === 0) {
          const dayCategories = (result[0].activities || []).map((activity) => byId.get(activity.spotId!)!.category);
          for (const activity of result[0].activities || []) {
            const row = byId.get(activity.spotId!)!;
            if (distanceKm(row, pin) <= PINNED_DAY_RADIUS_KM + 1e-9) continue;
            const otherMarket = dayCategories.filter((category) => category === "Market").length - (row.category === "Market" ? 1 : 0) > 0;
            expect(pool.some((candidate) => !used.has(candidate.id) && (candidate.category !== "Market" || !otherMarket)
              && distanceKm(candidate, pin) <= PINNED_DAY_RADIUS_KM - 1e-6)).toBe(false);
          }
        }
        // A stop that was near never moves.
        plans[0].activities.forEach((activity, index) => {
          if (distanceKm(byId.get(activity.spotId)!, pin) <= PINNED_DAY_RADIUS_KM) {
            expect(result[0].activities?.[index].spotId).toBe(activity.spotId);
          }
        });
      },
    ), { numRuns: 300 });
  });
});

describe("day titles match the grounded spots (push PT1)", () => {
  const near = (id: string, name: string, category: string, area: string) =>
    spot(id, name, category, {
      address: { en: `${id} ${area} Road, Singapore` },
      location: `POINT(${103.85 + Number(id) / 1000} ${1.3 + Number(id) / 1000})`,
    });
  const preferences = { days: 2, interests: [], localnessLevel: 3, pace: "moderate" };

  it("re-titles a day whose theme names a place grounding put on another day", () => {
    const pool = [
      near("1", "Kampong Glam Haji Lane", "Shopping", "Arab Street"),
      near("2", "Tekka Centre", "Food", "Buffalo"),
      near("3", "Jalan Besar Coffee Shop", "Cafe", "Jalan Besar"),
      near("4", "Geylang Serai Market", "Market", "Geylang"),
      near("5", "Tiong Bahru Bakery", "Cafe", "Tiong Bahru"),
      near("6", "Chinatown Heritage Walk", "Culture", "Pagoda"),
    ];
    const result = groundGeneratedDailyPlans([
      { day: 1, theme: "Kampong Glam and Tiong Bahru", activities: [
        { spotId: "1", name: "Kampong Glam Haji Lane", time: "11:00 AM" },
        { spotId: "5", name: "Tiong Bahru Bakery", time: "3:00 PM" },
        { spotId: "6", name: "Chinatown Heritage Walk", time: "7:00 PM" },
      ] },
      { day: 2, theme: "Little India and Kampong Glam", activities: [
        { spotId: "1", name: "Kampong Glam Haji Lane", time: "10:00 AM" },
        { spotId: "2", name: "Tekka Centre", time: "12:00 PM" },
        { spotId: "3", name: "Jalan Besar Coffee Shop", time: "3:00 PM" },
        { spotId: "4", name: "Geylang Serai Market", time: "7:00 PM" },
      ] },
    ], pool, preferences);

    const holder = result.findIndex((day) => day.activities?.some((activity) => activity.spotId === "1"));
    const other = result.find((_, index) => index !== holder)!;
    expect(other.theme).not.toMatch(/kampong glam/i);
    const otherNames = other.activities?.map((activity) => activity.name) || [];
    expect(other.theme).toBe(`${otherNames.slice(0, -1).join(", ")} and ${otherNames.at(-1)}`);
    if (holder >= 0) expect(result[holder].theme).toMatch(/kampong glam/i);
  });

  it("re-titles a theme whose 2-word part names a place off this day (push PT2b: 'East Coast Heritage')", () => {
    const pool = [
      near("1", "Tekka Centre", "Food", "Buffalo"),
      near("2", "Jalan Besar Coffee Shop", "Cafe", "Jalan Besar"),
      near("3", "Chinatown Heritage Walk", "Culture", "Pagoda"),
      near("4", "East Coast Lagoon Food Village", "Food", "East Coast Park Service"),
    ];
    const result = groundGeneratedDailyPlans([{ day: 1, theme: "East Coast Heritage and Sea Breeze", activities: [
      { spotId: "1", name: "Tekka Centre", time: "12:00 PM" },
      { spotId: "2", name: "Jalan Besar Coffee Shop", time: "3:00 PM" },
      { spotId: "3", name: "Chinatown Heritage Walk", time: "7:00 PM" },
    ] }], pool, { ...preferences, days: 1 });
    expect(result[0].theme).not.toMatch(/east coast/i);
    expect(result[0].theme).toBe("Tekka Centre, Jalan Besar Coffee Shop and Chinatown Heritage Walk");
  });

  it("keeps a generic theme that names no place", () => {
    const pool = [
      near("1", "Tekka Centre", "Food", "Buffalo"),
      near("2", "Jalan Besar Coffee Shop", "Cafe", "Jalan Besar"),
      near("3", "Chinatown Heritage Walk", "Culture", "Pagoda"),
    ];
    const result = groundGeneratedDailyPlans([{ day: 1, theme: "Slow morning, hawker lunch", activities: [
      { spotId: "1", name: "Tekka Centre", time: "12:00 PM" },
      { spotId: "2", name: "Jalan Besar Coffee Shop", time: "3:00 PM" },
    ] }], pool, { ...preferences, days: 1 });
    expect(result[0].theme).toBe("Slow morning, hawker lunch");
  });

  it("property: a day theme never names a spot that is only on another day or unused", () => {
    fc.assert(fc.property(
      fc.integer({ min: 6, max: 14 }),
      fc.integer({ min: 1, max: 3 }),
      fc.array(fc.array(fc.nat(), { minLength: 1, maxLength: 5 }), { minLength: 3, maxLength: 3 }),
      fc.array(fc.tuple(fc.nat(), fc.nat()), { minLength: 3, maxLength: 3 }),
      (poolSize, days, picks, themePicks) => {
        const categories = ["Food", "Cafe", "Culture", "Outdoor", "Shopping", "Nightlife"];
        const pool = Array.from({ length: poolSize }, (_, index) =>
          near(String(index + 1), `Zone${index + 1}x Place`, categories[index % categories.length], `Street${index + 1}q`));
        const plans = Array.from({ length: days }, (_, dayIndex) => {
          const [a, b] = themePicks[dayIndex];
          return {
            day: dayIndex + 1,
            theme: `Zone${(a % poolSize) + 1}x Place and Zone${(b % poolSize) + 1}x Place`,
            activities: picks[dayIndex].map((pick, order) => {
              const chosen = pool[pick % poolSize];
              return { spotId: chosen.id, name: `Zone${chosen.id}x Place`, time: `${9 + order * 2}:00 AM` };
            }),
          };
        });
        let result;
        try {
          result = groundGeneratedDailyPlans(plans, pool, { days, interests: [], localnessLevel: 3, pace: "fast" });
        } catch {
          return true;
        }
        for (const day of result) {
          const dayIds = new Set((day.activities || []).map((activity) => activity.spotId));
          const named = [...String(day.theme).matchAll(/Zone(\d+)x Place/g)].map((match) => match[1]);
          for (const id of named) expect(dayIds.has(id)).toBe(true);
        }
        return true;
      },
    ), { numRuns: 300 });
  });
});

describe("each day stays compact (push PT2)", () => {
  const at = (id: string, name: string, category: string, lng: number, lat: number) =>
    spot(id, name, category, { address: { en: `${id} Road, Singapore` }, location: `POINT(${lng} ${lat})` });
  const km = (a: { lat?: number; lng?: number }, b: { lat?: number; lng?: number }) => {
    const r = (x: number) => x * Math.PI / 180;
    const dl = r(b.lat! - a.lat!), dg = r(b.lng! - a.lng!);
    const v = Math.sin(dl / 2) ** 2 + Math.cos(r(a.lat!)) * Math.cos(r(b.lat!)) * Math.sin(dg / 2) ** 2;
    return 6371 * 2 * Math.atan2(Math.sqrt(v), Math.sqrt(1 - v));
  };
  const spread = (activities: Array<{ lat?: number; lng?: number }> = []) =>
    Math.max(0, ...activities.flatMap((a, i) => activities.slice(i + 1).map((b) => km(a, b))));

  it("swaps the far stop of the live 21 km Singapore day for a near one", () => {
    const pool = [
      at("1", "Pulau Ubin", "Park", 103.96, 1.41),
      at("2", "East Coast Lagoon Food Village", "Food", 103.935, 1.307),
      at("3", "Holland Village", "Shopping", 103.796, 1.311),
      at("4", "Katong Antique House", "Culture", 103.905, 1.305),
      at("5", "Joo Chiat Shophouses", "Shopping", 103.901, 1.312),
      at("6", "Coney Island Park", "Park", 103.92, 1.41),
    ];
    const [day] = groundGeneratedDailyPlans([{ day: 1, theme: "Pulau Ubin and East Coast", activities: [
      { spotId: "1", name: "Pulau Ubin", time: "10:00 AM" },
      { spotId: "2", name: "East Coast Lagoon Food Village", time: "1:00 PM" },
      { spotId: "3", name: "Holland Village", time: "7:00 PM" },
    ] }], pool, { days: 1, interests: [], localnessLevel: 3, pace: "moderate" });

    expect(day.activities).toHaveLength(3);
    expect(day.activities?.map((a) => a.name)).not.toContain("Holland Village");
    expect(day.activities?.map((a) => a.time)).toEqual(["10:00 AM", "1:00 PM", "7:00 PM"]);
    expect(spread(day.activities)).toBeLessThanOrEqual(maximumDaySpreadKm("moderate"));
  });

  it("leaves a day alone when it is already compact, and uses the pace limit", () => {
    expect([maximumDaySpreadKm("relaxed"), maximumDaySpreadKm("moderate"), maximumDaySpreadKm("fast")]).toEqual([6, 9, 12]);
    const pool = [
      at("1", "Tekka Centre", "Food", 103.85, 1.306),
      at("2", "Jalan Besar Coffee", "Cafe", 103.857, 1.31),
      at("3", "Kampong Glam", "Shopping", 103.859, 1.302),
      at("4", "Holland Village", "Culture", 103.796, 1.311),
    ];
    const [day] = groundGeneratedDailyPlans([{ day: 1, theme: "Little India", activities: [
      { spotId: "1", name: "Tekka Centre", time: "11:00 AM" },
      { spotId: "2", name: "Jalan Besar Coffee", time: "2:00 PM" },
      { spotId: "3", name: "Kampong Glam", time: "6:00 PM" },
    ] }], pool, { days: 1, interests: [], localnessLevel: 3, pace: "relaxed" });
    expect(day.activities?.map((a) => a.spotId)).toEqual(["1", "2", "3"]);
  });

  it("swaps a far FIRST stop instead of failing the route (push PT2b, property counterexample)", () => {
    const pool = [
      at("1", "Tekka Centre", "Food", 103.85, 1.3),
      at("2", "Jalan Besar Coffee", "Cafe", 103.852, 1.3),
      at("3", "Little India Arcade", "Culture", 103.854, 1.302),
      at("9", "Far North Heritage", "Culture", 103.85, 1.415),
    ];
    const [day] = groundGeneratedDailyPlans([{ day: 1, theme: "Day 1", activities: [
      { spotId: "9", name: "Far North Heritage", time: "9:00 AM" },
      { spotId: "2", name: "Jalan Besar Coffee", time: "11:00 AM" },
      { spotId: "1", name: "Tekka Centre", time: "1:00 PM" },
    ] }], pool, { days: 1, interests: [], localnessLevel: 3, pace: "relaxed" });
    expect(day.activities?.map((a) => a.name)).toEqual(["Little India Arcade", "Jalan Besar Coffee", "Tekka Centre"]);
    expect(spread(day.activities)).toBeLessThanOrEqual(maximumDaySpreadKm("relaxed"));
  });

  it("swaps a far first stop when the later swap drags the day into a far area (CI seed -1072207598)", () => {
    const pool = [
      at("1", "Tekka Centre", "Food", 103.85, 1.3),
      at("2", "Jalan Besar Coffee", "Cafe", 103.852, 1.3),
      at("3", "Little India Arcade", "Food", 103.854, 1.302),
      at("6", "Haji Lane Bar", "Nightlife", 103.86, 1.3),
      at("102", "Far South Bar", "Nightlife", 103.85, 1.3 - 0.10790006740169711),
      at("105", "Far South Kitchen", "Food", 103.85, 1.3 - 0.1074545019414538),
    ];
    const [day] = groundGeneratedDailyPlans([{ day: 1, theme: "Day 1", activities: [
      { spotId: "105", name: "x", time: "9:00 AM" },
      { spotId: "6", name: "x", time: "11:00 AM" },
      { spotId: "2", name: "x", time: "1:00 PM" },
      { spotId: "1", name: "x", time: "4:00 PM" },
    ] }], pool, { days: 1, interests: [], localnessLevel: 3, pace: "relaxed" });
    expect(day.activities?.some((activity) => activity.name?.startsWith("Far"))).toBe(false);
    expect(spread(day.activities)).toBeLessThanOrEqual(maximumDaySpreadKm("relaxed"));
  });

  it("re-anchors a day whose two far stops sit on opposite sides (CI seed 788452552)", () => {
    const pool = [
      at("1", "Tekka Centre", "Food", 103.85, 1.3),
      at("4", "Sri Veeramakaliamman", "Culture", 103.852, 1.3),
      at("8", "Tekka Wet Market", "Market", 103.854, 1.302),
      at("100", "Far East Gallery", "Culture", 103.85 + 0.11548215994326227, 1.3),
      at("104", "Far West Market", "Market", 103.85 - 0.10794637710957744, 1.3),
    ];
    const [day] = groundGeneratedDailyPlans([{ day: 1, theme: "Day 1", activities: [
      { spotId: "100", name: "x", time: "9:00 AM" },
      { spotId: "104", name: "x", time: "11:00 AM" },
      { spotId: "1", name: "x", time: "1:00 PM" },
    ] }], pool, { days: 1, interests: [], localnessLevel: 3, pace: "relaxed" });
    expect(day.activities?.map((activity) => activity.name)).toEqual(["Sri Veeramakaliamman", "Tekka Wet Market", "Tekka Centre"]);
    expect(spread(day.activities)).toBeLessThanOrEqual(maximumDaySpreadKm("relaxed"));
  });

  it("a far model pick with a far same-area neighbour re-anchors the day on the dense area (seed -1990322448)", () => {
    const categories = ["Food", "Cafe", "Park", "Culture", "Shopping", "Nightlife", "Museum", "Market"];
    const cluster = Array.from({ length: 40 }, (_, index) =>
      at(String(index + 1), `Cluster ${index + 1}`, categories[index % categories.length],
        103.85 + (index % 7) * 0.002, 1.3 + Math.floor(index / 7) * 0.002));
    const far = [0, -0.1618778890653715, -0.15956885980088675, 0].map((dLat, index) =>
      at(String(100 + index), `Far ${index}`, categories[(index + 3) % categories.length], 103.85, 1.3 + dLat));
    const pool = [...cluster, ...far];
    const plans = [
      { day: 1, theme: "Day 1", activities: ["9:00 AM", "11:00 AM", "1:00 PM", "4:00 PM"].map((time) => ({ spotId: "1", name: "x", time })) },
      { day: 2, theme: "Day 2", activities: [{ spotId: "102", name: "x", time: "9:00 AM" }] },
    ];
    const result = groundGeneratedDailyPlans(plans, pool, { days: 2, interests: [], localnessLevel: 3, pace: "moderate" });
    for (const day of result) expect(spread(day.activities)).toBeLessThanOrEqual(maximumDaySpreadKm("moderate"));
  });

  it("property: with a dense verified area in the pool, no day is wider than its pace limit", () => {
    const categories = ["Food", "Cafe", "Park", "Culture", "Shopping", "Nightlife", "Museum", "Market"];
    fc.assert(fc.property(
      fc.constantFrom("relaxed", "moderate", "fast"),
      fc.integer({ min: 1, max: 3 }),
      fc.array(fc.record({ dLng: fc.double({ min: -0.25, max: 0.25, noNaN: true }), dLat: fc.double({ min: -0.2, max: 0.2, noNaN: true }) }), { minLength: 1, maxLength: 6 }),
      fc.array(fc.integer({ min: 0, max: 60 }), { minLength: 2, maxLength: 12 }),
      (pace, days, farOffsets, picks) => {
        const cluster = Array.from({ length: 40 }, (_, index) =>
          at(String(index + 1), `Cluster ${index + 1}`, categories[index % categories.length],
            103.85 + (index % 7) * 0.002, 1.3 + Math.floor(index / 7) * 0.002));
        const far = farOffsets.map(({ dLng, dLat }, index) =>
          at(String(100 + index), `Far ${index}`, categories[(index + 3) % categories.length], 103.85 + dLng, 1.3 + dLat));
        const pool = [...cluster, ...far];
        const ids = pool.map((entry) => entry.id);
        const times = ["9:00 AM", "11:00 AM", "1:00 PM", "4:00 PM", "7:00 PM"];
        const plans = Array.from({ length: days }, (_, dayIndex) => ({
          day: dayIndex + 1,
          theme: `Day ${dayIndex + 1}`,
          activities: picks.slice(dayIndex * 4, dayIndex * 4 + 4).map((pick, index) => ({
            spotId: ids[pick % ids.length],
            name: "x",
            time: times[index],
          })),
        }));
        const result = groundGeneratedDailyPlans(plans, pool, { days, interests: [], localnessLevel: 3, pace });
        for (const day of result) {
          expect(spread(day.activities)).toBeLessThanOrEqual(maximumDaySpreadKm(pace) + 1e-9);
        }
      },
    ), { numRuns: 300 });
  });
});

describe("planner matrix", () => {
  const request = { days: 3, localnessLevel: 5, pace: "packed", interests: ["Beauty & Spa", "History"] };
  const small = [
    spot("1", "History Museum", "History", { localley_score: 3 }),
    spot("2", "North Park", "Outdoor", { location: "POINT(127.18 37.6)" }),
    spot("3", "West Cafe", "Cafe", { location: "POINT(126.78 37.6)" }),
  ];

  it("keeps all days and a low-score pin when the town has no feasible pairs", () => {
    const fit = fitItineraryPool(small, request, "1");
    expect(fit.covered).toBe(true);
    expect(fit.pinnedId).toBe("1");
    expect(fit.effective).toMatchObject({ days: 3, pace: "flexible", localnessLevel: 3 });
    const plans = groundCoveredDays([], fit.spots, fit.effective);
    expect(plans.map(day => day.activities?.length)).toEqual([1, 1, 1]);
    expect(plans.flatMap(day => day.activities?.map(activity => activity.spotId) ?? []).sort()).toEqual(["1", "2", "3"]);
  });

  it("relaxes just the sparse leg and never fills it with another city's spots", () => {
    const rich = Array.from({ length: 8 }, (_, index) => spot(String(index + 10), `Cafe ${index}`, "Cafe",
      { location: "POINT(135.5 34.7)", localley_score: 7 }));
    const asked = { days: 2, localnessLevel: 5, pace: "moderate", interests: ["Cafes & Coffee"] };
    const first = fitItineraryPool(rich, asked);
    const second = fitItineraryPool(small, asked);
    expect(first.covered && second.covered).toBe(true);
    expect(first.effective).toEqual(asked);
    expect(second.effective.pace).toBe("flexible");
    const plans = groundCoveredDays([{ day: 3, activities: [{ spotId: "10" }] }, { day: 4 }], second.spots, second.effective);
    expect(plans).toHaveLength(2);
    for (const day of plans) expect(small.map(row => row.id)).toContain(day.activities?.[0].spotId);
  });

  it("does not invent places or repeat stops when there are fewer places than days", () => {
    expect(fitItineraryPool([], request).covered).toBe(false);
    expect(fitItineraryPool(small.slice(1), request).covered).toBe(false);
  });
});
