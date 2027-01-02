import { describe, expect, it } from "vitest";
import { parseAndSanitizeItinerary } from "@/app/api/itineraries/generate/shared";
import { buildItinerarySpotContext, pinnedPromptLine, type ItineraryGroundingSpot } from "@/lib/itineraries/grounded-generation";

const spot = (id: string, name: string) => ({
  id, name: { en: name }, description: { en: "" }, address: { en: "" }, localley_score: 5, location: "POINT(127 37.5)",
}) as ItineraryGroundingSpot;
const seoul = [spot("id-a", "Mangwon Market"), spot("id-b", "Seongsu Roastery")];
const busan = [spot("id-c", "Jagalchi Market"), spot("id-d", "Huinnyeoul Village")];
const all = [...seoul, ...busan];

function idsAfter(stops: Array<{ spotId?: unknown; name: string }>, spots = all) {
  const raw = JSON.stringify({ title: "Trip", dailyPlans: [{ day: 1, activities: stops.map((stop) => ({ time: "9:00 AM", ...stop })) }] });
  return parseAndSanitizeItinerary(raw, "openai", spots).dailyPlans[0].activities.map((stop: { spotId?: string }) => stop.spotId);
}

describe("candidate numbers in the trip prompt", () => {
  it("numbers the candidates of all cities in one range and returns each real id", () => {
    const lines = [buildItinerarySpotContext(seoul), buildItinerarySpotContext(busan, seoul.length)].join("\n").split("\n");
    const shown = lines.map((line) => JSON.parse(line) as { spotId: number; name: string });
    expect(shown.map(({ spotId }) => spotId)).toEqual([1, 2, 3, 4]);
    expect(idsAfter(shown.map(({ spotId, name }) => ({ spotId, name })))).toEqual(["id-a", "id-b", "id-c", "id-d"]);
  });

  it("follows the name when the number belongs to another candidate", () => {
    expect(idsAfter([{ spotId: 1, name: "Jagalchi Market" }])).toEqual(["id-c"]);
  });

  it("keeps a real id, reads a number in text, and drops a number outside the list", () => {
    expect(idsAfter([
      { spotId: "id-b", name: "Seongsu Roastery" }, { spotId: "4", name: "Huinnyeoul" }, { spotId: 99, name: "Somewhere Else" },
      { spotId: 0, name: "Nowhere Cafe" }, { spotId: 1.5, name: "Half Place" }, { name: "Mangwon Market" },
    ])).toEqual(["id-b", "id-d", undefined, undefined, undefined, "id-a"]);
  });

  it("names the chosen place by its number, and leaves the line out when the model cannot see it", () => {
    expect(pinnedPromptLine(all, "id-c")).toContain("spotId 3;");
    expect(pinnedPromptLine(all, "id-missing")).toBe("");
    expect(pinnedPromptLine(all, undefined)).toBe("");
    const many = Array.from({ length: 31 }, (_, index) => spot(`id-${index}`, `Place ${index}`));
    expect(pinnedPromptLine(many, "id-29")).toContain("spotId 30;");
    expect(pinnedPromptLine(many, "id-30")).toBe("");
  });
});

describe("free one-day answer", () => {
  const summary = {
    title: "Seoul food walk", subtitle: "Markets and coffee", localScore: 8,
    estimatedCost: "$20", highlights: ["Market", "Coffee", "Snacks"],
  };
  const full = {
    ...summary, city: "Seoul", days: 1,
    insights: [{ label: "Getting around", text: "Take the subway.", kind: "transport" }],
    dailyPlans: [{ day: 1, theme: "Food", activities: [
      { spotId: 1, name: "Mangwon Market", time: "09:00 AM", type: "morning", duration: "1 hour", cost: "$10" },
      { spotId: 2, name: "Seongsu Roastery", time: "01:00 PM", type: "afternoon", duration: "30 min", cost: "$5" },
    ] }],
  };
  const compact = {
    ...summary, theme: "Food", insights: [["Getting around", "Take the subway.", "transport"]],
    stops: [
      [1, "Mangwon Market", "09:00 AM", "morning", "1 hour", "$10"],
      [2, "Seongsu Roastery", "01:00 PM", "afternoon", "30 min", "$5"],
    ],
  };
  const parse = (answer: unknown) => parseAndSanitizeItinerary(JSON.stringify(answer), "openai", seoul, "Seoul");

  it("restores every field before the existing name, number and tip checks", () => {
    const expected = parseAndSanitizeItinerary(JSON.stringify(full), "openai", seoul);
    expect(JSON.stringify(compact).length).toBeLessThan(JSON.stringify(full).length);
    expect(parse(compact)).toEqual(expected);
    expect(parse(full)).toEqual(expected);
    const slipped = structuredClone(compact);
    slipped.stops[0][0] = 2;
    expect(parse(slipped)).toEqual(expected);
    expect(() => parseAndSanitizeItinerary(JSON.stringify(compact), "openai", seoul)).toThrow();
  });

  it("rejects incomplete or misplaced fields, empty days and advice masquerading as a place", () => {
    expect(() => parse({ ...compact, stops: [] })).toThrow();
    expect(() => parse({ ...compact, stops: [compact.stops[0].slice(0, -1)] })).toThrow();
    expect(() => parse({ ...compact, insights: [["local", "Cash tip"]] })).toThrow();
    expect(() => parse({ ...compact, stops: [[1, "Local Tip", "09:00 AM", "morning", "1 hour", "$10"]] })).toThrow();
  });
});
