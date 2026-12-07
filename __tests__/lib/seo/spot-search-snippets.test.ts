import { describe, expect, it } from "vitest";
import { spotSearchSnippet } from "@/lib/seo/spot-search-snippets";
import { bannedPhrases } from "@/lib/spots/guide";

// shared/seo/ARTICLE.md: title <= 60, meta 140-155 with the answer, an FAQ line per query answered first.
const MIN_BURI = "54f88d62-cbff-4ddf-97dd-0c9d0e3ff0b6";

describe("spot search snippets", () => {
  it("targets 'min buri market' in title, meta and FAQ", () => {
    const s = spotSearchSnippet(MIN_BURI)!;
    expect(s.title.length).toBeLessThanOrEqual(60);
    expect(s.description.length).toBeGreaterThanOrEqual(140);
    expect(s.description.length).toBeLessThanOrEqual(155);
    expect(s.title.toLowerCase()).toContain("min buri market");
    expect(s.description.toLowerCase().startsWith("min buri market is")).toBe(true);
    expect(s.faq?.length).toBeGreaterThan(0);
    for (const f of s.faq!) {
      expect(f.question.toLowerCase()).toContain("min buri market");
      expect(f.answer.length).toBeGreaterThan(40);
      expect(bannedPhrases(`${f.question} ${f.answer}`)).toEqual([]);
    }
  });
  it("also answers the 'minburi market' spelling", () => {
    const s = spotSearchSnippet(MIN_BURI)!;
    expect(s.title.toLowerCase()).toContain("minburi");
    expect(s.faq!.some((f) => f.question.toLowerCase().includes("minburi market"))).toBe(true);
  });
  it("keeps titles and descriptions inside the snippet limits for every entry", () => {
    for (const id of [MIN_BURI, "5558e39d-7b2d-4a94-a819-e0993022637d", "5c9d082a-2a4c-45ba-a8ea-fbf860cb0194", "1bd9ec9e-8f7f-4ebc-ba54-9451db55ed3f"]) {
      const s = spotSearchSnippet(id)!;
      expect(s.title.length).toBeLessThanOrEqual(60);
      expect(s.description.length).toBeLessThanOrEqual(160);
    }
  });
  it("returns nothing for an unknown spot", () => {
    expect(spotSearchSnippet("00000000-0000-0000-0000-000000000000")).toBeUndefined();
  });
});
