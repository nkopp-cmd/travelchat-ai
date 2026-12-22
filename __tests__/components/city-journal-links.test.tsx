import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CityJournalLinks } from "../../components/blog/city-journal-links";
import { BLOG_POSTS, relatedPosts, type BlogPost } from "../../lib/blog/posts";

const p = (slug: string, published: string, plannerCity?: string): BlogPost =>
  ({ slug, file: `${published}-${slug}.md`, title: slug, description: "", published, updated: published, body: "", plannerCity });

// Push 2026-11-30 internal links: the Seoul hub and every Seoul post link the Seoul guides plus a "Plan it" link.
describe("Seoul internal links", () => {
  const seoul = BLOG_POSTS.filter((x) => x.plannerCity === "Seoul");

  it("the bundle has the Seoul guides", () => {
    for (const slug of ["paying-in-seoul", "seoul-itinerary-first-timers", "seoul-hidden-gems", "seoul-in-winter"]) {
      expect(seoul.map((x) => x.slug)).toContain(slug);
    }
  });

  it("every Seoul post links every other Seoul guide under 'More from the Journal'", () => {
    // Guides = posts without a trip-story illustration; daily trip stories must not push a guide out.
    for (const post of seoul) {
      const linked = relatedPosts(post, undefined, 14).map((x) => x.slug);
      for (const other of seoul) if (other.slug !== post.slug && !other.illustration) expect(linked, post.slug).toContain(other.slug);
    }
  });

  it("guides keep their city slots when newer trip stories exist", () => {
    const story = (slug: string, published: string) => ({ ...p(slug, published, "Seoul"), illustration: { sha: "x", alt: "", width: 1080, height: 1350 } }) as BlogPost;
    const posts = [story("seoul-s1", "2026-12-09"), story("seoul-s2", "2026-12-08"), p("seoul-g1", "2026-11-30", "Seoul"), p("seoul-g2", "2026-11-02", "Seoul")];
    expect(relatedPosts(posts[0], posts, 3).map((x) => x.slug)).toEqual(["seoul-g1", "seoul-g2", "seoul-s2"]);
  });

  it("same city before the series, and the next older post keeps its slot", () => {
    const posts = [
      p("seoul-a", "2026-11-30", "Seoul"),
      p("tokyo-a", "2026-11-29", "Tokyo"),
      p("paying-in-tokyo", "2026-11-23", "Tokyo"),
      p("paying-in-bangkok", "2026-11-09"),
      p("paying-in-seoul", "2026-11-02", "Seoul"),
    ];
    const r = relatedPosts(posts[4], posts).map((x) => x.slug);
    expect(r[0]).toBe("seoul-a");
    expect(r).toContain("seoul-a");
    expect(relatedPosts(posts[0], posts).map((x) => x.slug)).toEqual(["paying-in-seoul", "tokyo-a", "paying-in-tokyo"]);
  });

  it("the Seoul hub block links the Seoul guides and the planner", () => {
    const html = renderToStaticMarkup(<CityJournalLinks city={{ name: "Seoul", slug: "seoul" }} planCity="Seoul" />);
    for (const slug of ["seoul-itinerary-first-timers", "seoul-hidden-gems", "seoul-in-winter", "paying-in-seoul", "seoul-trip-cost"]) {
      expect(html).toContain(`href="/blog/${slug}"`);
    }
    expect(html).toContain('href="/itineraries/new?city=Seoul"');
    expect(html).toContain("Plan it");
  });

  it("renders no plan link without a planner city and nothing for a city without posts", () => {
    expect(renderToStaticMarkup(<CityJournalLinks city={{ name: "Seoul", slug: "seoul" }} />)).not.toContain("/itineraries/new");
    expect(renderToStaticMarkup(<CityJournalLinks city={{ name: "Nowhere", slug: "nowhere" }} planCity="Nowhere" />)).toBe("");
  });

  it("the hub page and the post page render the blocks", () => {
    expect(readFileSync("app/spots/page.tsx", "utf8")).toContain("<CityJournalLinks city={hub.city} planCity={hubPlanCity?.name} />");
    const post = readFileSync("app/blog/[slug]/page.tsx", "utf8");
    expect(post).toContain("relatedPosts(post, undefined, 14)");
    expect(post).toContain('data-testid="related-plan"');
  });
});
