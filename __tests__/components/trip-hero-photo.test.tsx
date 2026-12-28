import { existsSync, readFileSync } from "node:fs";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { HeroSection } from "@/components/itinerary/hero-section";
import { CITY_HERO_WIDTHS, getCityHeroSrcSet } from "@/lib/city-images";

describe("trip hero photo", () => {
  it("has every static file for every city photo", () => {
    const ids = [...readFileSync("lib/city-images.ts", "utf8").matchAll(/https:\/\/images\.[^"]*\/([\w-]+?)(?:\.jpeg)?"/g)].map((match) => match[1]);
    expect(ids.length).toBeGreaterThan(40);
    const missing = ids.flatMap((id) => CITY_HERO_WIDTHS.map((width) => `public/images/city-hero/v1-${id}-${width}.avif`)).filter((path) => !existsSync(path));
    expect(missing).toEqual([]);
  });

  it("preloads the static photo and never uses the resize route for it", () => {
    const html = renderToString(<HeroSection title="Trip" city="Hong Kong, China" days={3} />);
    expect(html).toContain("/images/city-hero/v1-photo-1536599018102-9f803c140fc1-750.avif 750w");
    expect(html).toMatch(/<link rel="preload"[^>]*type="image\/avif"/);
    expect(html).not.toMatch(/_next\/image[^"]*w%3D1[28]00/);
  });

  it("finds the file of a Pexels photo too", () => {
    expect(getCityHeroSrcSet("Busan")).toContain("/images/city-hero/v1-pexels-photo-37448900-750.avif 750w");
  });

  it("shows no photo for an unknown city", () => {
    expect(getCityHeroSrcSet("Atlantis")).toBeNull();
    expect(renderToString(<HeroSection title="Trip" city="Atlantis" days={1} />)).not.toContain("<picture");
  });
});
