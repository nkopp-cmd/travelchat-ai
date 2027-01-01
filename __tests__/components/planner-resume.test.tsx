import { render, screen, waitFor } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { savePlannerDraft, PLANNER_DRAFT_TTL } from "@/lib/trips/planner-draft";
import type { WizardData } from "@/components/itineraries/wizard/wizard-context";

const state = vi.hoisted(() => ({ query: "", releaseTemplates: undefined as (() => void) | undefined }));
vi.mock("@/lib/funnel-analytics", () => ({ trackFunnelStep: vi.fn(), funnelSource: () => "direct", clientNavLanding: () => "" }));
vi.mock("@/components/itineraries/wizard", () => ({
  ItineraryWizard: (props: unknown) => <pre data-testid="wizard-inputs">{JSON.stringify(props)}</pre>,
}));
vi.mock("@/lib/templates", async (importOriginal) => {
  await new Promise<void>((resolve) => { state.releaseTemplates = resolve; });
  return importOriginal();
});
import { NewItineraryClient } from "@/app/itineraries/new/planner-client";

// The planner reads its query from the browser URL (server HTML is the plain planner).
function NewItineraryPage() {
  window.history.replaceState(null, "", `/itineraries/new${state.query ? `?${state.query}` : ""}`);
  return <NewItineraryClient initialCities={null} />;
}

const saved: WizardData = {
  city: "Seoul", selectedSpotId: "0041a575-c6fd-4a7e-b9c3-56cc50e201d6", startDate: "2026-12-30", days: 3, budget: "moderate", interests: ["Food & Dining"],
  localnessLevel: 4, pace: "relaxed", groupType: "friends", tripMode: "single",
  citySlugs: [], cityNameBySlug: {},
};
const props = () => JSON.parse(screen.getByTestId("wizard-inputs").textContent!);

describe("explicit planner resume", () => {
  beforeEach(() => { state.query = ""; localStorage.clear(); });
  afterEach(() => { vi.restoreAllMocks(); localStorage.clear(); });
  it("saves a draft when the wizard knows every listed city name (live: 24 cities) and keeps only chosen stops", () => {
    const names = Object.fromEntries(Array.from({ length: 24 }, (_, i) => [`city-${i}`, `City ${i}`]));
    savePlannerDraft(localStorage, { ...saved, cityNameBySlug: names });
    expect(JSON.parse(localStorage.getItem("localley:planner-inputs:v1")!).data.cityNameBySlug).toEqual({});
    savePlannerDraft(localStorage, { ...saved, tripMode: "multi", citySlugs: ["city-1", "city-2"], cityNameBySlug: names });
    expect(JSON.parse(localStorage.getItem("localley:planner-inputs:v1")!).data.cityNameBySlug).toEqual({ "city-1": "City 1", "city-2": "City 2" });
  });
  it("keeps a card's canonical spot reference when starting a new plan", () => {
    state.query = "city=Seoul&spot=0041A575-C6FD-4A7E-B9C3-56CC50E201D6";
    render(<NewItineraryPage />);
    expect(props()).toEqual({ initialData: { city: "Seoul", selectedSpotId: saved.selectedSpotId }, initialStep: 0, initialCities: null });
  });
  it("resolves a city slug for the quick start with a supplied duration", () => {
    window.history.replaceState(null, "", "/itineraries/new?city=ho-chi-minh&days=2");
    const initialCities = [{ slug: "ho-chi-minh", name: "Ho Chi Minh City", emoji: "*", spotCount: 51, status: "available" as const }];
    render(<NewItineraryClient initialCities={initialCities} />);
    expect(props()).toMatchObject({ initialData: { city: "Ho Chi Minh City", days: 2 }, initialStep: 0 });
  });
  it.each(["days=2", "city=NoSuchCity&days=2"])("keeps the picker first for %s", (query) => {
    window.history.replaceState(null, "", `/itineraries/new?${query}`);
    const initialCities = [{ slug: "seoul", name: "Seoul", emoji: "*", spotCount: 100, status: "available" as const }];
    render(<NewItineraryClient initialCities={initialCities} />);
    expect(props()).toMatchObject({ initialData: { days: 2 }, initialStep: 0 });
    expect(props().initialData.city).toBe(query.startsWith("city=") ? "NoSuchCity" : undefined);
  });
  it("uses the picker to verify a new city when the server catalog is unavailable", () => {
    state.query = "city=Seoul&days=2";
    render(<NewItineraryPage />);
    expect(props()).toMatchObject({ initialData: { city: "Seoul", days: 2 }, initialStep: 0 });
  });
  it("keeps the picker in place while loading template defaults", async () => {
    state.query = "template=weekend-getaway&city=Kyoto";
    render(<NewItineraryPage />);
    const picker = screen.getByTestId("wizard-inputs");
    expect(props()).toMatchObject({ initialData: {}, initialStep: 0 });
    expect(picker.closest("[inert]")).not.toBeNull();
    expect(picker.closest('[aria-busy="true"]')).not.toBeNull();

    await waitFor(() => expect(state.releaseTemplates).toBeDefined());
    state.releaseTemplates?.();

    await waitFor(() => expect(props()).toMatchObject({
      initialData: { city: "Kyoto", days: 2, pace: "relaxed", templateName: "Weekend Getaway" },
      initialStep: 0,
    }));
    expect(screen.getByTestId("wizard-inputs").closest("[inert], [aria-busy]")).toBeNull();
  });
  it("ignores a malformed spot reference without importing it into inputs", () => {
    state.query = "city=Seoul&spot=..%2Fprivate";
    render(<NewItineraryPage />);
    expect(props()).toEqual({ initialData: { city: "Seoul" }, initialStep: 0, initialCities: null });
  });
  it("restores all saved inputs only on an explicit same-origin resume", () => {
    savePlannerDraft(localStorage, saved);
    state.query = "resume=1";
    render(<NewItineraryPage />);
    expect(props()).toEqual({ initialData: saved, initialStep: 3, initialCities: null });
    expect(screen.getByRole("status").textContent).toContain("inputs are restored");
  });
  it("starts fresh when resume was not requested", () => {
    savePlannerDraft(localStorage, saved);
    render(<NewItineraryPage />);
    expect(props()).toEqual({ initialData: {}, initialStep: 0, initialCities: null });
    expect(screen.queryByRole("status")).toBeNull();
  });
  it("uses explicit URL edits without changing the saved inputs", () => {
    savePlannerDraft(localStorage, saved);
    state.query = "resume=1&city=Tokyo&days=2&group=couple";
    render(<NewItineraryPage />);
    expect(props().initialData).toMatchObject({ city: "Tokyo", days: 2, groupType: "couple", interests: saved.interests });
  });
  it("drops an unknown ?group= value that the generate schema would reject with 400 (push AO1)", () => {
    state.query = "city=Seoul&group=bachelor-party";
    render(<NewItineraryPage />);
    expect(props().initialData).toEqual({ city: "Seoul" });
  });
  it("does not restore an expired plan", () => {
    savePlannerDraft(localStorage, saved, Date.now() - PLANNER_DRAFT_TTL);
    state.query = "resume=1";
    render(<NewItineraryPage />);
    expect(props().initialData).toEqual({});
    expect(screen.getByRole("status").textContent).toContain("Start a new plan");
  });
  it("keeps local inputs out of the server-rendered page", () => {
    savePlannerDraft(localStorage, saved);
    state.query = "resume=1";
    const html = renderToString(<NewItineraryPage />);
    expect(html).not.toContain("Food &amp; Dining");
    expect(html).not.toContain("Seoul");
    expect(html).not.toContain(saved.selectedSpotId);
  });
});
