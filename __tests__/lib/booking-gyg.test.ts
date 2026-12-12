import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { gygCityGoHref, gygCitySearchUrl, gygCityToursUrl, gygGoSource, gygDayLink, gygFoodTourUrl, gygPartnerId, gygBeautyTourUrl, gygSpaUrl, gygSpotLink, BEAUTY_TOUR_CITIES, SPA_BOOKABLE_CITIES, gygSpotSearchUrl, isBookableRide, isFoodSpotCategory, isGygSpotCategory } from "@/lib/booking/gyg";

describe("gygPartnerId (booking plan B7)", () => {
  it("returns the real id and never the placeholder", () => {
    expect(gygPartnerId({ GETYOURGUIDE_PARTNER_ID: " AB12CDE " })).toBe("AB12CDE");
    for (const v of [undefined, "", "localley", "LOCALLEY", "a b", "x"]) {
      expect(gygPartnerId({ GETYOURGUIDE_PARTNER_ID: v })).toBeNull();
    }
  });
});

describe("gygSpotSearchUrl (Push DR1)", () => {
  const palace = { name: "Gyeongbokgung Palace", category: "Palace", city: "Seoul" };

  it("builds a GetYourGuide search link with our partner id", () => {
    const url = new URL(gygSpotSearchUrl(palace, "AB12CDE")!);
    expect(url.origin).toBe("https://www.getyourguide.com");
    expect(url.searchParams.get("q")).toBe("Gyeongbokgung Palace Seoul");
    expect(url.searchParams.get("partner_id")).toBe("AB12CDE");
    expect(url.searchParams.get("cmp")).toBe("localley-spot");
  });

  it("gives no link without a partner id, for free places or for non-landmark categories", () => {
    expect(gygSpotSearchUrl(palace, null)).toBeNull();
    expect(gygSpotSearchUrl({ name: "Seoul Forest", category: "Park", city: "Seoul" }, "AB12CDE")).toBeNull();
    expect(gygSpotSearchUrl({ name: "Cafe Onion", category: "Cafe", city: "Seoul" }, "AB12CDE")).toBeNull();
    expect(gygSpotSearchUrl({ name: "Bar X", category: "Bar", city: "Tokyo" }, "AB12CDE")).toBeNull();
    expect(gygSpotSearchUrl({ ...palace, city: "" }, "AB12CDE")).toBeNull();
    expect(isGygSpotCategory("Theme Park")).toBe(true);
  });

  it("property: every link carries the partner id and never the placeholder", () => {
    fc.assert(fc.property(fc.string({ minLength: 1, maxLength: 60 }), fc.string({ minLength: 1, maxLength: 30 }), (name, city) => {
      const url = gygSpotSearchUrl({ name, category: "Museum", city }, gygPartnerId({ GETYOURGUIDE_PARTNER_ID: "AB12CDE" }));
      if (url === null) return true;
      const u = new URL(url);
      return u.hostname === "www.getyourguide.com" && u.searchParams.get("partner_id") === "AB12CDE";
    }));
  });

    it("day link: picks the top-scored bookable stop and skips free or non-landmark stops", () => {
        const day = [
            { name: "Cafe Onion", category: "Cafe", localleyScore: 9 },
            { name: "Gyeongbokgung Palace", category: "Palace", localleyScore: 4 },
            { name: "National Museum of Korea", type: "Museum", localleyScore: 5 },
            { name: "Seoul Forest", category: "Park", localleyScore: 8 },
        ];
        const link = gygDayLink(day, "Seoul", "AB12CDE")!;
        expect(link.spotName).toBe("National Museum of Korea");
        const url = new URL(link.url);
        expect(url.searchParams.get("q")).toBe("National Museum of Korea Seoul");
        expect(url.searchParams.get("cmp")).toBe("localley-day");
        expect(gygDayLink(day.slice(0, 1), "Seoul", "AB12CDE")).toBeNull();
        expect(gygDayLink(day, "Seoul", null)).toBeNull();
        expect(gygDayLink([{ name: "A Temple", category: "Temple" }, { name: "B Tower", category: "Tower" }], "Tokyo", "AB12CDE")!.spotName).toBe("A Temple");
    });
});

describe("gygFoodTourUrl / gygSpotLink (Push GC2)", () => {
  it("gives a food spot one city food-tour search with our partner id", () => {
    for (const category of ["Food", "Cafe", "Street Food", "Restaurant", "Bakery"]) {
      const url = new URL(gygFoodTourUrl({ name: "Gwangjang Market Stall", category, city: "Seoul" }, "AB12CDE")!);
      expect(url.hostname).toBe("www.getyourguide.com");
      expect(url.searchParams.get("q")).toBe("Seoul food tour");
      expect(url.searchParams.get("partner_id")).toBe("AB12CDE");
      expect(url.searchParams.get("cmp")).toBe("localley-spot-food");
    }
  });

  it("returns null without a partner id, a city or a food category", () => {
    expect(gygFoodTourUrl({ name: "Cafe Onion", category: "Cafe", city: "Seoul" }, null)).toBeNull();
    expect(gygFoodTourUrl({ name: "Cafe Onion", category: "Cafe", city: " " }, "AB12CDE")).toBeNull();
    for (const category of ["Park", "Bar", "Nightlife", "Museum", "", null]) {
      expect(gygFoodTourUrl({ name: "X", category, city: "Seoul" }, "AB12CDE")).toBeNull();
    }
  });

  it("prefers the landmark search, else the food tour, else nothing", () => {
    expect(gygSpotLink({ name: "Gyeongbokgung Palace", category: "Palace", city: "Seoul" }, "AB12CDE")?.kind).toBe("spot");
    expect(gygSpotLink({ name: "Cafe Onion", category: "Cafe", city: "Seoul" }, "AB12CDE")?.kind).toBe("food");
    expect(gygSpotLink({ name: "Seoul Forest", category: "Park", city: "Seoul" }, "AB12CDE")).toBeNull();
    expect(gygSpotLink({ name: "Cafe Onion", category: "Cafe", city: "Seoul" }, null)).toBeNull();
  });

  it("property: a food link always carries the partner id and the food campaign, never the spot name", () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 1, maxLength: 40 }),
        fc.constantFrom("Food", "Cafe", "Street Food", "Restaurant", "Dessert"),
        fc.constantFrom("Seoul", "Tokyo", "Bangkok", "Singapore"),
        (name, category, city) => {
          const link = gygSpotLink({ name, category, city }, "AB12CDE");
          expect(link?.kind).toBe("food");
          const url = new URL(link!.url);
          expect(url.searchParams.get("partner_id")).toBe("AB12CDE");
          expect(url.searchParams.get("cmp")).toBe("localley-spot-food");
          expect(url.searchParams.get("q")).toBe(`${city} food tour`);
          expect(isFoodSpotCategory(category)).toBe(true);
        },
      ),
    );
  });
});

describe("gygCityToursUrl (Push GC1)", () => {
  it("builds a city search with our partner id for a blog post city", () => {
    const url = new URL(gygCityToursUrl("Chiang Mai", "AB12CDE")!);
    expect(url.origin + url.pathname).toBe("https://www.getyourguide.com/s/");
    expect(url.searchParams.get("q")).toBe("Chiang Mai");
    expect(url.searchParams.get("partner_id")).toBe("AB12CDE");
    expect(url.searchParams.get("cmp")).toBe("localley-blog");
    expect(gygCityGoHref("Chiang Mai")).toBe("/go/gyg?city=Chiang+Mai");
    // Push GC3: help guides add their source; blog hrefs stay unchanged.
    expect(gygCityGoHref("South Korea", "help")).toBe("/go/gyg?city=South+Korea&src=help");
    expect(gygCityGoHref("Tokyo", "trending")).toBe("/go/gyg?city=Tokyo&src=trending");
    expect(gygCityGoHref("Seoul", "blog-top")).toBe("/go/gyg?city=Seoul&src=blog-top");
    expect(gygCityGoHref("Tokyo", "trending-top")).toBe("/go/gyg?city=Tokyo&src=trending-top");
    expect(gygCityGoHref("Busan", "city-top")).toBe("/go/gyg?city=Busan&src=city-top");
    expect(gygCityGoHref("Seoul", "spot-top")).toBe("/go/gyg?city=Seoul&src=spot-top");
    expect(new URL(gygCityToursUrl("South Korea", "AB12CDE", "help")!).searchParams.get("cmp")).toBe("localley-help");
  });

  it("gives no link without a partner id or for a value that is not a city name", () => {
    expect(gygCityToursUrl("Seoul", null)).toBeNull();
    for (const bad of [null, undefined, "", "Seoul<script>", "https://evil.example", "A".repeat(41), "ıstanbul", "Seoul1", "a b c d e"]) {
      expect(gygCityToursUrl(bad, "AB12CDE")).toBeNull();
    }
  });

  it("accepts any letter case and extra spaces, and searches the title-cased name (Push GC5)", () => {
    for (const [input, name] of [["seoul", "Seoul"], ["SEOUL", "Seoul"], ["sEoUl", "Seoul"], ["new york", "New York"], ["  chiang   mai ", "Chiang Mai"], ["Seoul", "Seoul"]]) {
      expect(new URL(gygCityToursUrl(input, "AB12CDE")!).searchParams.get("q")).toBe(name);
    }
  });

  it("property: any accepted input yields a GetYourGuide URL with the partner id", () => {
    fc.assert(fc.property(fc.string({ maxLength: 50 }), (city) => {
      const url = gygCityToursUrl(city, "AB12CDE");
      if (url === null) return true;
      const u = new URL(url);
      return u.hostname === "www.getyourguide.com" && u.searchParams.get("partner_id") === "AB12CDE" && u.searchParams.get("q")!.toLowerCase() === city.trim().split(/\s+/).join(" ").toLowerCase();
    }));
  });
});

describe("gygCitySearchUrl / gygSpotLink (Push GD1-GD3)", () => {
  it("gives culture, historic and entertainment spots the named search (GD1)", () => {
    for (const category of ["Culture", "Historic", "Entertainment"]) {
      const link = gygSpotLink({ name: "Lotte World", category, city: "Seoul" }, "AB12CDE");
      expect(link?.kind).toBe("spot");
      const url = new URL(link!.url);
      expect(url.searchParams.get("q")).toBe("Lotte World Seoul");
      expect(url.searchParams.get("cmp")).toBe("localley-spot");
    }
  });

  it("gives nightlife spots the city nightlife search (GD2)", () => {
    for (const category of ["Nightlife", "Bar", "Club"]) {
      const link = gygSpotLink({ name: "Some Bar", category, city: "Seoul" }, "AB12CDE");
      expect(link?.kind).toBe("night");
      const url = new URL(link!.url);
      expect(url.searchParams.get("q")).toBe("Seoul nightlife tour");
      expect(url.searchParams.get("partner_id")).toBe("AB12CDE");
      expect(url.searchParams.get("cmp")).toBe("localley-spot-night");
    }
  });

  it("gives outdoor and nature spots the city day-trip search (GD3)", () => {
    for (const category of ["Outdoor", "Nature"]) {
      const link = gygSpotLink({ name: "Bukhansan", category, city: "Seoul" }, "AB12CDE");
      expect(link?.kind).toBe("outdoor");
      const url = new URL(link!.url);
      expect(url.searchParams.get("q")).toBe("Seoul day trip");
      expect(url.searchParams.get("cmp")).toBe("localley-spot-outdoor");
    }
  });

  it("gives shopping spots the city shopping-tour search, though a shop is a free stop (TG2)", () => {
    for (const category of ["Shopping", "shop", "Boutique", "Fashion", "Mall", "Department Store"]) {
      const link = gygSpotLink({ name: "Kith Tokyo", category, city: "Tokyo" }, "AB12CDE");
      expect(link?.kind).toBe("shopping");
      const url = new URL(link!.url);
      expect(url.searchParams.get("q")).toBe("Tokyo shopping tour");
      expect(url.searchParams.get("partner_id")).toBe("AB12CDE");
      expect(url.searchParams.get("cmp")).toBe("localley-spot-shopping");
      expect(url.searchParams.get("q")).not.toContain("Kith");
    }
    // A market keeps the named search (DR1); a coffee shop or barber shop is not a shopping spot.
    expect(gygSpotLink({ name: "Gwangjang Market", category: "Market", city: "Seoul" }, "AB12CDE")?.kind).toBe("spot");
    expect(gygCitySearchUrl("shopping", { name: "Cafe", category: "Coffee Shop", city: "Seoul" }, "AB12CDE")).toBeNull();
    expect(gygCitySearchUrl("shopping", { name: "Cut", category: "Barber shop", city: "Seoul" }, "AB12CDE")).toBeNull();
    expect(gygCitySearchUrl("shopping", { name: "Kith", category: "Shopping", city: "Tokyo" }, null)).toBeNull();
    expect(gygCitySearchUrl("shopping", { name: "Kith", category: "Shopping", city: " " }, "AB12CDE")).toBeNull();
  });

  it("returns null for free places, without a partner id or without a city", () => {
    for (const category of ["Park", "Viewpoint", "Street"]) {
      expect(gygSpotLink({ name: "Free Place", category, city: "Seoul" }, "AB12CDE")).toBeNull();
    }
    expect(gygCitySearchUrl("night", { name: "Some Bar", category: "Bar", city: "Seoul" }, null)).toBeNull();
    expect(gygCitySearchUrl("outdoor", { name: "Bukhansan", category: "Outdoor", city: "" }, "AB12CDE")).toBeNull();
    expect(gygCitySearchUrl("night", { name: "Bukhansan", category: "Outdoor", city: "Seoul" }, "AB12CDE")).toBeNull();
  });

  it("property: a city-search link always carries the partner id, its campaign and never the spot name", () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 1, maxLength: 40 }),
        fc.constantFrom(["Nightlife", "night"], ["Bar", "night"], ["Outdoor", "outdoor"], ["Nature", "outdoor"], ["Shopping", "shopping"], ["Boutique", "shopping"]),
        fc.constantFrom("Seoul", "Tokyo", "Bangkok", "Singapore"),
        (name, [category, kind], city) => {
          const url = gygCitySearchUrl(kind as "night" | "outdoor" | "shopping", { name, category, city }, "AB12CDE");
          if (!url) return;
          const params = new URL(url).searchParams;
          const query = { night: `${city} nightlife tour`, outdoor: `${city} day trip`, shopping: `${city} shopping tour` }[kind as "night" | "outdoor" | "shopping"];
          expect(params.get("partner_id")).toBe("AB12CDE");
          expect(params.get("cmp")).toBe(`localley-spot-${kind}`);
          expect(params.get("q")).toBe(query);
        },
      ),
    );
  });
});

describe("isBookableRide / gygSpotLink (Push UA1)", () => {
  it("gives a ride people buy a ticket for the named search", () => {
    for (const [name, city] of [["Peak Tram", "Hong Kong"], ["Star Ferry", "Hong Kong"], ["Hong Kong Tramways", "Hong Kong"], ["Sagano Scenic Railway", "Kyoto"]]) {
      const link = gygSpotLink({ name, category: "Transportation", city }, "AB12CDE");
      expect(link?.kind).toBe("spot");
      const url = new URL(link!.url);
      expect(url.searchParams.get("q")).toBe(`${name} ${city}`);
      expect(url.searchParams.get("cmp")).toBe("localley-spot");
    }
  });

  it("gives stations, stops, escalators and commuter lines no named ride search, only the city tour (Push QD3)", () => {
    for (const name of ["Nankai Namba Station", "Sumiyoshi Taisha Tram Stop",
      "Tuas Second Link", "Central–Mid-Levels Escalator", "Hankyu Railway", "Keihan Railway", "Taipei Main Station"]) {
      expect(isBookableRide({ name, category: "Transportation" })).toBe(false);
      const link = gygSpotLink({ name, category: "Transportation", city: "Osaka" }, "AB12CDE");
      expect(link?.kind).toBe("transport");
      expect(new URL(link!.url).searchParams.get("q")).toBe("Osaka city tour");
    }
    // The ride words count only for a transport spot, never for a cafe named after a tram.
    expect(isBookableRide({ name: "Tram Cafe", category: "Cafe" })).toBe(false);
  });

  it("gives a beach the city day-trip search, though a beach is a free stop", () => {
    const link = gygSpotLink({ name: "Bangameori Beach", category: "Beach", city: "Seoul" }, "AB12CDE");
    expect(link?.kind).toBe("outdoor");
    const url = new URL(link!.url);
    expect(url.searchParams.get("q")).toBe("Seoul day trip");
    expect(url.searchParams.get("cmp")).toBe("localley-spot-outdoor");
    expect(url.searchParams.get("q")).not.toContain("Bangameori");
  });

  it("property: a transport name with a station word never gets the named ride search; with a ride word and no station word it does", () => {
    fc.assert(
      fc.property(
        fc.stringMatching(/^[A-Z][a-z]{2,10}$/).filter((word) => !/^(station|stop|terminal|pier|link|escalator)$/i.test(word)),
        fc.constantFrom("Tram", "Ferry", "Cable Car", "Ropeway", "Funicular", "Tramways"),
        fc.constantFrom("Station", "Stop", "Terminal", "Pier", "Link", "Escalator"),
        (place, ride, stopWord) => {
          // Push UA3: "Ferry Pier" / "Ferry Terminal" get the city boat tour instead; never the named ride search.
          expect(gygSpotLink({ name: `${place} ${ride} ${stopWord}`, category: "Transportation", city: "Tokyo" }, "AB12CDE")?.kind ?? null).not.toBe("spot");
          expect(isBookableRide({ name: `${place} ${ride} ${stopWord}`, category: "Transportation" })).toBe(false);
          const link = gygSpotLink({ name: `${place} ${ride}`, category: "Transportation", city: "Tokyo" }, "AB12CDE");
          expect(link?.kind).toBe("spot");
          expect(new URL(link!.url).searchParams.get("partner_id")).toBe("AB12CDE");
        },
      ),
    );
  });
});


describe("gygSpotLink boat tour for piers and ferry terminals (Push UA3)", () => {
  it("gives a pier or ferry terminal the city boat-tour search with its own cmp", () => {
    for (const [name, city] of [["Saphan Taksin Pier", "Bangkok"], ["Changi Point Ferry Terminal", "Singapore"], ["Tsim Sha Tsui Ferry Pier", "Hong Kong"]]) {
      const link = gygSpotLink({ name, category: "Transportation", city }, "AB12CDE");
      expect(link?.kind).toBe("boat");
      const url = new URL(link!.url);
      expect(url.searchParams.get("q")).toBe(`${city} boat tour`);
      expect(url.searchParams.get("cmp")).toBe("localley-spot-boat");
      expect(url.searchParams.get("partner_id")).toBe("AB12CDE");
    }
  });

  it("keeps stations, bus terminals, road links and non-transport piers off the boat search", () => {
    for (const name of ["Taipei Main Station", "Tuas Second Link", "Express Bus Terminal", "Sumiyoshi Taisha Tram Stop"]) {
      expect(gygSpotLink({ name, category: "Transportation", city: "Tokyo" }, "AB12CDE")?.kind ?? null).not.toBe("boat");
    }
    expect(gygCitySearchUrl("boat", { name: "Pier 39 Seafood", category: "Restaurant", city: "Busan" }, "AB12CDE")).toBeNull();
    expect(gygCitySearchUrl("boat", { name: "Saphan Taksin Pier", category: "Transportation", city: "Bangkok" }, null)).toBeNull();
    expect(gygCitySearchUrl("boat", { name: "Saphan Taksin Pier", category: "Transportation", city: " " }, "AB12CDE")).toBeNull();
  });

  it("property: a transport spot whose name holds a boat-start word always gets the boat search for its city", () => {
    fc.assert(
      fc.property(
        fc.stringMatching(/^[A-Z][a-z]{2,10}$/).filter((w) => !/^(tram|trams|tramway|tramways|ferry|funicular|ropeway)$/i.test(w)),
        fc.constantFrom("Pier", "Ferry Terminal", "Ferry Pier", "Wharf", "Jetty"),
        fc.constantFrom("Bangkok", "Singapore", "Hong Kong", "Busan"),
        (place, word, city) => {
          const link = gygSpotLink({ name: `${place} ${word}`, category: "Transportation", city }, "AB12CDE");
          expect(link?.kind).toBe("boat");
          expect(new URL(link!.url).searchParams.get("q")).toBe(`${city} boat tour`);
        },
      ),
    );
  });

  describe("Beauty plan B9: spa link", () => {
    const spa = { name: "Health Land Spa", category: "Beauty", subcategories: ["Spa & bath"] };

    it("gives a Spa & bath spot in a proven city one spa search, no price", () => {
      const link = gygSpotLink({ ...spa, city: "Bangkok" }, "AB12CDE");
      expect(link?.kind).toBe("spa");
      const url = new URL(link!.url);
      expect(url.searchParams.get("q")).toBe("Bangkok spa massage");
      expect(url.searchParams.get("cmp")).toBe("localley-spot-spa");
      expect(url.searchParams.get("partner_id")).toBe("AB12CDE");
      expect(link!.url).not.toMatch(/price|\$/);
      expect(gygSpaUrl({ ...spa, city: "Ubud, Bali" }, "AB12CDE")).toContain("q=Ubud+spa+massage");
      // Push OA3: Seoul passed the Viator re-check (2 Seoul spa products).
      expect(gygSpaUrl({ ...spa, city: "Seoul" }, "AB12CDE")).toContain("q=Seoul+spa+massage");
    });

    it("falls back to the name keyword group when the spot has no subcategories", () => {
      expect(gygSpotLink({ name: "Siam Thai Massage", category: "Beauty", city: "Phuket" }, "AB12CDE")?.kind).toBe("spa");
    });

    it("gives no link in a city without proven spa products, or without a partner id", () => {
      expect(gygSpotLink({ ...spa, city: "Tokyo" }, "AB12CDE")).toBeNull();
      expect(gygSpotLink({ ...spa, city: "Bangkok" }, null)).toBeNull();
      expect([...SPA_BOOKABLE_CITIES].every((city) => city === city.toLowerCase())).toBe(true);
    });

    it("property: a clinic never gets any booking link, in any city", () => {
      fc.assert(
        fc.property(
          fc.constantFrom(...SPA_BOOKABLE_CITIES, ...BEAUTY_TOUR_CITIES, "Busan", "Seoul", "Tokyo"),
          fc.string({ maxLength: 30 }),
          (city, name) => {
            expect(gygSpotLink({ name: `${name} spa massage skincare shop`, category: "Beauty", subcategories: ["Clinics"], city }, "AB12CDE")).toBeNull();
          },
        ),
      );
    });

    it("property: a salon or cosmetics shop gets no spa search, and a link only in a beauty tour city (Push OC1)", () => {
      fc.assert(
        fc.property(
          fc.constantFrom("Beauty services", "Cosmetics"),
          fc.constantFrom(...SPA_BOOKABLE_CITIES, "Busan", "Seoul", "Tokyo", "Taipei"),
          fc.string({ maxLength: 30 }),
          (group, city, name) => {
            const link = gygSpotLink({ name: `${name} spa massage shop`, category: "Beauty", subcategories: [group], city }, "AB12CDE");
            if (BEAUTY_TOUR_CITIES.has(city.toLowerCase())) {
              expect(link?.kind).toBe("beauty");
              expect(new URL(link!.url).searchParams.get("q")).toBe(`${city} beauty tour`);
            } else {
              expect(link).toBeNull();
            }
          },
        ),
      );
    });
  });

  describe("Push OC1: beauty tour link", () => {
    const shop = { name: "Olive Young Myeongdong", category: "Beauty", subcategories: ["Cosmetics"] };

    it("gives a Seoul cosmetics shop one beauty tour search with its own campaign, no price", () => {
      const link = gygSpotLink({ ...shop, city: "Seoul" }, "AB12CDE");
      expect(link?.kind).toBe("beauty");
      const url = new URL(link!.url);
      expect(url.searchParams.get("q")).toBe("Seoul beauty tour");
      expect(url.searchParams.get("cmp")).toBe("localley-spot-beauty");
      expect(url.searchParams.get("partner_id")).toBe("AB12CDE");
      expect(link!.url).not.toMatch(/price|\$/);
      expect(gygSpotLink({ name: "Shibuya Hair Salon", category: "Beauty", subcategories: ["Beauty services"], city: "Tokyo" }, "AB12CDE")?.kind).toBe("beauty");
    });

    it("falls back to the name keyword group, keeps spas on the spa search, and needs a partner id", () => {
      expect(gygSpotLink({ name: "Myeongdong Cosmetics Street Shop", category: "Beauty", city: "Seoul" }, "AB12CDE")?.kind).toBe("beauty");
      expect(gygSpotLink({ name: "Dragon Hill Spa", category: "Beauty", subcategories: ["Spa & bath"], city: "Seoul" }, "AB12CDE")?.kind).toBe("spa");
      expect(gygSpotLink({ name: "Maenohara Onsen", category: "Beauty", subcategories: ["Spa & bath"], city: "Tokyo" }, "AB12CDE")).toBeNull();
      expect(gygSpotLink({ ...shop, city: "Seoul" }, null)).toBeNull();
      expect(gygBeautyTourUrl({ ...shop, category: "Shopping", city: "Seoul" }, "AB12CDE")).toBeNull();
      expect(gygSpotLink({ ...shop, city: "Busan" }, "AB12CDE")).toBeNull();
      expect([...BEAUTY_TOUR_CITIES].every((city) => city === city.toLowerCase())).toBe(true);
    });
  });
});

describe("Push OC2: beauty-top city search", () => {
  it("searches '<city> beauty tour' for Seoul and Tokyo, the plain city elsewhere, with cmp localley-beauty-top", () => {
    const seoul = new URL(gygCityToursUrl("seoul", "P1", "beauty-top")!);
    expect(seoul.searchParams.get("q")).toBe("Seoul beauty tour");
    expect(seoul.searchParams.get("cmp")).toBe("localley-beauty-top");
    expect(new URL(gygCityToursUrl("Tokyo", "P1", "beauty-top")!).searchParams.get("q")).toBe("Tokyo beauty tour");
    expect(new URL(gygCityToursUrl("Busan", "P1", "beauty-top")!).searchParams.get("q")).toBe("Busan");
    expect(new URL(gygCityToursUrl("Seoul", "P1", "city-top")!).searchParams.get("q")).toBe("Seoul");
    expect(gygGoSource("beauty-top")).toBe("beauty-top");
  });
});

