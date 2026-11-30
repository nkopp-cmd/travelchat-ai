import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PostPlannerLink } from "../../components/blog/post-planner-link";
import { BLOG_POSTS, plannerHref } from "../../lib/blog/posts";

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
    const link = page.indexOf("<PostPlannerLink city={post.plannerCity} />");
    expect(link).toBeGreaterThan(page.indexOf("{lead && <BlogMarkdown"));
    expect(link).toBeLessThan(page.indexOf("{toc.length > 0"));
    expect(link).toBeLessThan(page.indexOf("{first && <BlogMarkdown"));
  });

  it("most live posts have a planner city, so they get the early link", () => {
    const withCity = BLOG_POSTS.filter((p) => p.plannerCity).length;
    expect(withCity).toBeGreaterThanOrEqual(Math.ceil(BLOG_POSTS.length / 2));
  });
});
