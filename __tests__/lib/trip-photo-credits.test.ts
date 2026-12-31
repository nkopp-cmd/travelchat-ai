import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { TripPhotoCredits } from "@/components/itinerary/trip-photo-credits";
import { buildItineraryDisplayPayload } from "@/lib/itineraries/display-payload";
import { sanitizeGeneratedDailyPlans } from "@/lib/itineraries/normalize-daily-plans";
import { licenceUrl, tripPhotoCredits } from "@/lib/itineraries/photo-credits";

const page = "https://commons.wikimedia.org/wiki/File:Gate.jpg";
const trip = (photoCredits: unknown) => [
  { day: 1, theme: "Old town", photoCredits, activities: [{ name: "East Gate", description: "A gate.", address: "1 Gate Road", category: "attraction" }] },
];
const html = (plans: unknown) => renderToStaticMarkup(createElement(TripPhotoCredits, { credits: tripPhotoCredits(plans) }));

describe("trip photo credits", () => {
  it("survives saving and display, and shows author, licence link, source page and the map credit", () => {
    const saved = JSON.stringify(sanitizeGeneratedDailyPlans(trip([{ author: "Ann & Bo", licence: "CC BY-SA 4.0", page, place: "East Gate" }])));
    const out = html(buildItineraryDisplayPayload(saved).dailyPlans);
    expect(out).toContain("Photo and map credits</summary>");
    expect(out).toContain("East Gate: Ann &amp; Bo");
    expect(out).toContain('href="https://creativecommons.org/licenses/by-sa/4.0/"');
    expect(out).toContain(`href="${page}"`);
    expect(out).toContain("© OpenStreetMap contributors");
  });

  it("shows nothing on a trip without credits", () => {
    for (const plans of [trip(undefined), trip([]), trip("x"), trip([null, { author: "A" }]), [], null]) expect(html(plans)).toBe("");
  });

  it("takes no unsafe link or markup from a saved trip", () => {
    const out = html(trip([{ author: "<script>x</script>", licence: "CC0", page: "javascript:alert(1)", licenceUrl: "https://bad.example" }]));
    expect(out).not.toMatch(/<script|javascript:|bad\.example/);
    expect(tripPhotoCredits(trip([{ author: "A", licence: "CC0", page: "http://a.example/" }]))[0].page).toBeNull();
  });

  it("lists a photo once and caps the list", () => {
    const one = { author: "A", licence: "CC BY 2.0", page };
    expect(tripPhotoCredits(trip([one, one]))).toHaveLength(1);
    expect(tripPhotoCredits(trip(Array.from({ length: 90 }, (_, i) => ({ ...one, page: `${page}?${i}` }))))).toHaveLength(40);
  });

  it("links the terms of the known licences only", () => {
    expect(licenceUrl("CC BY 2.0")).toBe("https://creativecommons.org/licenses/by/2.0/");
    expect(licenceUrl("CC BY-SA")).toBe("https://creativecommons.org/licenses/");
    expect(licenceUrl("Public domain")).toBe("https://creativecommons.org/publicdomain/mark/1.0/");
    expect(licenceUrl("KOGL Type 1")).toBe("https://www.kogl.or.kr/info/licenseType1.do");
    expect(licenceUrl("Localley")).toBeNull();
  });
});
