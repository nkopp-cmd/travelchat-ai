import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { render, waitFor } from "@testing-library/react";

const auth = vi.hoisted(() => ({ state: { isLoaded: true, isSignedIn: false } }));
vi.mock("@/lib/auth/client", () => ({ useAuth: () => auth.state }));

import { SpotActivities, clearCitySearches, getSpotActivitiesCopy, gygSpotLinkCopy, pickSpotProduct } from "@/components/spots/spot-activities";

const viator = (productCode: string, title: string) => ({
  id: productCode, productCode, title, priceFrom: 40, currency: "USD", rating: 4.8, reviewCount: 300,
  viatorUrl: `https://www.viator.com/tours/Seoul/x/d973-${productCode}`,
});

describe("SpotActivities", () => {
  it("heading names the spot, never a city list", () => {
    expect(getSpotActivitiesCopy("Gwangjang Market").heading).toBe("Visit Gwangjang Market with a guide");
    expect(getSpotActivitiesCopy().heading).toBe("Visit this stop with a guide");
  });

  it("no booking heading names the spot as the tour seller, and heading and card title differ (Push SB1)", () => {
    for (const kind of ["spot", "food", "night", "outdoor", "shopping", "boat", "transport", "spa"] as const) {
      const copy = gygSpotLinkCopy(kind, "Three Kings Monument", "Chiang Mai");
      expect(copy.heading).not.toMatch(/\bwith Three Kings Monument\b/);
      expect(copy.heading).not.toBe(copy.title);
    }
  });

  it("picks one product that fits the spot, none for a free place", () => {
    const list = [viator("P1", "Gwangjang Market Night Food Tour"), viator("P2", "DMZ Day Trip")] as never[];
    expect(pickSpotProduct(list, { name: "Gwangjang Market", category: "Market" })?.productCode).toBe("P1");
    expect(pickSpotProduct(list, { name: "Seoul Forest", category: "Park" })).toBeNull();
  });
});

describe("SpotActivities requests", () => {
  afterEach(() => { clearCitySearches(); vi.unstubAllGlobals(); auth.state = { isLoaded: true, isSignedIn: false }; });

  it("makes no Viator request for signed-out visitors and renders nothing", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    auth.state = { isLoaded: true, isSignedIn: false };
    const { container } = render(<SpotActivities spotId="s1" city="Seoul" spotName="Gwangjang Market" />);
    await waitFor(() => expect(container.innerHTML).toBe(""));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("searches activities for signed-in users", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ success: true, data: { activities: [] } })));
    vi.stubGlobal("fetch", fetchMock);
    auth.state = { isLoaded: true, isSignedIn: true };
    render(<SpotActivities spotId="s1" city="Seoul" spotName="Gwangjang Market" category="Market" />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/viator/search", expect.objectContaining({ method: "POST" })));
  });

  it("renders one matched card for a signed-in user", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ success: true, data: { activities: [viator("P1", "Gwangjang Market Night Food Tour"), viator("P3", "Gwangjang Market Cooking Class")] } }))));
    auth.state = { isLoaded: true, isSignedIn: true };
    const { findAllByRole } = render(<SpotActivities spotId="s1" city="Seoul" spotName="Gwangjang Market" category="Market" />);
    const links = await findAllByRole("link");
    expect(new Set(links.map((l) => l.getAttribute("href"))).size).toBe(1);
  });

  it("shows the GetYourGuide link to signed-out visitors without a Viator request (DR1)", async () => {
    const fetchMock = vi.fn(async () => new Response("{}"));
    vi.stubGlobal("fetch", fetchMock);
    const url = "https://www.getyourguide.com/s/?q=Gyeongbokgung+Palace+Seoul&partner_id=AB12CDE&cmp=localley-spot";
    const { findByTestId } = render(<SpotActivities spotId="s1" city="Seoul" spotName="Gyeongbokgung Palace" category="Palace" gygLink={{ url, kind: "spot" }} />);
    const link = await findByTestId("spot-gyg-link");
    expect(link.getAttribute("href")).toBe(url);
    expect(link.getAttribute("rel")).toContain("sponsored");
    expect(link.getAttribute("data-placement")).toBe("spot");
    expect(fetchMock).not.toHaveBeenCalledWith("/api/viator/search", expect.anything());
    link.click();
    const body = JSON.parse((fetchMock.mock.calls.at(-1) as unknown as [string, RequestInit])[1].body as string);
    expect(body).toMatchObject({ partner: "getyourguide", trackingId: "getyourguide-s1-spot", eventType: "click" });
  });

  it("shows a city food-tour box on a food spot (GC2)", async () => {
    const fetchMock = vi.fn(async () => new Response("{}"));
    vi.stubGlobal("fetch", fetchMock);
    const url = "https://www.getyourguide.com/s/?q=Seoul+food+tour&partner_id=AB12CDE&cmp=localley-spot-food";
    const { findByTestId, getByText } = render(<SpotActivities spotId="s2" city="Seoul" spotName="Cafe Onion" category="Cafe" gygLink={{ url, kind: "food" }} />);
    const link = await findByTestId("spot-gyg-link");
    expect(link.getAttribute("href")).toBe(url);
    expect(getByText("Food tours in Seoul")).toBeTruthy();
    expect(getByText("Eat your way through Seoul")).toBeTruthy();
    link.click();
    const body = JSON.parse((fetchMock.mock.calls.at(-1) as unknown as [string, RequestInit])[1].body as string);
    expect(body).toMatchObject({ partner: "getyourguide", trackingId: "getyourguide-s2-spot", eventType: "click" });
  });

  it("shows a city nightlife box on a nightlife spot (GD2)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}")));
    const url = "https://www.getyourguide.com/s/?q=Seoul+nightlife+tour&partner_id=AB12CDE&cmp=localley-spot-night";
    const { findByTestId, getByText } = render(<SpotActivities spotId="s3" city="Seoul" spotName="Some Bar" category="Nightlife" gygLink={{ url, kind: "night" }} />);
    const link = await findByTestId("spot-gyg-link");
    expect(link.getAttribute("href")).toBe(url);
    expect(getByText("Nightlife tours in Seoul")).toBeTruthy();
    expect(getByText("Seoul after dark")).toBeTruthy();
  });

  it("shows a day-trip box on an outdoor spot (GD3)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}")));
    const url = "https://www.getyourguide.com/s/?q=Seoul+day+trip&partner_id=AB12CDE&cmp=localley-spot-outdoor";
    const { findByTestId, getByText } = render(<SpotActivities spotId="s4" city="Seoul" spotName="Bukhansan" category="Outdoor" gygLink={{ url, kind: "outdoor" }} />);
    expect((await findByTestId("spot-gyg-link")).getAttribute("href")).toBe(url);
    expect(getByText("Day trips from Seoul")).toBeTruthy();
  });

  it("shows a shopping-tour box on a shopping spot, though a shop is a free stop (TG2)", async () => {
    const fetchMock = vi.fn(async () => new Response("{}"));
    vi.stubGlobal("fetch", fetchMock);
    const url = "https://www.getyourguide.com/s/?q=Tokyo+shopping+tour&partner_id=AB12CDE&cmp=localley-spot-shopping";
    const { findByTestId, getByText } = render(<SpotActivities spotId="s5" city="Tokyo" spotName="Kith Tokyo" category="Shopping" gygLink={{ url, kind: "shopping" }} />);
    expect((await findByTestId("spot-gyg-link")).getAttribute("href")).toBe(url);
    expect(getByText("Shopping tours in Tokyo")).toBeTruthy();
    expect(getByText("Shop Tokyo with a local")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows a boat-tour box on a pier (UA3)", async () => {
    const fetchMock = vi.fn(async () => new Response("{}"));
    vi.stubGlobal("fetch", fetchMock);
    const url = "https://www.getyourguide.com/s/?q=Bangkok+boat+tour&partner_id=AB12CDE&cmp=localley-spot-boat";
    const { findByTestId, getByText } = render(<SpotActivities spotId="s6" city="Bangkok" spotName="Saphan Taksin Pier" category="Transportation" gygLink={{ url, kind: "boat" }} />);
    expect((await findByTestId("spot-gyg-link")).getAttribute("href")).toBe(url);
    expect(getByText("Boat tours in Bangkok")).toBeTruthy();
    expect(getByText("See Bangkok from the water")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows the spa box on a signed-in Spa & bath spot and makes no Viator request (Beauty B9)", async () => {
    const fetchMock = vi.fn(async () => new Response("{}"));
    vi.stubGlobal("fetch", fetchMock);
    auth.state = { isLoaded: true, isSignedIn: true };
    const url = "https://www.getyourguide.com/s/?q=Bangkok+spa+massage&partner_id=AB12CDE&cmp=localley-spot-spa";
    const { findByTestId, getByText, container } = render(<SpotActivities spotId="s7" city="Bangkok" spotName="Health Land Spa" category="Beauty" gygLink={{ url, kind: "spa" }} />);
    const link = await findByTestId("spot-gyg-link");
    expect(link.getAttribute("href")).toBe(url);
    expect(getByText("Spa and massage in Bangkok")).toBeTruthy();
    expect(container.textContent).not.toMatch(/\$|USD|from \d/);
    expect(fetchMock).not.toHaveBeenCalled();
    // Push NZ3: the spa click is a counted booking click in its own probe bucket.
    expect(link.getAttribute("data-placement")).toBe("spot-spa");
    link.click();
    const body = JSON.parse((fetchMock.mock.calls.at(-1) as unknown as [string, RequestInit])[1].body as string);
    expect(body).toMatchObject({ partner: "getyourguide", trackingId: "getyourguide-s7-spot-spa", eventType: "click" });
  });

  it("shows the beauty tour box on a Seoul cosmetics shop and counts it in spot-beauty (Push OC1)", async () => {
    const fetchMock = vi.fn(async () => new Response("{}"));
    vi.stubGlobal("fetch", fetchMock);
    auth.state = { isLoaded: true, isSignedIn: true };
    const url = "https://www.getyourguide.com/s/?q=Seoul+beauty+tour&partner_id=AB12CDE&cmp=localley-spot-beauty";
    const { findByTestId, getByText, container } = render(<SpotActivities spotId="s9" city="Seoul" spotName="Olive Young Myeongdong" category="Beauty" gygLink={{ url, kind: "beauty" }} />);
    const link = await findByTestId("spot-gyg-link");
    expect(link.getAttribute("href")).toBe(url);
    expect(getByText("Beauty tours in Seoul")).toBeTruthy();
    expect(container.textContent).not.toMatch(/\$|USD|from \d/);
    expect(link.getAttribute("data-placement")).toBe("spot-beauty");
    link.click();
    const body = JSON.parse((fetchMock.mock.calls.at(-1) as unknown as [string, RequestInit])[1].body as string);
    expect(body).toMatchObject({ partner: "getyourguide", trackingId: "getyourguide-s9-spot-beauty", eventType: "click" });
  });

  it("renders nothing for a Beauty spot without a spa link (clinic, salon), signed in or not (Beauty B9)", async () => {
    const fetchMock = vi.fn(async () => new Response("{}"));
    vi.stubGlobal("fetch", fetchMock);
    auth.state = { isLoaded: true, isSignedIn: true };
    const { container } = render(<SpotActivities spotId="s8" city="Seoul" spotName="Gangnam Dermatology Clinic" category="Beauty" gygLink={null} />);
    await waitFor(() => expect(container.innerHTML).toBe(""));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("hides the GetYourGuide link on a free place", async () => {
    vi.stubGlobal("fetch", vi.fn());
    const { container } = render(<SpotActivities spotId="s1" city="Seoul" spotName="Seoul Forest" category="Park" gygLink={{ url: "https://www.getyourguide.com/s/?q=x", kind: "spot" }} />);
    await waitFor(() => expect(container.innerHTML).toBe(""));
  });

  it("makes no request for a free place", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    auth.state = { isLoaded: true, isSignedIn: true };
    render(<SpotActivities spotId="s1" city="Seoul" spotName="Seoul Forest" category="Park" />);
    await new Promise((r) => setTimeout(r, 10));
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("Push PV1/PV2/PV3: spot page keeps the money steps high", () => {
  afterEach(() => { clearCitySearches(); vi.unstubAllGlobals(); auth.state = { isLoaded: true, isSignedIn: false }; });
  const src = readFileSync("app/spots/[id]/page.tsx", "utf8");
  const at = (needle: string, from = 0) => {
    const i = src.indexOf(needle, from);
    expect(i, needle).toBeGreaterThan(-1);
    return i;
  };

  it("mobile: top plan CTA < guide < booking step < tips; desktop: aside plan button < booking step < map; then Nearby", () => {
    const mobileBooking = at('<div className="lg:hidden">\n                <SpotActivities ');
    const asidePlan = at('testId="spot-plan-trip"');
    const desktopBooking = at('<div className="hidden lg:block">\n                <SpotActivities ');
    const order = [
      at('testId="spot-plan-trip-top"'),
      at('data-testid="spot-guide"'),
      mobileBooking,
      at(">Tips</h2>"),
      asidePlan,
      desktopBooking,
      at("<SpotDetailMap "),
      at('aria-label="Nearby"'),
    ];
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(src.split("<SpotActivities ").length - 1).toBe(2);
  });

  it("UC3: on phones the free-plan lead sits above the hero photo and the h1, inside the lg:hidden wrapper", () => {
    const lead = at('data-testid="spot-plan-lead-mobile" className="lg:hidden"');
    expect(lead).toBeGreaterThan(at("{knownCity ? `Browse ${knownCity} spots`"));
    expect(lead).toBeLessThan(at('testId="spot-plan-trip-top"'));
    expect(at('testId="spot-plan-trip-top"')).toBeLessThan(at("<VenueHeroPhoto "));
    expect(at('source="spot-top"')).toBeLessThan(at("<VenueHeroPhoto "));
    expect(src.split('testId="spot-plan-trip-top"').length - 1).toBe(1);
  });

  it("both placements share one Viator request per city", async () => {
    auth.state = { isLoaded: true, isSignedIn: true };
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ success: true, data: { activities: [] } })));
    vi.stubGlobal("fetch", fetchMock);
    render(<><SpotActivities spotId="s9" city="Osaka" spotName="Osaka Castle" category="Culture" /><SpotActivities spotId="s9" city="Osaka" spotName="Osaka Castle" category="Culture" /></>);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 10));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
