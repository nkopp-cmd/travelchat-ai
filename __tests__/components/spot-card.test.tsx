import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SpotCard } from "@/components/spots/spot-card";
import { LocalleyScale, type Spot } from "@/types";
import { trackSpotEvent } from "@/lib/spot-analytics";
import { SpotEventLink } from "@/components/spots/spot-event-link";
import { listen } from "@/components/spots/spot-card-events";
import { HANDOFF_KEY, cleanHandoffName } from "@/lib/trips/spot-handoff";

vi.mock("@/lib/spot-analytics", () => ({ trackSpotEvent: vi.fn() }));

vi.mock("@/components/spots/save-spot-button", () => ({ SaveSpotButton: () => <button type="button">Save spot</button> }));

const baseSpot: Spot = {
  id: "spot_ladrio", name: "A very long source-backed place name that must stay readable",
  description: "A tiny kissaten stop for a quiet coffee break. The source also describes its historic interior and evening service.",
  location: { lat: 35.69512, lng: 139.75846, address: "1-chome-3-3 Kanda Jinbocho, Chiyoda City, Tokyo" },
  cityName: "Tokyo", areaName: "Kanda Jinbocho", citySlug: "tokyo", category: "Cafe", subcategories: ["Coffee"],
  localleyScore: LocalleyScale.HIDDEN_GEM, localPercentage: 88, bestTime: "Late afternoon",
  photos: [], googlePlaceId: "ChIJ-ladrio", tips: [], verified: true, trending: true,
};

describe("SpotCard", () => {
  beforeEach(() => {
    vi.mocked(trackSpotEvent).mockClear();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ status: "unavailable", photos: [] }) }));
  });
  afterEach(() => vi.unstubAllGlobals());
  it.each([false, true])("keeps full names and source-backed geography in both layouts (compact %s)", compact => {
    render(<SpotCard spot={baseSpot} compact={compact} />);
    expect(screen.getByRole("heading", { name: baseSpot.name }).textContent).toBe(baseSpot.name);
    expect(screen.getByText("Kanda Jinbocho, Tokyo · Cafe")).toBeTruthy();
    expect(screen.queryByText(baseSpot.location.address)).toBeNull();
    expect(screen.queryByText("Place matched")).toBeNull();
    expect(screen.queryByText("5/6")).toBeNull();
  });
  it("expands the original description and explains verification without inventing an endorsement", () => {
    render(<SpotCard spot={baseSpot} />);
    // Native toggles: the full text is server HTML inside a closed <details>, so the card needs no hydration.
    const more = screen.getByText("More").closest("summary")!;
    expect(more.textContent).toBe(`MoreLess about ${baseSpot.name}`);
    const why = screen.getByText(baseSpot.description).closest("details")!;
    expect(why.open).toBe(false);
    fireEvent.click(more);
    expect(why.open).toBe(true);
    const verified = screen.getByText("Verified place").closest("details")!;
    expect(verified.open).toBe(false);
    expect(verified.textContent).toMatch(/Check current hours and access/);
    fireEvent.click(screen.getByText("Verified place"));
    expect(verified.open).toBe(true);
  });
  it("keeps Markdown source links out of the card text", () => {
    const spot = { ...baseSpot, description: "Korean beef barbecue near Dosan Park. Order the sirloin. [Venue guide](https://www.diningcode.com/profile.php?rid=x) [Visit Seoul](https://english.visitseoul.net/r/1)" };
    const { container } = render(<SpotCard spot={spot} />);
    expect(container.textContent).not.toMatch(/\]\(https?:|Venue guide|Visit Seoul/);
    expect(screen.getByText("Korean beef barbecue near Dosan Park. Order the sirloin.")).toBeTruthy();
  });
  it("carries the selected spot and real city to planning, with a separate detail action", () => {
    render(<SpotCard spot={baseSpot} />);
    const href = screen.getByRole("link", { name: `Add to trip: ${baseSpot.name}` }).getAttribute("href");
    expect(new URL(href!, "https://localley.io").searchParams.get("spot")).toBe(baseSpot.id);
    expect(new URL(href!, "https://localley.io").searchParams.get("city")).toBe("Tokyo");
    expect(screen.getByRole("link", { name: `Details: ${baseSpot.name}` }).getAttribute("href")).toBe(`/spots/${baseSpot.id}`);
  });
  it("does not disguise missing photography or invent missing geography", async () => {
    render(<SpotCard spot={{...baseSpot, id:"missing", googlePlaceId:null, verified:false, cityName:undefined, areaName:undefined, citySlug:undefined}} />);
    await waitFor(() => expect(screen.getByTestId("photo-placeholder").dataset.state).toBe("unavailable"));
    expect(screen.queryByText("Verified place")).toBeNull();
    expect(screen.queryByText(/Location confirmed|Area photo|Unknown city/)).toBeNull();
    expect(screen.getByText("Cafe", {selector:"p"})).toBeTruthy();
  });
  it("identifies community suggestions without implying verification", () => {
    render(<SpotCard spot={{...baseSpot, verified:false, communitySubmitted:true}} />);
    expect(screen.getByLabelText("Community submitted spot")).toBeTruthy();
    expect(screen.queryByText("Verified place")).toBeNull();
  });
  it("reports a card view only once after at least half enters view", () => {
    let notify: IntersectionObserverCallback;
    const disconnect = vi.fn(), unobserve = vi.fn();
    vi.stubGlobal("IntersectionObserver", class {
      constructor(callback: IntersectionObserverCallback) { notify = callback; }
      observe() {} unobserve = unobserve; disconnect = disconnect;
    });
    render(<SpotCard spot={baseSpot} />);
    const stop = listen(vi.fn());
    const target = screen.getByTestId("spot-card");
    const intersect = (ratio: number) => act(() => notify([{ target, isIntersecting: true, intersectionRatio: ratio } as unknown as IntersectionObserverEntry], {} as IntersectionObserver));
    intersect(0.49); expect(trackSpotEvent).not.toHaveBeenCalled();
    intersect(0.5);
    expect(trackSpotEvent).toHaveBeenCalledExactlyOnceWith("card_view", baseSpot.id);
    expect(unobserve).toHaveBeenCalledWith(target);
    stop(); expect(disconnect).toHaveBeenCalled();
  });
  it("does not count a late view after the card unmounts", () => {
    let notify: IntersectionObserverCallback;
    vi.stubGlobal("IntersectionObserver", class {
      constructor(callback: IntersectionObserverCallback) { notify = callback; }
      observe() {} unobserve() {} disconnect() {}
    });
    const { unmount } = render(<SpotCard spot={baseSpot} />);
    const stop = listen(vi.fn());
    const target = screen.getByTestId("spot-card"); unmount();
    act(() => notify([{ target, isIntersecting: true, intersectionRatio: 1 } as unknown as IntersectionObserverEntry], {} as IntersectionObserver));
    expect(trackSpotEvent).not.toHaveBeenCalled();
    stop();
  });
  it("tracks card link clicks and navigates in the app; modified clicks keep the browser default", () => {
    render(<SpotCard spot={baseSpot} />);
    const navigate = vi.fn();
    const stop = listen(navigate);
    const details = screen.getByRole("link", { name: `Details: ${baseSpot.name}` });
    fireEvent.click(details);
    expect(trackSpotEvent).toHaveBeenCalledExactlyOnceWith("open_detail", baseSpot.id);
    expect(navigate).toHaveBeenCalledExactlyOnceWith(`/spots/${baseSpot.id}`);
    fireEvent.click(screen.getByRole("link", { name: `Add to trip: ${baseSpot.name}` }), { metaKey: true });
    expect(trackSpotEvent).toHaveBeenLastCalledWith("add_to_trip", baseSpot.id);
    expect(navigate).toHaveBeenCalledTimes(1);
    stop();
    fireEvent.click(details);
    expect(navigate).toHaveBeenCalledTimes(1);
  });
  it("a plain click on the card plan link names the spot for the planner; a modified or cancelled click does not (push HN1)", () => {
    sessionStorage.clear();
    render(<SpotCard spot={baseSpot} />);
    const stop = listen(vi.fn());
    const add = screen.getByRole("link", { name: `Add to trip: ${baseSpot.name}` });
    fireEvent.click(add, { metaKey: true });
    expect(sessionStorage.getItem(HANDOFF_KEY)).toBeNull();
    const cancel = (event: MouseEvent) => event.preventDefault();
    add.addEventListener("click", cancel);
    fireEvent.click(add);
    expect(sessionStorage.getItem(HANDOFF_KEY)).toBeNull();
    add.removeEventListener("click", cancel);
    fireEvent.click(screen.getByRole("link", { name: `Details: ${baseSpot.name}` }));
    expect(sessionStorage.getItem(HANDOFF_KEY)).toBeNull();
    fireEvent.click(add);
    expect(JSON.parse(sessionStorage.getItem(HANDOFF_KEY)!)).toEqual({ id: baseSpot.id, name: cleanHandoffName(baseSpot.name) });
    stop();
  });
  it.each(["add_to_trip", "open_detail", "directions"] as const)("reports a real %s link action", event => {
    render(<div onClick={click => click.preventDefault()}><SpotEventLink spotId={baseSpot.id} event={event} href="/spots/example">Open fixture</SpotEventLink></div>);
    fireEvent.click(screen.getByRole("link", { name: "Open fixture" }));
    expect(trackSpotEvent).toHaveBeenCalledExactlyOnceWith(event, baseSpot.id);
  });
});

// Push BZ1/BZ2: a city list renders 68 cards and every byte of a card goes out twice (HTML + RSC payload).
describe("SpotCard byte budget", () => {
  beforeEach(() => vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ status: "unavailable", photos: [] }) })));
  afterEach(() => vi.unstubAllGlobals());
  it("styles the CTA links with the short spot-cta classes, not the buttonVariants utility string", () => {
    render(<SpotCard spot={baseSpot} />);
    const add = screen.getByRole("link", { name: `Add to trip: ${baseSpot.name}` });
    const details = screen.getByRole("link", { name: `Details: ${baseSpot.name}` });
    expect(add.className).toBe("spot-cta spot-cta-primary");
    expect(details.className).toBe("spot-cta spot-cta-secondary");
  });
  it("keeps a full card under 5 KB of HTML", () => {
    const { container } = render(<SpotCard spot={{ ...baseSpot, description: `${baseSpot.description} ${"More source text. ".repeat(20)}` }} />);
    expect(container.innerHTML).not.toMatch(/\[&_svg\]|aria-invalid:ring/);
    expect(container.innerHTML.length).toBeLessThanOrEqual(5_000);
  });
  it("styles the card shell, chip, title, why text and toggles with short spot-card classes", () => {
    const { container } = render(<SpotCard spot={{ ...baseSpot, description: `${baseSpot.description} ${"More source text. ".repeat(20)}` }} />);
    const card = screen.getByTestId("spot-card");
    expect(card.className).toBe("spot-card spot-card-list");
    expect(card.dataset.slot).toBe("card");
    expect(screen.getByTestId("spot-category-chip").className).toBe("spot-card-chip");
    expect(screen.getByTestId("spot-card-title").className).toBe("spot-card-title");
    expect(container.querySelector("[data-spot-card-why]")?.className).toBe("spot-card-why");
    expect(container.querySelector("summary")?.className).toBe("spot-toggle text-sm text-primary");
    expect(container.innerHTML).not.toMatch(/data-spot-view=list|webkit-details-marker|has\(details/);
    expect(container.innerHTML.length).toBeLessThanOrEqual(3_500);
  });
  it("uses the compact list grid class for compact cards", () => {
    render(<SpotCard spot={baseSpot} compact />);
    expect(screen.getByTestId("spot-card").className).toBe("spot-card spot-card-compact");
  });
});
