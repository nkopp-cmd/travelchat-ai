// A free plan lives only in this browser for 30 days. The signed-in empty states must lead back to it.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("@/components/ui/city-image", () => ({ CityImageAvatar: () => null }));

import { KeptTripCard } from "@/components/dashboard/kept-trip-card";
import { MobileDashboardContent } from "@/components/dashboard/mobile-dashboard-content";
import { OnboardingPanel } from "@/components/dashboard/onboarding-panel";
import { GENERATED_PREVIEW_KEY, storeGeneratedPreview } from "@/lib/trips/generated-preview";

const HOUR = 3_600_000;
const plan = { title: "Tokyo like a local", city: "Tokyo", days: 3, dailyPlans: [{ day: 1, activities: [{ name: "Stop 1" }] }] };

afterEach(() => localStorage.clear());

describe("KeptTripCard", () => {
  it.each([["phone dashboard", <MobileDashboardContent key="m" itineraries={[]} />], ["desktop first screen", <OnboardingPanel key="d" />]])(
    "the %s leads with the kept plan", (_name, screenUnderTest) => {
      storeGeneratedPreview(localStorage, plan, Date.now() - 25 * HOUR);
      const { container } = render(screenUnderTest);
      expect(container.querySelector("a")?.getAttribute("href")).toBe("/itineraries/preview");
      expect(screen.getByTestId("kept-trip-card").textContent).toContain(
        "Open your plan: Tokyo like a localTokyo, 3 days. Not saved. In this browser until ");
    });

  it("renders nothing without a plan, with a broken one and after 30 days", () => {
    expect(render(<KeptTripCard />).container.innerHTML).toBe("");
    localStorage.setItem(GENERATED_PREVIEW_KEY, "{not json");
    expect(render(<KeptTripCard />).container.innerHTML).toBe("");
    storeGeneratedPreview(localStorage, plan, Date.now() - 30 * 24 * HOUR);
    expect(render(<KeptTripCard />).container.innerHTML).toBe("");
  });

  it("shows the original local expiry, even on the last day", () => {
    const createdAt = Date.now() - 719 * HOUR;
    storeGeneratedPreview(localStorage, plan, createdAt);
    render(<KeptTripCard />);
    const expiry = new Date(createdAt + 720 * HOUR).toLocaleString("en-US", {
      month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
    });
    expect(screen.getByTestId("kept-trip-card").textContent).toContain("until " + expiry);
  });
});
