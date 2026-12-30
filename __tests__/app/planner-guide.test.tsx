import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { PlannerGuide, PlannerIntro, plannerFaq, plannerSampleDayHref, PLANNER_MAX_DAYS, PLANNER_SAMPLE_DAY } from "@/components/itineraries/planner-guide";
import { getTemplateById, getTemplateSampleCity } from "@/lib/templates";
import { TIER_CONFIGS } from "@/lib/subscription";
import type { PlannerCity } from "@/lib/cities-catalog";

const cities: PlannerCity[] = [
  { slug: "tokyo", name: "Tokyo", emoji: "*", spotCount: 429, status: "recommended" },
  { slug: "seoul", name: "Seoul", emoji: "*", spotCount: 386, status: "recommended" },
  { slug: "bangkok", name: "Bangkok", emoji: "*", spotCount: 317, status: "recommended" },
];

describe("PG1 planner guide (server-rendered under the wizard)", () => {
  it("renders an h2, never a second h1", () => {
    const { container } = render(<PlannerGuide cities={cities} />);
    expect(container.querySelectorAll("h1")).toHaveLength(0);
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("How the free planner works");
  });

  it("shows 5 FAQ items and the FAQPage schema carries the same text", () => {
    const { container } = render(<PlannerGuide cities={cities} />);
    const faq = plannerFaq(cities);
    expect(faq).toHaveLength(5);
    expect([...container.querySelectorAll("dt")].map((n) => n.textContent)).toEqual(faq.map((f) => f.question));
    const script = container.querySelector('script[type="application/ld+json"]');
    const data = JSON.parse(script?.textContent ?? "{}");
    expect(data["@type"]).toBe("FAQPage");
    expect(data.mainEntity.map((q: { name: string; acceptedAnswer: { text: string } }) => [q.name, q.acceptedAnswer.text]))
      .toEqual(faq.map((f) => [f.question, f.answer]));
  });

  it("takes limits and prices from TIER_CONFIGS", () => {
    const { container } = render(<PlannerGuide cities={cities} />);
    const text = container.textContent ?? "";
    expect(text).toContain(`$${TIER_CONFIGS.pro.price} a month`);
    expect(text).toContain(`$${TIER_CONFIGS.pro.yearlyPrice} a year`);
    expect(text).toContain("free saved spots");
    expect(text).not.toMatch(/\d+ (saved )?spots/);
    expect(text).toContain(`1 to ${PLANNER_MAX_DAYS} days`);
  });

  it("lists every destination in the FAQ when the catalog grows past eight cities", () => {
    const catalog = [
      ...cities,
      ...["Singapore", "Taipei", "Hong Kong", "Osaka", "Kyoto", "Busan"].map((name) => ({
        slug: name.toLowerCase().replaceAll(" ", "-"),
        name,
        emoji: "*",
        spotCount: 80,
        status: "available" as const,
      })),
    ];
    const { container } = render(<PlannerGuide cities={catalog} />);
    const answer = container.querySelectorAll("dd")[1]?.textContent;
    for (const { name } of catalog) expect(answer).toContain(name);
  });

  it("points to the picker when the catalog is missing", () => {
    render(<PlannerGuide cities={null} />);
    expect(screen.getByText("Check the destination picker above for the cities you can plan.")).toBeTruthy();
  });
});

describe("PG3 planner intro + sample day (first in the HTML)", () => {
  it("renders an h2, never an h1, and names the planner cities", () => {
    const { container } = render(<PlannerIntro cities={cities} />);
    expect(container.querySelectorAll("h1")).toHaveLength(0);
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("Free trip planner for Asia");
    expect(container.textContent).toContain("Tokyo, Seoul, and Bangkok");
  });

  it("the sample day is day 1 of a real template in that template's sample city", () => {
    const template = getTemplateById(PLANNER_SAMPLE_DAY.templateId);
    expect(template?.name).toBe(PLANNER_SAMPLE_DAY.templateName);
    expect(template && getTemplateSampleCity(template)).toBe(PLANNER_SAMPLE_DAY.city);
    expect(PLANNER_SAMPLE_DAY.stops.length).toBeLessThanOrEqual(template?.activitiesPerDay ?? 0);
  });

  it("links every stop to its spot page and the CTA prefills the template", () => {
    const { container } = render(<PlannerIntro cities={cities} />);
    const hrefs = [...container.querySelectorAll('[data-testid="planner-sample-day"] a')].map((a) => a.getAttribute("href"));
    expect(hrefs).toEqual([...PLANNER_SAMPLE_DAY.stops.map((s) => `/spots/${s.spotId}`), plannerSampleDayHref()]);
    expect(plannerSampleDayHref()).toBe("/itineraries/new?template=foodie-tour&city=Bangkok");
    expect(container.textContent).toContain(`Plan all ${getTemplateById("foodie-tour")?.days} days`);
  });
});
