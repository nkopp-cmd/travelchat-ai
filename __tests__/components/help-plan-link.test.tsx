import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { HELP_COUNTRIES } from "@/lib/help/phrases";
import { ALL_CITIES } from "@/lib/cities";
import { HELP_PLAN_CITY, HelpPlanLink, helpPlanHref } from "@/components/help/help-plan-link";
import CountryGuide from "@/app/help/[country]/page";
import HelpPage from "@/app/help/page";
import TrendingPage from "@/app/trending/page";

const viral = vi.hoisted(() => ({ events: [] as unknown[] }));
vi.mock("@/lib/viral/events", () => ({ fetchViralEvents: vi.fn(async () => viral.events) }));
vi.mock("@/components/newsletter/localley-signup", () => ({ LocalleySignup: () => null }));

describe("help guide link to the free planner", () => {
  it("links each mapped country to its main planner city", () => {
    expect(helpPlanHref("korea")).toBe("/itineraries/new?city=Seoul");
    expect(helpPlanHref("singapore")).toBe("/itineraries/new?city=Singapore");
    expect(helpPlanHref("vietnam")).toBe("/itineraries/new?city=Hanoi");
  });

  it("maps only real help countries to real enabled planner cities", () => {
    const countries = new Set<string>(HELP_COUNTRIES.map((c) => c.slug));
    for (const [slug, city] of Object.entries(HELP_PLAN_CITY)) {
      expect(countries.has(slug)).toBe(true);
      expect(ALL_CITIES.find((c) => c.name === city)?.isEnabled).toBe(true);
    }
  });

  it("renders a plain link with the free-plan line, and nothing for a country without a city", () => {
    const html = renderToStaticMarkup(<HelpPlanLink countrySlug="japan" />);
    expect(html).toContain('href="/itineraries/new?city=Tokyo"');
    expect(html).toContain("Plan a free day in Tokyo");
    expect(html).toContain("First plan free · no sign-up");
    expect(renderToStaticMarkup(<HelpPlanLink countrySlug="laos" />)).toBe("");
  });

  it.each(HELP_COUNTRIES)("puts the one-day plan next to the first group in $slug", async ({ slug }) => {
    const html = renderToStaticMarkup(await CountryGuide({ params: Promise.resolve({ country: slug }) }));
    const guide = document.createElement("div");
    guide.innerHTML = html;
    const first = guide.querySelector('a[id^="phrase-"]')!.closest("section")!;
    const link = first.querySelector<HTMLAnchorElement>('[data-testid="help-plan-trip"]')!;
    expect(link.getAttribute("href")).toBe(`${helpPlanHref(slug)}&days=1`);
    expect(link.target).toBe("");
  });

  // Push AL1: the planner CTA was a grey button whose long label was cut off on phones.
  it("renders the planner link as a primary button whose label wraps instead of truncating", () => {
    const html = renderToStaticMarkup(<HelpPlanLink countrySlug="japan" />);
    expect(html).toContain("bg-primary");
    expect(html).not.toContain("bg-secondary");
    expect(html).not.toContain("truncate");
    expect(html).toContain("min-h-12");
  });

  // Push X1: index pages in sitemaps/pages.xml had no planner link in server HTML on phones
  // (navbar "Start planning" is client-only and hidden below sm).
  it("puts a server-rendered free-planner link on /help and /trending", async () => {
    for (const html of [renderToStaticMarkup(<HelpPage />), renderToStaticMarkup(await TrendingPage())]) {
      expect(html).toContain('href="/itineraries/new"');
      expect(html).toContain("Plan a free trip");
      expect(html).toContain("First plan free · no sign-up");
    }
  });

  it("links every country's pay card from /help (Push CL4: /help/japan/pay had 0 inbound links)", () => {
    const html = renderToStaticMarkup(<HelpPage />);
    for (const country of HELP_COUNTRIES) expect(html).toContain(`href="/help/${country.slug}/pay"`);
  });

  it("gives the indexed /help page crawl paths to the Ring-1 city hubs and the templates", () => {
    const html = renderToStaticMarkup(<HelpPage />);
    for (const href of ["/spots/city/seoul", "/spots/city/tokyo", "/spots/city/bangkok", "/spots/city/singapore", "/templates"]) {
      expect(html).toContain(`href="${href}"`);
    }
  });

  // Push DW3: the indexed /help page links every Ring-1 A-Z hub.
  it("links the A-Z hub of each Ring-1 city from /help", () => {
    const html = renderToStaticMarkup(<HelpPage />);
    for (const city of ["seoul", "tokyo", "bangkok", "singapore"]) {
      expect(html).toContain(`href="/spots/a-z/${city}"`);
      expect(html).toContain(`href="/spots/city/${city}"`);
    }
  });

  // Push NS2: with a real event list the link sat 2135 px down on phones; it must come before the list.
  it("puts the /trending planner link above the event list", async () => {
    viral.events = [{ slug: "a-seoul-2026-12", label: "A in Seoul", spots: [{}], articleCount: 2 }];
    try {
      const html = renderToStaticMarkup(await TrendingPage());
      expect(html).toContain('href="/trending/a-seoul-2026-12"');
      expect(html.indexOf('data-testid="trending-plan-trip"')).toBeGreaterThan(-1);
      expect(html.indexOf('data-testid="trending-plan-trip"')).toBeLessThan(html.indexOf('href="/trending/a-seoul-2026-12"'));
    } finally {
      viral.events = [];
    }
  });
});
