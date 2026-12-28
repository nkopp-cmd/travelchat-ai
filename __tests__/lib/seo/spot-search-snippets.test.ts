import { describe, expect, it } from "vitest";
import { spotSearchSnippet, spotSearchSnippetIds } from "@/lib/seo/spot-search-snippets";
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
  it("UC2: answers opening hours and what is near Min Buri Market", () => {
    const qs = spotSearchSnippet(MIN_BURI)!.faq!.map((f) => f.question.toLowerCase());
    expect(qs).toContain("what time does min buri market open?");
    expect(qs).toContain("what is near min buri market?");
  });
  it("answers the Indra Square and Indra Market searches", () => {
    const s = spotSearchSnippet("d2b8807f-0acc-4b19-8d8a-858be3935933")!;
    expect(s.title).toContain("Indra Square");
    expect(s.title).toContain("Indra Market");
    expect(s.description.length).toBeGreaterThanOrEqual(140);
    expect(s.description.length).toBeLessThanOrEqual(155);
    const qs = s.faq!.map((f) => f.question.toLowerCase()).join(" ");
    for (const q of ["indra square in bangkok", "buy at indra market bangkok", "time does indra square open"]) expect(qs).toContain(q);
    for (const f of s.faq!) expect(bannedPhrases(`${f.question} ${f.answer}`)).toEqual([]);
  });
  it("also answers the 'minburi market' spelling", () => {
    const s = spotSearchSnippet(MIN_BURI)!;
    expect(s.title.toLowerCase()).toContain("minburi");
    expect(s.faq!.some((f) => f.question.toLowerCase().includes("minburi market"))).toBe(true);
  });
  it("QI1: every entry fits 65 chars after pageMeta adds ' | Localley' (seo-check limit)", () => {
    const ids = spotSearchSnippetIds();
    expect(ids.length).toBeGreaterThan(20);
    for (const id of ids) {
      const s = spotSearchSnippet(id)!;
      expect(`${s.title} | Localley`.length, s.title).toBeLessThanOrEqual(65);
      expect(s.description.length, s.title).toBeGreaterThanOrEqual(50);
      expect(s.description.length, s.title).toBeLessThanOrEqual(160);
    }
  });
  it("keeps titles and descriptions inside the snippet limits for every entry", () => {
    for (const id of [MIN_BURI, "5558e39d-7b2d-4a94-a819-e0993022637d", "5c9d082a-2a4c-45ba-a8ea-fbf860cb0194", "1bd9ec9e-8f7f-4ebc-ba54-9451db55ed3f"]) {
      const s = spotSearchSnippet(id)!;
      expect(s.title.length).toBeLessThanOrEqual(60);
      expect(s.description.length).toBeLessThanOrEqual(160);
    }
  });
  it("QB1+QB3+QC2: spot snippets name the spot, fit the limits and keep FAQ answers clean", () => {
    const sg: [string, string][] = [
      ["39d9136c-ffc7-487b-a4c1-16ba59972f58", "bedok mall"],
      ["151e1445-1a0e-4ac8-9253-c420dd3f3ce3", "pioneer mall"],
      ["92e6e01e-7fab-4229-8ef3-078a31b4e03f", "clementi mall"],
      ["68ef887f-e16b-467d-a0c5-a97cdbc6702f", "chestnut nature park"],
      ["60e438cc-3c59-4c3b-bcb1-e3df9d7cdb4d", "clementi 448"],
      ["4786861e-d5d8-45a6-80b0-73d968f8a1a8", "amk hub"],
      ["4f78a93f-83cf-4f85-a8bb-8f51c672223b", "haig road"],
      // QB3
      ["7662a412-8cc4-4d5c-a17c-080743b97313", "gillman barracks"],
      ["a5c1cd14-edbc-4002-8df1-0346eda5db69", "ang mo kio town garden west"],
      ["5fb16bb3-eb18-4348-b084-7deda7e09493", "jin feng lu rou fan"],
      ["b4f284c2-df77-4744-a6de-79aec7b582e5", "tim ho wan"],
      ["85e9f222-6a4f-4a74-b68a-a087c8f0f7c1", "soi rambuttri"],
      // QC2
      ["0e6ea773-043c-4dc5-bb33-774383212d53", "bedok reservoir park"],
      ["15186257-a2a5-441e-8680-90cb399631f3", "taipei 101"],
      ["39ae8bb8-6273-4f75-9ade-88b57d950822", "redhill market"],
      ["45dc723e-71b7-44bc-bc85-efcd35debf10", "tampines central park"],
      ["d545228b-534b-47fa-bdc1-9a0e39ee2298", "everton park hdb food centre"],
    ];
    for (const [id, name] of sg) {
      const s = spotSearchSnippet(id)!;
      expect(s.title.length).toBeLessThanOrEqual(60);
      expect(s.title.toLowerCase()).toContain(name);
      expect(s.description.length).toBeGreaterThanOrEqual(140);
      expect(s.description.length).toBeLessThanOrEqual(155);
      expect(s.description.toLowerCase()).toContain(name);
      expect(s.faq!.length).toBeGreaterThanOrEqual(2);
      for (const f of s.faq!) {
        expect(f.answer.length).toBeGreaterThan(40);
        expect(bannedPhrases(`${s.title} ${s.description} ${f.question} ${f.answer}`)).toEqual([]);
      }
    }
  });
  it("returns nothing for an unknown spot", () => {
    expect(spotSearchSnippet("00000000-0000-0000-0000-000000000000")).toBeUndefined();
  });
  it("2026-12-14: Corner Theater keeps its Busan intent and answers 'bruin theater' in an FAQ line", () => {
    const s = spotSearchSnippet("cf1afaba-551b-4706-b48b-7d99b0f9b832")!;
    expect(s.title.toLowerCase()).toContain("corner theater busan");
    expect(`${s.title} | Localley`.length).toBeLessThanOrEqual(65);
    expect(s.description.toLowerCase().startsWith("corner theater is")).toBe(true);
    expect(s.description.length).toBeGreaterThanOrEqual(140);
    expect(s.description.length).toBeLessThanOrEqual(155);
    const bruin = s.faq!.find((f) => f.question.toLowerCase().includes("bruin theater"))!;
    expect(bruin.answer.startsWith("No.")).toBe(true);
    for (const f of s.faq!) expect(bannedPhrases(`${f.question} ${f.answer}`)).toEqual([]);
  });
});
