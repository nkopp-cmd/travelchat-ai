import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PostPlannerLink } from "../../components/blog/post-planner-link";
import { BLOG_POSTS, plannerHref, postPlan, blogPost } from "../../lib/blog/posts";

// Push FD1/FD2: the post -> free planner link is the only money path from search arrivals.
describe("post planner link", () => {
  it("links a post's planner city to the free planner with the city preselected", () => {
    const html = renderToStaticMarkup(<PostPlannerLink city="Seoul" />);
    expect(html).toContain('href="/itineraries/new?city=Seoul"');
    expect(html).toContain("Plan a free Seoul trip");
  });

  it("renders nothing for a post without a planner city", () => {
    expect(renderToStaticMarkup(<PostPlannerLink />)).toBe("");
  });

  it("plannerHref encodes the city name", () => {
    expect(plannerHref("Ho Chi Minh City")).toBe("/itineraries/new?city=Ho%20Chi%20Minh%20City");
    expect(plannerHref("A&B")).toBe("/itineraries/new?city=A%26B");
  });

  it("the post page shows the link after the lead and before the ToC and the first section", () => {
    const page = readFileSync("app/blog/[slug]/page.tsx", "utf8");
    const link = page.indexOf("<PostPlannerLink city={post.plannerCity} plan={plan} />");
    expect(link).toBeGreaterThan(page.indexOf("{lead && <BlogMarkdown"));
    expect(link).toBeLessThan(page.indexOf("{toc.length > 0"));
    expect(link).toBeLessThan(page.indexOf("{first && <BlogMarkdown"));
  });

  it("most live posts have a planner city, so they get the early link", () => {
    const withCity = BLOG_POSTS.filter((p) => p.plannerCity).length;
    expect(withCity).toBeGreaterThanOrEqual(Math.ceil(BLOG_POSTS.length / 2));
  });
});


describe("trip examples", () => {
  it.each([
    ["singapore-at-a-slow-pace-for-four-days", "Singapore", 4, "relaxed"],
    ["kyoto-in-2-days-sake-sweets-and-a-soak", "Kyoto", 2, null],
    ["a-slow-one-day-trip-around-kuala-lumpur-chinatown", "Kuala Lumpur", 1, "relaxed"],
    ["bali-in-3-days-slow-paths-gardens-and-sea", "Ubud, Bali", 3, "relaxed"],
    ["seoul-trip-cost", "Seoul", 5, null],
    ["best-korea-itinerary", "Seoul", null, null],
  ] as const)("keeps the same choices in the lead and body of %s", (slug, city, days, pace) => {
    const plan = postPlan(blogPost(slug)!);
    const params = new URL(plan.href!, location.origin).searchParams;
    expect(params.get("city")).toBe(city);
    expect(params.get("days")).toBe(days ? String(days) : null);
    expect(params.get("pace")).toBe(pace);
    expect(plan.body).toContain(`](${plan.href})`);
    if (days) expect(plan.body).not.toContain(`](${plannerHref(city)})`);
    const host = document.createElement("div");
    host.innerHTML = renderToStaticMarkup(<PostPlannerLink city={city} plan={plan} />);
    expect(host.querySelector("a")?.getAttribute("href")).toBe(plan.href);
  });
});
