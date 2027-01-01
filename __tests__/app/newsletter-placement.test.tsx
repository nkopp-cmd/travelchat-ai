import { readFileSync } from "node:fs";
import path from "node:path";
import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));

import HelpPage from "@/app/help/page";
import BlogIndexPage from "@/app/blog/page";
import { NEWSLETTER_SUBSCRIBE_ACTION } from "@/components/newsletter/localley-signup";
import { cleanSource } from "@/lib/newsletter/store";
import { withSignupAfterSix } from "@/components/spots/signup-cell";

// Push AU1: the owned email list needs an entry point on the most visited public pages (owned_audience was 0).
function newsletterForms(container: HTMLElement) {
  return [...container.querySelectorAll(`form[action="${NEWSLETTER_SUBSCRIBE_ACTION}"]`)].map((form) => ({
    method: form.getAttribute("method"),
    source: form.querySelector<HTMLInputElement>('input[name="source"]')?.value,
    email: form.querySelector<HTMLInputElement>('input[name="email"]')?.required,
  }));
}

describe("newsletter form placement", () => {
  it.each([
    ["/help", HelpPage, "help-index"],
    ["/blog", BlogIndexPage, "blog-index"],
  ])("%s renders one plain POST form with its own source", (_route, Page, source) => {
    const { container } = render(<Page />);
    expect(newsletterForms(container)).toEqual([{ method: "post", source, email: true }]);
    expect(cleanSource(source)).toBe(source);
  });

  // Push NU2: the /blog form follows the first 3 post links (was the last phone screen).
  it("/blog puts the form after the first 3 posts", () => {
    const { container } = render(<BlogIndexPage />);
    const items = [...container.querySelectorAll("ul > li")];
    const formAt = items.findIndex((li) => li.querySelector(`form[action="${NEWSLETTER_SUBSCRIBE_ACTION}"]`));
    expect(formAt).toBe(3);
    expect(items.slice(0, 3).every((li) => li.querySelector('a[href^="/blog/"]'))).toBe(true);
  });

  it("/help puts the plan link and the form right after the country grid (Push NV4)", () => {
    const page = readFileSync(path.join(process.cwd(), "app/help/page.tsx"), "utf8");
    const plan = page.indexOf('testId="help-index-plan-trip"');
    const form = page.indexOf('<LocalleySignup source="help-index"');
    expect(plan).toBeGreaterThan(page.indexOf("HELP_COUNTRIES.map"));
    expect(form).toBeGreaterThan(plan);
    expect(form).toBeLessThan(page.indexOf('aria-labelledby="help-pay"'));
  });

  it("home renders the form once with source home", () => {
    const page = readFileSync(path.join(process.cwd(), "app/page.tsx"), "utf8");
    expect(page.match(/<LocalleySignup\b[^>]*>/g)).toEqual([expect.stringContaining('source="home"')]);
    expect(cleanSource("home")).toBe("home");
    // Push NT3: right after the first helper section, before the city picker and presets.
    const form = page.indexOf("<LocalleySignup");
    expect(form).toBeGreaterThan(page.indexOf("<LandingHelpers />"));
    expect(form).toBeLessThan(page.indexOf("<LandingPresets"));
  });

  it("spot pages render the form once, before the Nearby list and the FAQ (Push NS3)", () => {
    const page = readFileSync(path.join(process.cwd(), "app/spots/[id]/page.tsx"), "utf8");
    expect(page.match(/<LocalleySignup\b[^>]*>/g)).toEqual([expect.stringContaining('source="spot"')]);
    const form = page.indexOf("<LocalleySignup");
    expect(form).toBeGreaterThan(page.indexOf("<BookNear"));
    expect(form).toBeLessThan(page.indexOf('aria-label="Nearby"'));
    expect(form).toBeLessThan(page.indexOf('data-testid="spot-faq"'));
  });

  it("pricing renders the form once with source pricing (Push BD1)", () => {
    const page = readFileSync(path.join(process.cwd(), "app/pricing/pricing-page.tsx"), "utf8");
    expect(page.match(/<LocalleySignup\b[^>]*>/g)).toEqual([expect.stringContaining('source="pricing"')]);
    expect(cleanSource("pricing")).toBe("pricing");
  });

  it("credits renders the form once with source credits and a planner link (Push BE2)", () => {
    const page = readFileSync(path.join(process.cwd(), "app/credits/page.tsx"), "utf8");
    expect(page.match(/<LocalleySignup\b[^>]*>/g)).toEqual([expect.stringContaining('source="credits"')]);
    expect(page).toContain('href="/itineraries/new"');
    expect(cleanSource("credits")).toBe("credits");
  });

  it("/spots and city hubs put the form after the first 6 cards (Push NS5)", () => {
    const cards = Array.from({ length: 9 }, (_, i) => <article key={i} data-card={i} />);
    const { container } = render(<div>{withSignupAfterSix(cards, <p data-form="" />)}</div>);
    const order = [...container.firstElementChild!.children].map((el) => (el.querySelector("[data-form]") ? "form" : el.getAttribute("data-card")));
    expect(order).toEqual(["0", "1", "2", "3", "4", "5", "form", "6", "7", "8"]);
    expect(container.querySelector("[data-form]")!.parentElement!.className).toContain("col-span-full");
    const few = render(<div>{withSignupAfterSix(cards.slice(0, 2), <p data-form="" />)}</div>).container.firstElementChild!;
    expect(few.lastElementChild!.querySelector("[data-form]")).not.toBeNull();
  });

  it.each([
    ["app/help/[country]/page.tsx", 'source="help"', "</section>,", "<PostToursLink"],
    ["app/help/[country]/pay/page.tsx", 'source="help-pay"', "</section>,", "<HelpPlanLink"],
  ])("%s renders the form after the first guide block, not at the page end (Push NV2)", (file, source, block, end) => {
    const page = readFileSync(path.join(process.cwd(), file), "utf8");
    const forms = page.match(/<LocalleySignup\b[^>]*>/g) ?? [];
    expect(forms.length).toBeGreaterThan(0);
    expect(forms.every((form) => form.includes(source))).toBe(true);
    const form = page.indexOf("<LocalleySignup");
    expect(form).toBeGreaterThan(page.indexOf(block));
    expect(form).toBeLessThan(page.indexOf(end));
    expect(page).toContain("index === 0 ? <LocalleySignup");
  });

  it("/spots and city hubs render the form once, right after the spot grid (Push NS4)", () => {
    const page = readFileSync(path.join(process.cwd(), "app/spots/page.tsx"), "utf8");
    expect(page.match(/<LocalleySignup\b[^>]*>/g)).toEqual([expect.stringContaining('source={hub.city ? "city-hub" : "spots"}')]);
    const form = page.indexOf("<LocalleySignup");
    expect(form).toBeGreaterThan(page.indexOf("<SpotsContent"));
    expect(form).toBeLessThan(page.indexOf("<CitySpotDirectory"));
    expect(form).toBeLessThan(page.indexOf("<BookNear"));
  });

  it("/spots/a-z/<city> renders the form once, before the long A-Z list (Push NV1)", () => {
    const page = readFileSync(path.join(process.cwd(), "app/spots/a-z/[city]/page.tsx"), "utf8");
    expect(page.match(/<LocalleySignup\b[^>]*>/g)).toEqual([expect.stringContaining('source="city-az"')]);
    const form = page.indexOf("<LocalleySignup");
    expect(form).toBeGreaterThan(page.indexOf("<PageHeader"));
    expect(form).toBeLessThan(page.indexOf("<CitySpotAzList"));
  });

  it("viral event pages render the form once with source trending-event and the event city (Push DU1)", () => {
    const page = readFileSync(path.join(process.cwd(), "app/trending/[slug]/page.tsx"), "utf8");
    expect(page.match(/<LocalleySignup\b[^>]*>/g)).toEqual([expect.stringContaining('source="trending-event"')]);
    expect(page).toContain("city={event.citySlug || undefined}");
    expect(cleanSource("trending-event")).toBe("trending-event");
    // Push TG1: the same page carries one GetYourGuide city box tagged src=trending.
    expect(page.match(/<PostToursLink\b[^>]*>/g)).toEqual([expect.stringContaining('placement="trending"')]);
  });

  it("viral event pages put the form right after the spot grid, before Sources (Push NW1)", () => {
    const page = readFileSync(path.join(process.cwd(), "app/trending/[slug]/page.tsx"), "utf8");
    const form = page.indexOf("<LocalleySignup");
    expect(form).toBeGreaterThan(page.indexOf('aria-labelledby="viral-spots-heading"'));
    expect(form).toBeLessThan(page.indexOf('aria-labelledby="viral-sources-heading"'));
    expect(form).toBeLessThan(page.indexOf("<PostToursLink"));
  });

  it("/vs/wanderlog renders the form once, after the price table and before the switch steps (Push NW2)", () => {
    const page = readFileSync(path.join(process.cwd(), "app/vs/wanderlog/page.tsx"), "utf8");
    expect(page.match(/<LocalleySignup\b[^>]*>/g)).toEqual([expect.stringContaining('source="vs-wanderlog"')]);
    expect(cleanSource("vs-wanderlog")).toBe("vs-wanderlog");
    const form = page.indexOf("<LocalleySignup");
    expect(form).toBeGreaterThan(page.indexOf('data-testid="vs-price-table"'));
    expect(form).toBeLessThan(page.indexOf("Switch from Wanderlog</h2>"));
  });

  it("blog posts render the form once, inline after the first section (Push NS1)", () => {
    const page = readFileSync(path.join(process.cwd(), "app/blog/[slug]/page.tsx"), "utf8");
    expect(page.match(/<LocalleySignup\b[^>]*>/g)).toEqual([expect.stringContaining('source="blog-inline"')]);
    expect(page.indexOf("<LocalleySignup")).toBeLessThan(page.indexOf("{after && <BlogMarkdown"));
    expect(page.indexOf("<LocalleySignup")).toBeGreaterThan(page.indexOf("{first && <BlogMarkdown"));
    expect(page.indexOf("<LocalleySignup")).toBeLessThan(page.indexOf("</article>"));
    expect(cleanSource("blog-inline")).toBe("blog-inline");
  });
});
