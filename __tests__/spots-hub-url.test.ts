import { describe, expect, it } from "vitest";
import { cityHubPath, hubCityFromPath, listingParams, spotsListingHref } from "@/lib/spots/hub-url";

// Push FF1: city hubs moved from /spots?city=<slug> to /spots/city/<slug>.
describe("spots hub URLs (Push FF1)", () => {
  it("builds and reads the hub path", () => {
    expect(cityHubPath("seoul")).toBe("/spots/city/seoul");
    expect(hubCityFromPath("/spots/city/seoul")).toBe("seoul");
    expect(hubCityFromPath("/spots/city/seoul/")).toBe("seoul");
    expect(hubCityFromPath("/spots")).toBeNull();
    expect(hubCityFromPath("/spots/a-z/seoul")).toBeNull();
    expect(hubCityFromPath(null)).toBeNull();
  });

  it("folds the path city into the filters without overriding an explicit query", () => {
    expect(listingParams("/spots/city/tokyo", "category=Food").toString()).toBe("category=Food&city=tokyo");
    expect(listingParams("/spots", "city=seoul").get("city")).toBe("seoul");
    expect(listingParams("/spots/city/tokyo", "city=seoul").get("city")).toBe("seoul");
  });

  it("moves a valid city into the path and keeps the other filters", () => {
    expect(spotsListingHref("city=seoul")).toBe("/spots/city/seoul");
    expect(spotsListingHref("city=seoul&category=Food&page=2")).toBe("/spots/city/seoul?category=Food&page=2");
    expect(spotsListingHref(new URLSearchParams("view=map"))).toBe("/spots?view=map");
    expect(spotsListingHref("")).toBe("/spots");
  });

  it("keeps an invalid city as a query and never builds a path from it", () => {
    expect(spotsListingHref("city=Seoul")).toBe("/spots?city=Seoul");
    expect(spotsListingHref("city=..%2Fadmin")).toBe("/spots?city=..%2Fadmin");
  });
});
