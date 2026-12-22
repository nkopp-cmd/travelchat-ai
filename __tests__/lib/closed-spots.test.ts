import { describe, expect, it } from "vitest";
import { CLOSED_SPOT_NAME_PATTERNS, isClosedSpotName } from "@/lib/spots/closed-spots";
import { isDeadSource } from "@/lib/spots/dead-sources";
import { mergeSpotSources } from "@/lib/spots/guide";
import { canOpenPublicSpotPage, PUBLIC_SPOT_NAME_EXCLUSION_PATTERNS, shouldShowPublicSpot } from "@/lib/spots/public-quality";

describe("closed spots", () => {
  it("leaves lists and the planner but keeps the spot page", () => {
    for (const name of ["Shikishima Onsen", "nhk studio park", "Vietnam National Museum of History (Trang Tien Site)"]) {
      expect(shouldShowPublicSpot({ name: { en: name } })).toBe(false);
      expect(canOpenPublicSpotPage({ name: { en: name } })).toBe(true);
    }
  });

  it("matches whole names only", () => {
    for (const name of ["Far East Cafe Seoul", "Homi Villa Garden", "Vietnam National Museum of History", "NHK Museum of Broadcasting"]) {
      expect(isClosedSpotName(name)).toBe(false);
      expect(shouldShowPublicSpot({ name })).toBe(true);
    }
  });

  it("feeds the SQL filter within the D1 limits (50-byte LIKE, 100 binds)", () => {
    for (const pattern of CLOSED_SPOT_NAME_PATTERNS) {
      expect(PUBLIC_SPOT_NAME_EXCLUSION_PATTERNS).toContain(pattern);
      expect(Buffer.byteLength(pattern)).toBeLessThanOrEqual(50);
      expect(pattern.replace(/%$/, "")).not.toMatch(/[%_]/);
    }
    expect(PUBLIC_SPOT_NAME_EXCLUSION_PATTERNS.length).toBeLessThan(80);
  });
});

describe("dead sources", () => {
  it("drops dead links from the sources list and keeps live ones", () => {
    expect(isDeadSource("https://narashikanko.or.jp/wp-content/uploads/2024/12/7fef9e4a30564516e26ed482b4be779b.pdf#page=6")).toBe(true);
    expect(isDeadSource("https://www.ubereats.com/jp/store/%E3%82%A4/QQAzFTOwV5-RDUuyz3Rtfg")).toBe(true);
    expect(isDeadSource("https://www.gotokyo.org/en/spot/842/index.html")).toBe(false);
    expect(mergeSpotSources([
      { title: "Dead", url: "https://museumofillusions.my/" },
      { title: "Live", url: "https://www.gotokyo.org/en/spot/842/index.html" },
    ]).map((s) => s.title)).toEqual(["Live"]);
  });
});
