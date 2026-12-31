// A free plan lives only in this browser for 24 hours. The signed-in empty states must lead back to it.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("@/components/ui/city-image", () => ({ CityImageAvatar: () => null }));

import { KeptTripCard, keptTripTimeLeft } from "@/components/dashboard/kept-trip-card";
import { MobileDashboardContent } from "@/components/dashboard/mobile-dashboard-content";
import { OnboardingPanel } from "@/components/dashboard/onboarding-panel";
import { GENERATED_PREVIEW_KEY, storeGeneratedPreview } from "@/lib/trips/generated-preview";

const HOUR = 3_600_000;
const plan = { title: "Tokyo like a local", city: "Tokyo", days: 3, dailyPlans: [{ day: 1, activities: [{ name: "Stop 1" }] }] };

afterEach(() => localStorage.clear());

describe("KeptTripCard", () => {
  it.each([["phone dashboard", <MobileDashboardContent key="m" itineraries={[]} />], ["desktop first screen", <OnboardingPanel key="d" />]])(
    "the %s leads with the kept plan", (_name, screenUnderTest) => {
      storeGeneratedPreview(localStorage, plan, Date.now() - 3.5 * HOUR);
      const { container } = render(screenUnderTest);
      expect(container.querySelector("a")?.getAttribute("href")).toBe("/itineraries/preview");
      expect(screen.getByTestId("kept-trip-card").textContent).toBe(
        "Open your plan: Tokyo like a localTokyo, 3 days. Not saved yet, kept in this browser for 20 more hours.");
    });

  it("renders nothing without a plan, with a broken one and after 24 hours", () => {
    expect(render(<KeptTripCard />).container.innerHTML).toBe("");
    localStorage.setItem(GENERATED_PREVIEW_KEY, "{not json");
    expect(render(<KeptTripCard />).container.innerHTML).toBe("");
    storeGeneratedPreview(localStorage, plan, Date.now() - 24 * HOUR);
    expect(render(<KeptTripCard />).container.innerHTML).toBe("");
  });

  it("never promises more time than is left", () => {
    expect(keptTripTimeLeft(0, 0)).toBe("24 more hours");
    expect(keptTripTimeLeft(0, 22.5 * HOUR)).toBe("1 more hour");
    expect(keptTripTimeLeft(0, 23.5 * HOUR)).toBe("less than an hour");
  });
});
