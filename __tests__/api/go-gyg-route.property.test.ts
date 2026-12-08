import { afterEach, describe, expect, it, vi } from "vitest";
import fc from "fast-check";
import { NextRequest } from "next/server";
import { GET } from "@/app/go/gyg/route";
import { gygGoSource } from "@/lib/booking/gyg";

/**
 * Push TG4: /go/gyg is the money path for every static page (blog, help, trending).
 * Invariants, for ANY city and src query value:
 *  - the answer is 404 or a 302;
 *  - a 302 goes only to https://www.getyourguide.com/s/ (never an open redirect);
 *  - it carries our partner id and a campaign localley-<known source>;
 *  - it is never cached or indexed.
 */
const PARTNER = "AB12CDE";
const KNOWN_CMP = /^localley-[a-z]+(-[a-z]+)?$/;

const cityArb = fc.oneof(
  fc.string({ maxLength: 60 }),
  fc.string({ unit: "grapheme", maxLength: 30 }),
  fc.constantFrom("Seoul", "tokyo", "South Korea", "New York", "São Paulo", "Ho Chi Minh City", "Seoul\r\nSet-Cookie: x=1"),
  fc.webUrl(),
  fc.constantFrom("//evil.example", "https://evil.example/s/", "javascript:alert(1)", "%0d%0aLocation: https://evil.example", "../../etc"),
);
const srcArb = fc.oneof(fc.string({ maxLength: 20 }), fc.constantFrom("blog", "blog-top", "help", "trending", "trending-top", "city-top", "spot-top", "HELP", "evil", ""));

function request(city: string, src: string | null): NextRequest {
  const qs = new URLSearchParams({ city });
  if (src !== null) qs.set("src", src);
  return new NextRequest(`https://www.localley.io/go/gyg?${qs.toString()}`);
}

describe("/go/gyg money-path properties (Push TG4)", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("property: any city/src gives 404 or a GetYourGuide search with our partner id and campaign", () => {
    vi.stubEnv("GETYOURGUIDE_PARTNER_ID", PARTNER);
    fc.assert(
      fc.property(cityArb, fc.option(srcArb, { nil: null }), (city, src) => {
        const res = GET(request(city, src));
        expect(res.headers.get("cache-control")).toBe("private, no-store");
        expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
        expect([302, 404]).toContain(res.status);
        if (res.status === 404) {
          expect(res.headers.get("location")).toBeNull();
          return;
        }
        const location = res.headers.get("location")!;
        expect(location).not.toMatch(/[\r\n]/);
        const to = new URL(location);
        expect(to.protocol).toBe("https:");
        expect(to.host).toBe("www.getyourguide.com");
        expect(to.pathname).toBe("/s/");
        expect(to.username + to.password).toBe("");
        expect([...to.searchParams.keys()].sort()).toEqual(["cmp", "partner_id", "q"]);
        expect(to.searchParams.get("partner_id")).toBe(PARTNER);
        const cmp = to.searchParams.get("cmp")!;
        expect(cmp).toMatch(KNOWN_CMP);
        expect(cmp).toBe(`localley-${gygGoSource(src)}`);
        const q = to.searchParams.get("q")!;
        expect(q.length).toBeGreaterThan(0);
        expect(q.length).toBeLessThanOrEqual(40);
        expect(q).not.toMatch(/[/:\\<>"\r\n]/);
      }),
      { numRuns: 500 },
    );
  });

  it("property: without a partner id every request is a 404 (no unpaid outbound link)", () => {
    vi.stubEnv("GETYOURGUIDE_PARTNER_ID", "");
    fc.assert(
      fc.property(cityArb, fc.option(srcArb, { nil: null }), (city, src) => {
        expect(GET(request(city, src)).status).toBe(404);
      }),
      { numRuns: 200 },
    );
  });

  it("a known city with any letter case always redirects (no lost click)", () => {
    vi.stubEnv("GETYOURGUIDE_PARTNER_ID", PARTNER);
    fc.assert(
      fc.property(
        fc.constantFrom("Seoul", "Tokyo", "Bangkok", "Singapore", "Busan"),
        fc.array(fc.boolean(), { minLength: 9, maxLength: 9 }),
        (city, upper) => {
          const mixed = [...city].map((c, i) => (upper[i] ? c.toUpperCase() : c.toLowerCase())).join("");
          const res = GET(request(mixed, "blog"));
          expect(res.status).toBe(302);
          expect(new URL(res.headers.get("location")!).searchParams.get("q")).toBe(city);
        },
      ),
    );
  });
});
