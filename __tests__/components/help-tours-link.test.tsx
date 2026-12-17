import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { HELP_COUNTRIES } from "@/lib/help/phrases";
import { PostToursInline, PostToursLink } from "@/components/blog/post-tours-link";

describe("help guide tours link (Push GC3)", () => {
  it("every help country name gives a valid /go/gyg link with the help source", async () => {
    const { gygCityToursUrl } = await import("@/lib/booking/gyg");
    for (const c of HELP_COUNTRIES) expect(gygCityToursUrl(c.name, "AB12CDE", "help"), c.slug).not.toBeNull();
  });

  it("renders one sponsored link as plain server HTML; the click sends no beacon (Push PJ1: /go/gyg is counted)", () => {
    const fetchMock = vi.fn(() => Promise.resolve(new Response(null)));
    vi.stubGlobal("fetch", fetchMock);
    render(<PostToursLink city="South Korea" placement="help" />);
    const link = screen.getByTestId("post-gyg-link");
    expect(link.getAttribute("href")).toBe("/go/gyg?city=South+Korea&src=help");
    expect(link.getAttribute("rel")).toContain("sponsored");
    expect(screen.getByRole("heading", { name: "Book a tour in South Korea" })).toBeTruthy();
    link.addEventListener("click", (e) => e.preventDefault());
    link.click();
    expect(fetchMock).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("is a server component: no client directive, no click beacon import", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("components/blog/post-tours-link.tsx", "utf8");
    expect(src).not.toMatch(/^["']use client["']/m);
    expect(src).not.toContain("trackClick");
  });

  it("Push PW1: the compact blog link goes to /go/gyg with src blog-top, sponsored, and hides without a city", () => {
    const { container } = render(<PostToursInline city="Seoul" />);
    const link = screen.getByTestId("post-gyg-top-link");
    expect(link.getAttribute("href")).toBe("/go/gyg?city=Seoul&src=blog-top");
    expect(link.getAttribute("rel")).toContain("sponsored");
    expect(link.textContent).toContain("Seoul");
    container.remove();
    expect(render(<PostToursInline />).container.innerHTML).toBe("");
  });

  it("Push PZ1/PZ2: A-Z hub and help guide top links use their own src and test id, above the page body", async () => {
    render(<PostToursInline city="Seoul" source="az-top" />);
    expect(screen.getByTestId("az-gyg-top-link").getAttribute("href")).toBe("/go/gyg?city=Seoul&src=az-top");
    render(<PostToursInline city="South Korea" source="help-top" />);
    expect(screen.getByTestId("help-gyg-top-link").getAttribute("href")).toBe("/go/gyg?city=South+Korea&src=help-top");
    const { readFileSync } = await import("node:fs");
    const az = readFileSync("app/spots/a-z/[city]/page.tsx", "utf8");
    expect(az.indexOf('source="az-top"')).toBeGreaterThan(az.indexOf("az-plan-trip"));
    expect(az.indexOf('source="az-top"')).toBeLessThan(az.indexOf("<CitySpotAzList"));
    const help = readFileSync("app/help/[country]/page.tsx", "utf8");
    expect(help.indexOf('source="help-top"')).toBeGreaterThan(-1);
    expect(help.indexOf('source="help-top"')).toBeLessThan(help.indexOf("{groups.map"));
  });

  it("Push PW5: blog post money path in source order: lead < planner < top booking < end planner box < end booking box", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("app/blog/[slug]/page.tsx", "utf8");
    const at = (needle: string) => {
      const i = src.indexOf(needle);
      expect(i, needle).toBeGreaterThan(-1);
      return i;
    };
    const order = [
      at("{lead && <BlogMarkdown"),
      at("<PostPlannerLink"),
      at("{first && <BlogMarkdown"),
      at("<PostToursInline"),
      at("{after && <BlogMarkdown"),
      at("Plan a free"),
      at("<PostToursLink"),
    ];
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("Push PW2: the trending link uses src trending-top and sits under the first spot card, before the end box", async () => {
    render(<PostToursInline city="Tokyo" source="trending-top" />);
    expect(screen.getByTestId("trending-gyg-top-link").getAttribute("href")).toBe("/go/gyg?city=Tokyo&src=trending-top");
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("app/trending/[slug]/page.tsx", "utf8");
    const card = src.indexOf("<SpotCard spot={spot}");
    const top = src.indexOf('index === 0 && <PostToursInline');
    const end = src.indexOf('<PostToursLink city=');
    expect(card).toBeGreaterThan(-1);
    expect(top).toBeGreaterThan(card);
    expect(end).toBeGreaterThan(top);
    expect(src.slice(card, top)).not.toContain("</li>");
  });

  it("Push PX3: the city hub link uses src city-top and sits right under the hub plan button, before the spot grid", async () => {
    render(<PostToursInline city="Busan" source="city-top" />);
    expect(screen.getByTestId("hub-gyg-top-link").getAttribute("href")).toBe("/go/gyg?city=Busan&src=city-top");
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("app/spots/page.tsx", "utf8");
    const plan = src.indexOf('data-testid="hub-plan-trip"');
    const top = src.indexOf('<PostToursInline city={hub.city.name} source={landing && BEAUTY_TOUR_CITIES.has(hub.city.slug) ? "beauty-top" : "city-top"} />');
    const grid = src.indexOf("<SpotsContent searchParams={params}");
    expect(plan).toBeGreaterThan(-1);
    expect(top).toBeGreaterThan(plan);
    expect(grid).toBeGreaterThan(top);
  });

  it("Push PY1: the spot link uses src spot-top and sits right under the top plan button, before the trending block", async () => {
    render(<PostToursInline city="Seoul" source="spot-top" />);
    expect(screen.getByTestId("spot-gyg-top-link").getAttribute("href")).toBe("/go/gyg?city=Seoul&src=spot-top");
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("app/spots/[id]/page.tsx", "utf8");
    const plan = src.indexOf('testId="spot-plan-trip-top"');
    const top = src.indexOf('<PostToursInline city={knownCity} source="spot-top" />');
    const trending = src.indexOf('data-testid="spot-trending"');
    expect(plan).toBeGreaterThan(-1);
    expect(top).toBeGreaterThan(plan);
    expect(trending).toBeGreaterThan(top);
  });

  it("Push OC2: a Seoul/Tokyo Beauty landing link uses src beauty-tour copy and its own test id", () => {
    render(<PostToursInline city="Seoul" source="beauty-top" />);
    const link = screen.getByTestId("beauty-gyg-top-link");
    expect(link.getAttribute("href")).toBe("/go/gyg?city=Seoul&src=beauty-top");
    expect(link.textContent).toBe("Compare Seoul beauty tours →");
    render(<PostToursInline city="Busan" source="city-top" />);
    expect(screen.getByTestId("hub-gyg-top-link").textContent).toBe("Compare Busan tours and day trips →");
  });
  it("Push OD3: Seoul hub and Korea guide link the USD 15 concierge once, as server HTML, below the top booking link", async () => {
    const { ConciergeLine } = await import("@/components/concierge/concierge-cta");
    render(<ConciergeLine source="hub" />);
    const line = screen.getByTestId("concierge-line-hub");
    const [checker, link] = Array.from(line.querySelectorAll("a"));
    expect(checker.getAttribute("href")).toBe("/seoul/book"); // B8: the free checker comes first
    expect(link.getAttribute("href")).toBe("/seoul/reservations");
    expect(link.textContent).toContain("USD 15");
    const { readFileSync } = await import("node:fs");
    const hub = readFileSync("app/spots/page.tsx", "utf8");
    expect(hub).toContain('hub.city?.slug === "seoul" && !landing ? <ConciergeLine source="hub" />');
    expect(hub.indexOf('<ConciergeLine source="hub"')).toBeGreaterThan(hub.indexOf('"city-top"'));
    const help = readFileSync("app/help/[country]/page.tsx", "utf8");
    expect(help).toContain('country.slug === "korea" ? <ConciergeLine source="help" />');
    expect(help.indexOf('<ConciergeLine source="help"')).toBeLessThan(help.indexOf("{groups.map"));
    expect(readFileSync("components/concierge/concierge-cta.tsx", "utf8")).not.toMatch(/^["']use client["']/m);
  });
});
