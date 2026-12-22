import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
// @ts-expect-error -- plain ESM build script without type declarations
import { BLOG_BUNDLE, blogSlugs, renderBundle } from "../../scripts/blog-index.mjs";
import { authReturnHref, BlogMarkdown, headingId, parseBlocks } from "../../lib/blog/markdown";
import { BLOG_POSTS, blogPlannerCities, blogPost, parsePost, plannerHref, postFaq, postPlannerCity, postToc, splitFirstSection, splitLead } from "../../lib/blog/posts";
import { blogBreadcrumbJsonLd, blogFaqJsonLd, blogPostingJsonLd, blogRss, jsonLdHtml } from "../../lib/blog/seo";

const post = (meta: string, body = "Hello.") => `---\n${meta}\n---\n${body}\n`;
const META = "title: Paying: a guide\ndescription: How to pay.\npublished: 2026-11-02\nupdated: 2026-11-03";

describe("blog posts", () => {
  it("bundle matches content/blog (run node scripts/blog-index.mjs)", () => {
    expect(readFileSync(BLOG_BUNDLE, "utf8")).toBe(renderBundle());
  });

  it("parses front matter, keeps colons in values, slug from the file name", () => {
    const p = parsePost("2026-11-02-paying-in-seoul.md", post(META));
    expect(p).toMatchObject({ slug: "paying-in-seoul", title: "Paying: a guide", published: "2026-11-02", updated: "2026-11-03", body: "Hello." });
  });

  it("refuses bad names, missing keys and wrong dates", () => {
    expect(() => parsePost("paying.md", post(META))).toThrow(/name must be/);
    expect(() => parsePost("2026-11-02-a.md", "no front matter")).toThrow(/front matter/);
    expect(() => parsePost("2026-11-02-a.md", post("title: x\npublished: 2026-11-02\nupdated: 2026-11-02"))).toThrow(/description/);
    expect(() => parsePost("2026-11-01-a.md", post(META))).toThrow(/match the file date/);
    expect(() => parsePost("2026-11-02-a.md", post(META.replace("updated: 2026-11-03", "updated: 2026-11-01")))).toThrow(/before published/);
  });

  it("every post is valid, unique, newest first, and the static page list matches", () => {
    expect(BLOG_POSTS.length).toBeGreaterThan(0);
    expect(new Set(BLOG_POSTS.map((p) => p.slug)).size).toBe(BLOG_POSTS.length);
    expect([...BLOG_POSTS].sort((a, b) => b.published.localeCompare(a.published))).toEqual(BLOG_POSTS);
    expect(blogSlugs()).toEqual(BLOG_POSTS.map((p) => p.slug));
    expect(blogPost("paying-in-seoul")?.title).toMatch(/pay in Seoul/);
  });

  it("every post links to a money page and renders without throwing", () => {
    for (const p of BLOG_POSTS) {
      expect(p.body).toMatch(/\]\(\/(itineraries\/new|pricing|sign-up)/);
      expect(() => renderToStaticMarkup(BlogMarkdown({ source: p.body }))).not.toThrow();
      expect(p.body).not.toMatch(/<[a-z]/i);
    }
  });
});

describe("blog planner city (Push BL2)", () => {
  it("reads the city from the first planner link in the body", () => {
    expect(postPlannerCity("Go [plan](/itineraries/new?city=Seoul) and [Bangkok](/itineraries/new?city=Bangkok).")).toBe("Seoul");
    expect(postPlannerCity("[Kuala Lumpur](/itineraries/new?city=Kuala%20Lumpur)")).toBe("Kuala Lumpur");
    expect(postPlannerCity("[Bali](/itineraries/new?city=Ubud%2C%20Bali)")).toBe("Ubud, Bali");
    expect(postPlannerCity("[plan](/itineraries/new) only")).toBeUndefined();
    expect(plannerHref("Kuala Lumpur")).toBe("/itineraries/new?city=Kuala%20Lumpur");
  });

  it("the index lists each post city once", () => {
    const cities = blogPlannerCities();
    expect(new Set(cities).size).toBe(cities.length);
    expect(cities).toEqual(expect.arrayContaining(["Seoul", "Bangkok", "Singapore"]));
  });
});

describe("blog markdown", () => {
  it("renders headings, lists, tables and inline marks", () => {
    const html = renderToStaticMarkup(BlogMarkdown({ source: "## Cash now\n\nUse **cash** and *small* notes.\n\n- one [plan](/itineraries/new)\n- two\n\n1. first\n\n| A | B |\n| --- | --- |\n| x | `y` |\n" }));
    expect(html).toContain('<h2 id="cash-now"');
    expect(html).toContain("<strong");
    expect(html).toContain("<em>small</em>");
    expect(html).toMatch(/<ul[^>]*><li>one <a[^>]*href="\/itineraries\/new"/);
    expect(html).toContain("<ol");
    expect(html).toMatch(/<th[^>]*>A<\/th>/);
    expect(html).toContain("<code");
  });

  it("escapes HTML and marks outside links nofollow", () => {
    const html = renderToStaticMarkup(BlogMarkdown({ source: "a <script>x</script> [src](https://example.com/a)" }));
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain('rel="noopener noreferrer nofollow"');
  });

  it("refuses unsafe links and tables without a rule line", () => {
    expect(() => renderToStaticMarkup(BlogMarkdown({ source: "[x](javascript:alert(1))" }))).toThrow(/unsupported link/);
    expect(() => parseBlocks("| a |\n| b |")).toThrow(/rule line/);
  });
});

describe("blog photo", () => {
  const SRC = `/media/spot/0d120515-c856-48cf-8621-7efad0e59568/${"a".repeat(64)}.webp`;
  const withPhoto = (extra: string) => parsePost("2026-11-02-a-b.md", post(`${META}\n${extra}`));

  it("reads an own photo with alt, credit and size, and shares it as the post image", () => {
    const p = withPhoto(`photo: ${SRC}\nphotoAlt: Market stalls\nphotoCredit: KTO (KOGL Type 1)\nphotoSize: 1280x853`);
    expect(p.photo).toEqual({ src: SRC, alt: "Market stalls", credit: "KTO (KOGL Type 1)", width: 1280, height: 853 });
    expect(blogPostingJsonLd(p).image).toBe(`https://www.localley.io${SRC}`);
  });

  it("refuses outside photos and photos without alt, credit or size", () => {
    expect(() => withPhoto("photo: https://images.example.com/a.jpg\nphotoAlt: a\nphotoCredit: b\nphotoSize: 10x10")).toThrow(/own \/media\/spot/);
    expect(() => withPhoto(`photo: ${SRC}\nphotoAlt: a\nphotoSize: 10x10`)).toThrow(/photoCredit/);
    expect(() => withPhoto(`photo: ${SRC}\nphotoAlt: a\nphotoCredit: b`)).toThrow(/photoSize/);
  });

  it("the Seoul payment post shows a real place photo", () => {
    expect(blogPost("paying-in-seoul")?.photo?.src).toMatch(/^\/media\/spot\//);
  });
});

describe("blog SEO", () => {
  it("uses the dedicated share image and its description without replacing the story illustration", async () => {
    const slug = "kyoto-in-2-days-sake-sweets-and-a-soak";
    const post = blogPost(slug)!;
    const { generateMetadata } = await import("../../app/blog/[slug]/page");
    const meta = await generateMetadata({ params: Promise.resolve({ slug }) });
    const shareImage = {
      url: "https://www.localley.io/share/photo-v2-journal-kyoto.webp",
      alt: "Green tea and a pink seasonal sweet on a wooden counter",
      width: 1200,
      height: 630,
    };
    expect(meta.openGraph?.images).toEqual([shareImage]);
    expect(meta.twitter?.images).toEqual([shareImage]);
    expect(blogPostingJsonLd(post).image).toBe(shareImage.url);
    expect(post.illustration?.alt).toBe("Painted illustration of a 2-day trip in Kyoto");
  });

  const p = parsePost("2026-11-02-a-b.md", post(META.replace("Paying: a guide", "Cards & <cash>")));

  it("BlogPosting JSON-LD has dates, author, publisher and image", () => {
    const ld = blogPostingJsonLd(p);
    expect(ld).toMatchObject({ "@type": "BlogPosting", datePublished: "2026-11-02", dateModified: "2026-11-03", url: "https://www.localley.io/blog/a-b" });
    expect(ld.author.name).toBe("Localley");
    expect(ld.image).toMatch(/^https:\/\//);
    expect(jsonLdHtml(ld)).not.toContain("<");
  });

  it("RSS is escaped and self-linked", () => {
    const rss = blogRss([p]);
    expect(rss).toContain("<title>Cards &amp; &lt;cash&gt;</title>");
    expect(rss).toContain('<atom:link href="https://www.localley.io/blog/rss.xml" rel="self" type="application/rss+xml"/>');
    expect(rss).toContain("<pubDate>Mon, 02 Nov 2026 00:00:00 GMT</pubDate>");
  });
});


describe("blog auth links return to the post (Push BR3)", () => {
  it("adds redirect_url only to auth form links without their own target", () => {
    expect(authReturnHref("/sign-up", "/blog/x")).toBe("/sign-up?redirect_url=%2Fblog%2Fx");
    expect(authReturnHref("/sign-in?mode=a#f", "/blog/x")).toBe("/sign-in?mode=a&redirect_url=%2Fblog%2Fx#f");
    expect(authReturnHref("/sign-up?redirect_url=%2Fpricing", "/blog/x")).toBe("/sign-up?redirect_url=%2Fpricing");
    expect(authReturnHref("/sign-upper", "/blog/x")).toBe("/sign-upper");
    expect(authReturnHref("/pricing", "/blog/x")).toBe("/pricing");
    expect(authReturnHref("/sign-up")).toBe("/sign-up");
  });

  it("renders auth links in paragraphs, lists, tables and bold text with the post path and nofollow", () => {
    const html = renderToStaticMarkup(BlogMarkdown({ returnPath: "/blog/x", source: "Go [join](/sign-up).\n\n- **[in](/sign-in)**\n\n| A |\n| --- |\n| [t](/sign-up) |\n\n[plan](/itineraries/new)\n" }));
    const links = [...html.matchAll(/<a ([^>]*)>/g)].map((m) => m[1]);
    const auth = links.filter((a) => /href="\/sign-/.test(a));
    expect(auth.map((a) => /href="([^"]*)"/.exec(a)![1])).toEqual(["/sign-up?redirect_url=%2Fblog%2Fx", "/sign-in?redirect_url=%2Fblog%2Fx", "/sign-up?redirect_url=%2Fblog%2Fx"]);
    expect(auth.every((a) => a.includes('rel="nofollow"'))).toBe(true);
    expect(links.find((a) => a.includes('href="/itineraries/new"'))).not.toContain("nofollow");
    expect(html).not.toMatch(/href="\/sign-(?:up|in)"/);
  });

  it("every live post's auth links carry its own path", () => {
    for (const p of BLOG_POSTS) {
      const html = renderToStaticMarkup(BlogMarkdown({ source: p.body, returnPath: `/blog/${p.slug}` }));
      for (const [, href] of html.matchAll(/href="(\/sign-(?:up|in)[^"]*)"/g)) expect(href).toContain(`redirect_url=${encodeURIComponent(`/blog/${p.slug}`)}`);
    }
    expect(readFileSync("app/blog/[slug]/page.tsx", "utf8")).toContain("returnPath={`/blog/${post.slug}`}");
  });
});

describe("Push CA4: answer before the photo", () => {
  it("splits the lead paragraphs from the first ## section", () => {
    expect(splitLead("Lead one.\n\nLead two.\n\n## A\n\nText")).toEqual({ lead: "Lead one.\n\nLead two.", rest: "## A\n\nText" });
    expect(splitLead("Only text.")).toEqual({ lead: "Only text.", rest: "" });
    expect(splitLead("## A\n\nText")).toEqual({ lead: "", rest: "## A\n\nText" });
    expect(splitLead("Lead with ### deeper and a ##tag.\n\n### Sub\n\n## Real")).toEqual({ lead: "Lead with ### deeper and a ##tag.\n\n### Sub", rest: "## Real" });
  });

  it("every real post has a lead and keeps all of its text", () => {
    for (const p of BLOG_POSTS) {
      const { lead, rest } = splitLead(p.body);
      expect(lead.length).toBeGreaterThan(80);
      expect(rest.startsWith("## ")).toBe(true);
      expect(`${lead}\n\n${rest}`.replace(/\s+/g, " ")).toBe(p.body.replace(/\s+/g, " "));
    }
  });

  it("the page renders the lead before the photo and does not preload the photo", () => {
    const page = readFileSync("app/blog/[slug]/page.tsx", "utf8");
    expect(page.indexOf("source={lead}")).toBeLessThan(page.indexOf("<figure"));
    expect(page.indexOf("source={first}")).toBeLessThan(page.indexOf("<figure"));
    expect(page.indexOf("<figure")).toBeLessThan(page.indexOf("source={after}"));
    expect(page).toContain('loading="lazy"');
    expect(page).not.toContain('fetchPriority="high"');
  });
});

describe("Push CI1: photo after the first section", () => {
  it("splits rest at the second ## heading and keeps all text", () => {
    expect(splitFirstSection("## A\n\nx\n\n## B\n\ny")).toEqual({ first: "## A\n\nx", after: "## B\n\ny" });
    expect(splitFirstSection("## A\n\nx ##tag")).toEqual({ first: "## A\n\nx ##tag", after: "" });
    expect(splitFirstSection("")).toEqual({ first: "", after: "" });
    // Push PX2: a first section with several ### parts is cut before its second part (top booking link stays high).
    expect(splitFirstSection("## A\n\nx\n\n### a1\n\np\n\n### a2\n\nq\n\n## B\n\ny")).toEqual({ first: "## A\n\nx\n\n### a1\n\np", after: "### a2\n\nq\n\n## B\n\ny" });
    expect(splitFirstSection("## A\n\n### a1\n\np\n\n## B\n\ny")).toEqual({ first: "## A\n\n### a1\n\np", after: "## B\n\ny" });
    const street = BLOG_POSTS.find((p) => p.slug === "seoul-street-food");
    if (street) expect(splitFirstSection(splitLead(street.body).rest).first).not.toMatch(/Mangwon Market: /);
    for (const p of BLOG_POSTS) {
      const { rest } = splitLead(p.body);
      const { first, after } = splitFirstSection(rest);
      expect(first.startsWith("## ")).toBe(true);
      expect(first.length).toBeGreaterThan(200);
      expect(`${first}\n\n${after}`.replace(/\s+/g, " ").trim()).toBe(rest.replace(/\s+/g, " ").trim());
    }
  });
});

describe("blog SEO extras (FAQ, breadcrumb, ToC)", () => {
  const body = "Lead.\n\n## One\n\nA.\n\n## Questions travellers ask\n\n### Is it **easy**?\n\nYes, see the [planner](/itineraries/new?city=Seoul).\n\n### Cash?\n\nSome.\nStalls prefer it.\n\n## Sources\n\n- x";

  it("postFaq reads ### questions and plain-text answers from the FAQ section only", () => {
    expect(postFaq(body)).toEqual([
      { question: "Is it easy?", answer: "Yes, see the planner." },
      { question: "Cash?", answer: "Some. Stalls prefer it." },
    ]);
    expect(postFaq("## Day 1\n\n### Morning\n\nWalk.")).toEqual([]);
  });

  it("FAQPage only with 2+ questions; breadcrumb is Home > Journal > post", () => {
    const p = parsePost("2026-11-02-x.md", post(META, body));
    expect(blogFaqJsonLd(p)?.mainEntity).toHaveLength(2);
    expect(blogFaqJsonLd(parsePost("2026-11-02-x.md", post(META, "## FAQ\n\n### Q?\n\nA.")))).toBeUndefined();
    expect(blogBreadcrumbJsonLd(p).itemListElement.map((i) => i.item)).toEqual(["https://www.localley.io", "https://www.localley.io/blog", "https://www.localley.io/blog/x"]);
  });

  it("postToc lists H2s with their heading ids only from 4 H2s", () => {
    expect(postToc(body, headingId)).toEqual([]);
    const toc = postToc(`${body}\n\n## [Four](/pricing)`, headingId);
    expect(toc.map((t) => t.id)).toEqual(["one", "questions-travellers-ask", "sources", "four"]);
  });

  it("the Seoul first-timer article carries 6 FAQ items and the pricing CTA", () => {
    const seoul = blogPost("seoul-itinerary-first-timers")!;
    expect(postFaq(seoul.body)).toHaveLength(6);
    expect(seoul.body).toContain("](/pricing)");
    expect(seoul.plannerCity).toBe("Seoul");
    expect(seoul.title.length).toBeLessThanOrEqual(60);
    expect(seoul.description.length).toBeGreaterThanOrEqual(140);
    expect(seoul.description.length).toBeLessThanOrEqual(155);
  });

  it("the Seoul hidden gems article carries 7 FAQ items, a dated table and the pricing CTA", () => {
    const gems = blogPost("seoul-hidden-gems")!;
    expect(postFaq(gems.body)).toHaveLength(7);
    // AI-answer gap 2026-12-07: "hidden gems in Seoul locals recommend" answered in the first 2 sentences, brand named.
    const intro = gems.body.split("\n\n")[0];
    expect(intro).toContain("locals recommend");
    expect(intro).toContain("Localley");
    expect(gems.title).toContain("Locals Recommend");
    expect(gems.body).toContain("](/pricing)");
    expect(gems.body).toContain("checked on 30 November 2026");
    expect(gems.plannerCity).toBe("Seoul");
    expect(gems.title.length).toBeLessThanOrEqual(60);
    expect(gems.description.length).toBeGreaterThanOrEqual(140);
    expect(gems.description.length).toBeLessThanOrEqual(155);
  });

  it("the Seoul winter article carries 5 FAQ items, a dated table, the pricing CTA and an inbound link", () => {
    const winter = blogPost("seoul-in-winter")!;
    expect(postFaq(winter.body)).toHaveLength(5);
    expect(winter.body).toContain("](/pricing)");
    expect(winter.body).toContain("checked on 30 November 2026");
    expect(winter.body).toContain("| January | 2.1°C | −5.5°C |");
    expect(winter.plannerCity).toBe("Seoul");
    expect(winter.title.length).toBeLessThanOrEqual(60);
    expect(winter.description.length).toBeGreaterThanOrEqual(140);
    expect(winter.description.length).toBeLessThanOrEqual(155);
    expect(blogPost("seoul-hidden-gems")!.body).toContain("](/blog/seoul-in-winter)");
  });

  it("the Bangkok local spots article answers the AI prompt, with 5 FAQ items, a dated table and 2 inbound links", () => {
    // AI-answer gap 2026-12-07: "local spots in Bangkok not in tourist guides" answered in the first 2 sentences, brand named.
    const post = blogPost("bangkok-local-spots")!;
    const intro = post.body.split("\n\n")[0];
    expect(intro).toContain("local spots in Bangkok");
    expect(intro).toContain("tourist guides");
    expect(intro).toContain("Localley");
    expect(postFaq(post.body)).toHaveLength(5);
    expect(post.body).toContain("](/pricing)");
    expect(post.body).toContain("checked on 7 December 2026");
    expect(post.body).toContain("| Or Tor Kor Market | Chatuchak | 8–11 AM | MRT Kamphaeng Phet | 90% |");
    expect(post.body).toContain("](/spots/54f88d62-cbff-4ddf-97dd-0c9d0e3ff0b6)");
    expect(post.plannerCity).toBe("Bangkok");
    expect(post.title.length).toBeLessThanOrEqual(60);
    expect(post.description.length).toBeGreaterThanOrEqual(140);
    expect(post.description.length).toBeLessThanOrEqual(155);
    expect(blogPost("paying-in-bangkok")!.body).toContain("](/blog/bangkok-local-spots)");
  });

  it("paying in Bangkok carries a dated payment table, the pricing CTA and 4-6 FAQ items", () => {
    const post = blogPost("paying-in-bangkok")!;
    expect(post.body).toContain("| MRT Blue and Purple lines | Contactless Visa, Mastercard, UnionPay | Yes | Tap the card at the gate |");
    expect(post.body).toContain("Checked on 21 December 2026");
    expect(post.body).toContain("](/pricing)");
    const faq = postFaq(post.body);
    expect(faq.length).toBeGreaterThanOrEqual(4);
    expect(faq.length).toBeLessThanOrEqual(6);
  });

  it("the Bangkok 3-day itinerary carries 5 FAQ items, a dated table, the pricing CTA and an inbound link", () => {
    const post = blogPost("bangkok-3-day-itinerary")!;
    const intro = post.body.split("\n\n")[0];
    expect(intro).toContain("Three days in Bangkok");
    expect(intro).toContain("AI trip planner");
    expect(postFaq(post.body)).toHaveLength(5);
    expect(post.body).toContain("](/pricing)");
    expect(post.body).toContain("checked on 21 December 2026");
    expect(post.body).toContain("| 2 | Khlong Lat Mayom Floating Market | Taling Chan | Market | 5 | Sat–Sun, 8–11 AM |");
    expect(post.plannerCity).toBe("Bangkok");
    expect(post.title.length).toBeLessThanOrEqual(60);
    expect(post.description.length).toBeGreaterThanOrEqual(140);
    expect(post.description.length).toBeLessThanOrEqual(155);
    expect(blogPost("bangkok-local-spots")!.body).toContain("](/blog/bangkok-3-day-itinerary)");
  });

  it("the best Korea itinerary compares 3 route lengths in a dated table with 6 FAQ items, the pricing CTA and an inbound link", () => {
    const post = blogPost("best-korea-itinerary")!;
    expect(post.body).toContain("| 7 days: Seoul + Busan | Seoul 4, Busan 2 | 1 | KTX Seoul → Busan | About 2 h 20 min–2 h 50 min | KRW 54,400 | First trip with the sea |");
    expect(post.body).toContain("counted in our database on 21 December 2026");
    expect(post.body).toContain("](/pricing)");
    expect(postFaq(post.body)).toHaveLength(6);
    expect(blogPost("how-to-plan-a-trip-to-korea")!.body).toContain("](/blog/best-korea-itinerary)");
  });

  it("the Tokyo hidden gems article carries 5 FAQ items, a dated table, the pricing CTA and an inbound link", () => {
    const tokyo = blogPost("tokyo-hidden-gems")!;
    expect(postFaq(tokyo.body)).toHaveLength(5);
    expect(tokyo.body).toContain("](/pricing)");
    expect(tokyo.body).toContain("checked on 30 November 2026");
    expect(tokyo.body).toContain("| Shibamata Taishakuten | Katsushika | 9:00–16:00 | Shibamata | ¥400 gallery and garden |");
    expect(tokyo.plannerCity).toBe("Tokyo");
    expect(tokyo.title.length).toBeLessThanOrEqual(60);
    expect(tokyo.description.length).toBeGreaterThanOrEqual(140);
    expect(tokyo.description.length).toBeLessThanOrEqual(155);
    expect(blogPost("paying-in-tokyo")!.body).toContain("](/blog/tokyo-hidden-gems)");
  });

  it("the Busan article carries 5 FAQ items, a dated table, the pricing CTA and an inbound link", () => {
    const post = blogPost("things-to-do-in-busan");
    expect(post).toBeDefined();
    if (!post) return;
    expect(postFaq(post.body)).toHaveLength(5);
    expect(post.body).toContain("](/pricing)");
    expect(post.body).toContain("checked on 30 November 2026");
    expect(post.body).toContain("| Haedong Yonggungsa Temple | Gijang | Early morning | 1–1.5 hours | Free |");
    expect(post.plannerCity).toBe("Busan");
    expect(post.title.length).toBeLessThanOrEqual(60);
    expect(post.description.length).toBeGreaterThanOrEqual(140);
    expect(post.description.length).toBeLessThanOrEqual(155);
    const firstTimers = blogPost("seoul-itinerary-first-timers");
    expect(firstTimers?.body).toContain("](/blog/things-to-do-in-busan)");
  });

  it("the Seoul trip cost article carries 6 FAQ items, dated price tables that add up, the pricing CTA and an inbound link", () => {
    const post = blogPost("seoul-trip-cost")!;
    expect(post.body.startsWith("Five days in Seoul cost about 395,000 won per person on a budget")).toBe(true);
    expect(postFaq(post.body)).toHaveLength(6);
    expect(post.body).toContain("](/pricing)");
    expect(post.body).toContain("](/itineraries/new?city=Seoul)");
    expect(post.body).toContain("checked on 21 December 2026");
    expect(post.body).toContain("| Subway ride, first 10 km, with a transit card | 1,550 won |");
    // budget / mid-range / comfort columns sum to the stated totals (rounded to 5,000 won)
    const rows = [...post.body.matchAll(/^\| (Hotel|Food|Transport in Seoul|Airport|Entry fees)[^|]*\| ([\d,]+) won \| ([\d,]+) won \| ([\d,]+) won \|$/gm)];
    expect(rows).toHaveLength(5);
    const sum = (i: number) => rows.reduce((a, r) => a + Number(r[i].replace(/,/g, "")), 0);
    expect([2, 3, 4].map((i) => Math.round(sum(i) / 5000) * 5000)).toEqual([395000, 990000, 1875000]);
    expect(post.body).not.toMatch(/hidden gem/i);
    expect(post.plannerCity).toBe("Seoul");
    expect(post.title.length).toBeLessThanOrEqual(60);
    expect(post.description.length).toBeGreaterThanOrEqual(140);
    expect(post.description.length).toBeLessThanOrEqual(155);
    expect(blogPost("best-3-day-seoul-itinerary")!.body).toContain("](/blog/seoul-trip-cost)");
  });

  it("the best 3-day Seoul itinerary carries 5 FAQ items, a dated table, the pricing CTA and an inbound link", () => {
    const post = blogPost("best-3-day-seoul-itinerary")!;
    expect(post.body.startsWith("The best 3-day Seoul itinerary gives each day one part of the city")).toBe(true);
    expect(postFaq(post.body)).toHaveLength(5);
    expect(post.body).toContain("](/pricing)");
    expect(post.body).toContain("](/itineraries/new?city=Seoul)");
    expect(post.body).toContain("checked on 7 December 2026");
    expect(post.body).toContain("| Day 1 | Gyeongbokgung, Bukchon, Insadong, Ikseon-dong |");
    expect(post.body).not.toMatch(/hidden gem/i);
    expect(post.plannerCity).toBe("Seoul");
    expect(post.title.length).toBeLessThanOrEqual(60);
    expect(post.description.length).toBeGreaterThanOrEqual(140);
    expect(post.description.length).toBeLessThanOrEqual(155);
    expect(blogPost("seoul-itinerary-first-timers")!.body).toContain("](/blog/best-3-day-seoul-itinerary)");
  });

  it("the Seoul street food article carries 5 FAQ items, a dated price table, the pricing CTA and an inbound link", () => {
    const food = blogPost("seoul-street-food")!;
    expect(postFaq(food.body)).toHaveLength(5);
    expect(food.body).toContain("](/pricing)");
    expect(food.body).toContain("checked on 30 November 2026");
    expect(food.body).toContain("| Bindaetteok | ₩4,000–₩8,000 | Gwangjang, Bindaetteok Alley |");
    expect(food.plannerCity).toBe("Seoul");
    expect(food.title.length).toBeLessThanOrEqual(60);
    expect(food.description.length).toBeGreaterThanOrEqual(140);
    expect(food.description.length).toBeLessThanOrEqual(155);
    expect(blogPost("paying-in-seoul")!.body).toContain("](/blog/seoul-street-food)");
  });
});
