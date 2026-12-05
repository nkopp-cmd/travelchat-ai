import { fireEvent, render, screen, within } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlannerCity } from "@/lib/cities-catalog";

// Money path (push AD2): "Add to trip" on a spot opens /itineraries/new?spot=<id>; the generate body must carry that
// spotId so the route pins the spot (AD1). Without ?spot= the body has no spotId.
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }) }));
vi.mock("next/image", () => ({ default: (props: { alt: string }) => <span>{props.alt}</span> }));
vi.mock("@/lib/funnel-analytics", () => ({ trackFunnelStep: vi.fn(), funnelSource: () => "direct", clientNavLanding: () => "" }));
import { NewItineraryClient } from "@/app/itineraries/new/planner-client";
import { getQuickStartLabel } from "@/components/itineraries/wizard";
import { SPOT_QUICK_START_OFFER, QUICK_START_OFFER } from "@/lib/offer-copy";

const cities = [
  { slug: "seoul", name: "Seoul", emoji: "*", vibe: "Seoul vibe", spotCount: 386, status: "recommended" },
  { slug: "tokyo", name: "Tokyo", emoji: "*", vibe: "Tokyo vibe", spotCount: 429, status: "recommended" },
] as unknown as PlannerCity[];
const SPOT_ID = "0022dc9c-5f13-41fd-9940-38a190795704";

function stubGenerate() {
  const fetcher = vi.fn(async () => new Promise<Response>(() => {}));
  vi.stubGlobal("fetch", fetcher);
  return () => fetcher.mock.calls
    .filter((call) => String((call as unknown[])[0]).includes("/api/itineraries/generate"))
    .map((call) => JSON.parse(String(((call as unknown[])[1] as RequestInit).body)));
}

async function generateFrom(search: string) {
  window.history.replaceState(null, "", `/itineraries/new${search}`);
  const bodies = stubGenerate();
  render(<NewItineraryClient initialCities={cities} />);
  fireEvent.click(await screen.findByRole("button", { name: /Seoul/ }));
  fireEvent.click(screen.getByRole("button", { name: getQuickStartLabel(3) }));
  return bodies();
}

describe("planner ?spot= reaches the generate body (push AD2)", () => {
  beforeEach(() => { localStorage.clear(); Element.prototype.scrollTo = () => {}; });
  afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); window.history.replaceState(null, "", "/"); });

  it("enables city choice after hydration and accepts the first click", () => {
    window.history.replaceState(null, "", "/itineraries/new");
    const planner = <NewItineraryClient initialCities={cities} />;
    const container = document.createElement("div");
    document.body.append(container);
    container.innerHTML = renderToString(planner);
    const controls = within(container);
    const seoul = controls.getByRole("button", { name: /Seoul/ });

    expect(seoul.matches(":disabled")).toBe(true);
    expect(seoul.getAttribute("aria-pressed")).toBe("false");

    render(planner, { container, hydrate: true });
    expect(seoul.matches(":disabled")).toBe(false);
    fireEvent.click(seoul);
    expect(seoul.getAttribute("aria-pressed")).toBe("true");
    expect(controls.getByRole("button", { name: getQuickStartLabel(3) }).matches(":disabled")).toBe(false);
  });

  it("sends the chosen spotId from ?spot=", async () => {
    const bodies = await generateFrom(`?spot=${SPOT_ID}`);
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toMatchObject({ city: "Seoul", spotId: SPOT_ID });
  });

  it("sends no spotId without ?spot= or with an invalid one", async () => {
    for (const search of ["", "?spot=not-a-uuid"]) {
      const bodies = await generateFrom(search);
      expect(bodies).toHaveLength(1);
      expect(bodies[0]).toMatchObject({ city: "Seoul" });
      expect(bodies[0]).not.toHaveProperty("spotId");
      document.body.innerHTML = "";
      vi.unstubAllGlobals();
    }
  });

  // Push AJ1: the spot page link carries ?city=; one tap must build the plan (no 4-step form).
  it("spot link with ?city= builds the plan in one tap and names the spot in the offer", async () => {
    window.history.replaceState(null, "", `/itineraries/new?spot=${SPOT_ID}&city=Tokyo`);
    const bodies = stubGenerate();
    render(<NewItineraryClient initialCities={cities} />);
    expect(await screen.findByText(SPOT_QUICK_START_OFFER)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Tokyo/, pressed: true }));
    fireEvent.click(screen.getByRole("button", { name: getQuickStartLabel(3) }));
    expect(bodies()).toHaveLength(1);
    expect(bodies()[0]).toMatchObject({ city: "Tokyo", spotId: SPOT_ID });
  });

  it("drops the spot offer and request ID when the traveler changes cities", async () => {
    window.history.replaceState(null, "", `/itineraries/new?spot=${SPOT_ID}&city=Tokyo`);
    const bodies = stubGenerate();
    render(<NewItineraryClient initialCities={cities} />);
    expect(await screen.findByText(SPOT_QUICK_START_OFFER)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Seoul/ }));

    expect(screen.queryByText(SPOT_QUICK_START_OFFER)).toBeNull();
    expect(screen.getByText(QUICK_START_OFFER)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: getQuickStartLabel(3) }));
    expect(bodies()).toHaveLength(1);
    expect(bodies()[0]).toMatchObject({ city: "Seoul" });
    expect(bodies()[0]).not.toHaveProperty("spotId");
  });

  it("drops the pinned spot before choosing a replacement for an unavailable city", async () => {
    window.history.replaceState(null, "", `/itineraries/new?spot=${SPOT_ID}&city=Unavailable+Town`);
    const bodies = stubGenerate();
    render(<NewItineraryClient initialCities={cities} />);
    expect(await screen.findByText(/cannot plan Unavailable Town/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Seoul/ }));

    expect(screen.getByText(QUICK_START_OFFER)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: getQuickStartLabel(3) }));
    expect(bodies()).toHaveLength(1);
    expect(bodies()[0]).toMatchObject({ city: "Seoul" });
    expect(bodies()[0]).not.toHaveProperty("spotId");
  });

  it("a plain ?city= link also offers the one-tap plan with the generic offer line", async () => {
    window.history.replaceState(null, "", "/itineraries/new?city=Tokyo");
    const bodies = stubGenerate();
    render(<NewItineraryClient initialCities={cities} />);
    expect(await screen.findByText(QUICK_START_OFFER)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: getQuickStartLabel(3) }));
    expect(bodies()[0]).toMatchObject({ city: "Tokyo" });
    expect(bodies()[0]).not.toHaveProperty("spotId");
  });
});
