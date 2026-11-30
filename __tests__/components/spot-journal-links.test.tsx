import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SpotJournalLinks } from "../../components/blog/spot-journal-links";
import { BLOG_POSTS, spotJournalMap, spotJournalPosts, type BlogPost } from "../../lib/blog/posts";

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

  it("the spot page renders the block", () => {
    const src = readFileSync("app/spots/[id]/page.tsx", "utf8");
    expect(src).toContain("<SpotJournalLinks spotId={spot.id} />");
  });
});
