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
