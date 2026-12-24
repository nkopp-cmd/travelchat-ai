import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ConciergeCta } from "@/components/concierge/concierge-cta";
import { SEOUL_BOOK_VENUES, takesTableBookings, venueForSpot } from "@/lib/seoul-book/venues";

describe("B8: Seoul spot pages link the booking checker", () => {
  it("a spot that is a checked venue leads with its booking answer", () => {
    const venue = SEOUL_BOOK_VENUES.find((v) => v.spotId)!;
    expect(venueForSpot(venue.spotId)).toBe(venue);
    render(<ConciergeCta venue={venue.nameEn} spotId={venue.spotId!} />);
    const answer = screen.getByTestId("spot-book-answer");
    expect(answer.getAttribute("href")).toBe(`/seoul/book/${venue.slug}`);
    expect(answer.textContent).toContain(`How to book ${venue.nameEn}`);
    // The paid booking card only shows where a table can be booked.
    expect(screen.queryByTestId("concierge-cta") !== null).toBe(takesTableBookings(venue));
    expect(screen.queryByTestId("spot-book-checker")).toBeNull();
  });

  it("any other Seoul table spot keeps the concierge card and adds one checker line", () => {
    expect(venueForSpot("not-a-venue")).toBeNull();
    expect(venueForSpot(undefined)).toBeNull();
    render(<ConciergeCta venue="Some Bistro" spotId="not-a-venue" />);
    expect(screen.queryByTestId("spot-book-answer")).toBeNull();
    expect(screen.getByTestId("concierge-cta").getAttribute("href")).toBe("/seoul/reservations?venue=Some%20Bistro");
    const line = screen.getByTestId("spot-book-checker");
    expect(line.querySelector("a")?.getAttribute("href")).toBe("/seoul/book");
    expect(line.textContent).toContain(`${SEOUL_BOOK_VENUES.length} restaurants`);
  });

  it("every spotId in venues.json is unique", () => {
    const ids = SEOUL_BOOK_VENUES.map((v) => v.spotId).filter(Boolean);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBeGreaterThanOrEqual(2);
  });
});
