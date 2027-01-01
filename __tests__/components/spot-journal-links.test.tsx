import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { SpotJournalLinks } from "../../components/blog/spot-journal-links";
import { BLOG_POSTS, spotJournalMap, spotJournalPosts, spotPagePosts, type BlogPost } from "../../lib/blog/posts";

const GWANGJANG = "7f258ce1-b46c-4ab7-96ce-02a5fe5d6b67";
const OTHER = "aee0ec5d-577b-4e3a-ab5e-d92c4b743202";
const p = (slug: string, published: string, body: string): BlogPost => ({ slug, file: `${published}-${slug}.md`, title: `T ${slug}`, description: "", published, updated: published, body });

describe("spot -> Journal posts map (push FD3)", () => {
  const posts = [
    p("old", "2026-11-01", `See [Gwangjang](/spots/${GWANGJANG}) and [again](/spots/${GWANGJANG}).`),
    p("new", "2026-11-20", `[Market](/spots/${GWANGJANG}#tips), [Mangwon](/spots/${OTHER}).`),
    p("none", "2026-11-25", "No spot links, only [all spots](/spots) and /spots/not-a-uuid."),
  ];

  it("maps each linked spot to its posts, newest first, each post once", () => {
    const map = spotJournalMap(posts);
    expect(map.get(GWANGJANG)?.map((x) => x.slug)).toEqual(["new", "old"]);
    expect(map.get(OTHER)?.map((x) => x.slug)).toEqual(["new"]);
    expect(map.size).toBe(2);
  });

  it("limits the list and returns none for an unlinked spot", () => {
    expect(spotJournalPosts(GWANGJANG, 1, posts).map((x) => x.slug)).toEqual(["new"]);
    expect(spotJournalPosts("00000000-0000-0000-0000-000000000000", 4, posts)).toEqual([]);
  });

  it("every spot id in the bundled bodies is in the map with that post", () => {
    const map = spotJournalMap();
    for (const post of BLOG_POSTS) {
      for (const m of post.body.matchAll(/\]\(\/spots\/([0-9a-f-]{36})\)/g)) expect(map.get(m[1])).toContain(post);
    }
    expect(spotJournalPosts(GWANGJANG).length).toBeGreaterThanOrEqual(2);
  });

  it("renders post titles linking /blog/<slug>, and nothing for a spot without posts", () => {
    const html = renderToStaticMarkup(<SpotJournalLinks spotId={GWANGJANG} />);
    expect(html).toContain('data-testid="spot-journal"');
    expect(html).toContain("In the Journal");
    for (const post of spotJournalPosts(GWANGJANG)) expect(html).toContain(`href="/blog/${post.slug}"`);
    expect(renderToStaticMarkup(<SpotJournalLinks spotId="00000000-0000-0000-0000-000000000000" />)).toBe("");
  });

  it("the spot page renders the block with its city and planner city", () => {
    const src = readFileSync("app/spots/[id]/page.tsx", "utf8");
    expect(src).toMatch(/<SpotJournalLinks\s+spotId=\{spot\.id\}\s+city=/);
    expect(src).toContain("offeredPlannerCities?.has(plannerCity) ? plan.href");
  });

  it("push FG1: a spot without posts shows its city's guides, max 4, plus Plan it", () => {
    const NONE = "00000000-0000-0000-0000-000000000000";
    const bangkok = { name: "Bangkok", slug: "bangkok" };
    const html = renderToStaticMarkup(<SpotJournalLinks spotId={NONE} city={bangkok} planHref={`/itineraries/new?spot=${NONE}&city=Bangkok`} />);
    expect(html).toContain("Travel guides from the Journal");
    const hrefs = [...html.matchAll(/href="(\/blog\/[^"]+)"/g)].map((m) => m[1]);
    expect(hrefs.length).toBe(4);
    expect(html).toContain("/blog/paying-in-bangkok");
    expect(html).toContain(`href="/itineraries/new?spot=${NONE}&amp;city=Bangkok"`);
    // no planner city -> no Plan it link; no city -> nothing
    expect(renderToStaticMarkup(<SpotJournalLinks spotId={NONE} city={bangkok} />)).not.toContain("/itineraries/new");
    expect(renderToStaticMarkup(<SpotJournalLinks spotId={NONE} city={null} />)).toBe("");
  });

  it("push FG1: a spot with its own posts keeps 'In the Journal' and gets no Plan it", () => {
    const html = renderToStaticMarkup(<SpotJournalLinks spotId={GWANGJANG} city={{ name: "Seoul", slug: "seoul" }} planHref="/itineraries/new?city=Seoul" />);
    expect(html).toContain("In the Journal");
    expect(html).not.toContain("guides from the Journal");
    expect(html).not.toContain("/itineraries/new");
  });

  it("R2: own posts first, then rotated city guides, so spot pages together link every guide of the city", () => {
    const seoul = { name: "Seoul", slug: "seoul" };
    const own = spotJournalPosts(GWANGJANG);
    expect(spotPagePosts(GWANGJANG, seoul).slice(0, own.length)).toEqual(own);
    expect(spotPagePosts(GWANGJANG, null)).toEqual(own);
    const seen = new Set<string>();
    for (let i = 0; i < 300; i++) {
      const list = spotPagePosts(randomUUID(), seoul);
      expect(list).toHaveLength(4);
      expect(new Set(list).size).toBe(4);
      for (const post of list) seen.add(post.slug);
    }
    for (const post of BLOG_POSTS.filter((x) => x.plannerCity === "Seoul")) expect(seen).toContain(post.slug);
    const id = randomUUID();
    expect(spotPagePosts(id, seoul)).toEqual(spotPagePosts(id, seoul));
  });

  it("push HN2: the Nearby block lists the close spots first and labels the city-wide photo cards as similar", () => {
    const src = readFileSync("app/spots/[id]/page.tsx", "utf8");
    const close = src.indexOf(">Close by</h3>"), similar = src.indexOf("`Similar in ${knownCity}`");
    expect(close).toBeGreaterThan(0);
    expect(similar).toBeGreaterThan(close);
    expect(src).not.toContain("Also close by");
  });
});
