import { describe, expect, it } from "vitest";
import { BLOG_POSTS, HELP_COUNTRY_CODE, countryPosts, helpCountryPosts, payingPosts, postBookingCity, postCountryCode, type BlogPost } from "../../lib/blog/posts";
import { HELP_COUNTRIES } from "../../lib/help/phrases";

const p = (slug: string, published: string, plannerCity?: string): BlogPost => ({ slug, file: `${published}-${slug}.md`, title: slug, description: "", published, updated: published, body: "", plannerCity });

describe("countryPosts (push EF2)", () => {
  const posts = [
    p("three-easy-days-in-chiang-mai-for-first-time-visitors", "2026-11-26", "Chiang Mai"),
    p("kyoto-in-2-days-sake-sweets-and-a-soak", "2026-11-25", "Kyoto"),
    p("paying-in-tokyo", "2026-11-23"),
    p("paying-in-singapore", "2026-11-13", "Singapore"),
    p("paying-in-bangkok", "2026-11-09", "Bangkok"),
    p("paying-in-seoul", "2026-11-02", "Seoul"),
  ];

  it("reads the country from the planner city, else the paying-in slug tail", () => {
    expect(postCountryCode(posts[1])).toBe("JP");
    expect(postCountryCode(posts[2])).toBe("JP"); // no planner city: slug tail "tokyo"
    expect(postCountryCode(p("a-note", "2026-11-01"))).toBeUndefined();
    expect(postCountryCode(p("how-to-plan-a-trip-to-korea", "2026-12-07"))).toBe("KR"); // country tail, plain planner link
  });

  it("puts paying-in posts first, then the newest other posts of that country", () => {
    expect(countryPosts("JP", posts).map((x) => x.slug)).toEqual(["paying-in-tokyo", "kyoto-in-2-days-sake-sweets-and-a-soak"]);
    expect(countryPosts("TH", posts).map((x) => x.slug)).toEqual(["paying-in-bangkok", "three-easy-days-in-chiang-mai-for-first-time-visitors"]);
  });

  it("shows one post per city before a second post of the same city", () => {
    const more = [p("bangkok-3-day-itinerary", "2026-12-21", "Bangkok"), p("bangkok-local-spots", "2026-12-07", "Bangkok"), ...posts];
    expect(countryPosts("TH", more).map((x) => x.slug)).toEqual(["paying-in-bangkok", "bangkok-3-day-itinerary", "three-easy-days-in-chiang-mai-for-first-time-visitors"]);
    expect(countryPosts("TH", more, 9)).toHaveLength(4);
  });

  it("returns nothing for a country without posts, and respects the limit", () => {
    expect(countryPosts("VN", posts)).toEqual([]);
    expect(countryPosts("", posts)).toEqual([]);
    expect(countryPosts("JP", posts, 1)).toHaveLength(1);
    expect(countryPosts("JP", posts, -2)).toEqual([]);
  });

  it("every live paying-in post maps to a country with a help pay page", () => {
    const help = new Set(["KR", "JP", "TH", "VN", "TW", "SG"]);
    for (const post of BLOG_POSTS.filter((x) => x.slug.startsWith("paying-in-"))) expect(help.has(postCountryCode(post) ?? "")).toBe(true);
  });

  it("every live post maps to a country (Push EG1: trip posts link their city planner)", () => {
    expect(BLOG_POSTS.filter((post) => !postCountryCode(post)).map((post) => post.slug)).toEqual([]);
    expect(countryPosts("TH").map((post) => post.slug)).toContain("three-easy-days-in-chiang-mai-for-first-time-visitors");
  });

  it("every help country slug has an ISO code, and the Korea guide leads with paying-in-seoul (Push EI2)", () => {
    for (const country of HELP_COUNTRIES) expect(HELP_COUNTRY_CODE[country.slug], country.slug).toMatch(/^[A-Z]{2}$/);
    expect(helpCountryPosts("korea")[0]?.slug).toBe("paying-in-seoul");
    expect(helpCountryPosts("nowhere")).toEqual([]);
  });

  it("payingPosts lists every live paying-in post, newest first (Push EI2)", () => {
    const slugs = payingPosts().map((x) => x.slug);
    expect(new Set(slugs)).toEqual(new Set(BLOG_POSTS.filter((x) => x.slug.startsWith("paying-in-")).map((x) => x.slug)));
    expect(payingPosts(posts).map((x) => x.slug)).toEqual(["paying-in-tokyo", "paying-in-singapore", "paying-in-bangkok", "paying-in-seoul"]);
  });
});

describe("postBookingCity (push PX1)", () => {
  it("uses the planner city, else the first enabled city of the post's country", () => {
    expect(postBookingCity(p("kyoto-in-2-days", "2026-11-25", "Kyoto"))).toBe("Kyoto");
    expect(postBookingCity(p("how-to-plan-a-trip-to-korea", "2026-12-07"))).toBe("Seoul");
    expect(postBookingCity(p("paying-in-tokyo", "2026-11-23"))).toBe("Tokyo");
    expect(postBookingCity(p("a-note", "2026-11-01"))).toBeUndefined();
  });

  it("every live post has a booking city, so every post shows the top and end booking links", () => {
    expect(BLOG_POSTS.filter((post) => !postBookingCity(post)).map((post) => post.slug)).toEqual([]);
  });
});
