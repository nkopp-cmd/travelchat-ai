import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { groundCoveredDays, type ItineraryGroundingSpot } from "@/lib/itineraries/grounded-generation";

const root = process.cwd();

describe("itinerary address prompts", () => {
  it("gives every stop of a new itinerary the exact stored address, not one the model wrote", () => {
    const spots = ["Food", "Cafe", "Culture", "Outdoor"].map((category, index) => ({
      id: `s${index}`, name: { en: `Place ${index}` }, description: { en: `Place ${index} is a real local place.` },
      address: { en: `${index + 1} Mangwon-ro 1-gil, Mapo-gu, Seoul` }, category, subcategories: [],
      localley_score: 5, local_percentage: 85, photos: [`https://localley.io/images/spots/s${index}.jpg`],
      location: `POINT(${126.9 + index / 1000} 37.55)`, verified: true,
    })) as ItineraryGroundingSpot[];
    const [day] = groundCoveredDays([{
      day: 1, theme: "Mangwon",
      activities: spots.slice(0, 3).map(({ id }, index) => ({
        spotId: id, name: `Place ${index}`, time: ["9:00 AM", "1:00 PM", "7:00 PM"][index], address: "Seoul",
      })),
    }], spots, { days: 1, interests: [], localnessLevel: 3, pace: "moderate" });

    expect(day.activities?.length).toBeGreaterThanOrEqual(3);
    for (const { spotId, address } of day.activities ?? []) {
      expect(address).toBe((spots.find(({ id }) => id === spotId)?.address as { en: string }).en);
    }
    const prompt = readFileSync(join(root, "app/api/itineraries/generate/shared.ts"), "utf8");
    expect(prompt).toContain("Do NOT write an address, description, category or score");
  });

  it("asks itinerary revisions to preserve exact routable addresses", () => {
    const source = readFileSync(
      join(root, "app/api/itineraries/[id]/revise/route.ts"),
      "utf8",
    );

    expect(source).toContain("exact, routable addresses");
    expect(source).toContain("include lane/section/building details");
  });
});
