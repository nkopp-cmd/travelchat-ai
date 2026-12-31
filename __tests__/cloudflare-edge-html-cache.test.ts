import { readdirSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { APP_TOP_LEVEL_NAMES, EDGE_AUTH_REDIRECTS, EDGE_AUTH_WALL_REDIRECTS, EDGE_CACHE_HEADER, EDGE_STALE_SECONDS, SPOT_OG_REVISION, edgeCacheKey, edgeTtlSeconds, isEdgeCacheable, isUnknownPagePath, serveWithEdgeCache, withoutTracking } from "@/cloudflare/opennext/edge-html-cache";
import { GENERATED_PREVIEW_PATH } from "@/lib/trips/generated-preview";
import { PLANNER_RESUME_PATH } from "@/lib/trips/planner-draft";
import { checkoutSignUpUrl } from "@/lib/pricing-checkout";
import { authCopy } from "@/lib/auth/auth-copy";
import cacheFront from "@/cloudflare/opennext/cache-front";
import { withSplitFlight } from "@/cloudflare/opennext/flight-split";
import { dropSharedPage, isSharedPageRequest, MAX_AGE_SECONDS, READ_LIMIT_MS, type SharedPagesEnv, WRITE_INTERVAL_SECONDS, writeSharedPage } from "@/cloudflare/opennext/shared-pages";
import { SESSION_COOKIE_NAMES } from "@/lib/auth/session-cookie";

function memoryCache() {
  const store = new Map<string, Response>();
  return {
    store,
    match: vi.fn(async (request: Request) => store.get(request.url)?.clone()),
    put: vi.fn(async (request: Request, response: Response) => { store.set(request.url, response); }),
    delete: vi.fn(async (request: Request) => store.delete(request.url)),
  };
}

const html = (headers: Record<string, string> = {}) => new Response("<html>home</html>", {
  status: 200,
  headers: { "content-type": "text/html; charset=utf-8", "cache-control": "s-maxage=31536000", ...headers },
});

async function serve(request: Request, cache: ReturnType<typeof memoryCache>, handler: (r: Request) => Promise<Response>, version: string | undefined = "v1", now: () => number = Date.now) {
  const pending: Promise<unknown>[] = [];
  const response = await serveWithEdgeCache(request, version, cache, (p) => pending.push(p), handler, undefined, now);
  // A stale refresh stores its copy from inside its own waitUntil: drain until nothing new is queued.
  for (let done = 0; done < pending.length; done = pending.length) await Promise.all(pending.slice(done));
  return response;
}

describe("public HTML edge cache", () => {
  it("renders once, then serves the stored HTML with the origin cache header", async () => {
    const cache = memoryCache();
    const handler = vi.fn(async () => html());
    const first = await serve(new Request("https://www.localley.io/"), cache, handler);
    expect(first.headers.get(EDGE_CACHE_HEADER)).toBe("MISS");
    expect(await first.text()).toBe("<html>home</html>");
    const second = await serve(new Request("https://www.localley.io/"), cache, handler);
    expect(second.headers.get(EDGE_CACHE_HEADER)).toBe("HIT");
    expect(second.headers.get("cache-control")).toBe("s-maxage=31536000");
    expect(second.headers.has("x-localley-origin-cache-control")).toBe(false);
    expect(await second.text()).toBe("<html>home</html>");
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("keys entries by Worker version so a deploy renders fresh HTML", async () => {
    const cache = memoryCache();
    const handler = vi.fn(async () => html());
    await serve(new Request("https://www.localley.io/pricing"), cache, handler, "v1");
    const next = await serve(new Request("https://www.localley.io/pricing"), cache, handler, "v2");
    expect(next.headers.get(EDGE_CACHE_HEADER)).toBe("MISS");
    expect(handler).toHaveBeenCalledTimes(2);
  });

  it("keeps the live spots catalog for five minutes and prerenders for a day", async () => {
    const cache = memoryCache();
    await serve(new Request("https://www.localley.io/spots"), cache, async () => html({ "cache-control": "private, no-store" }));
    await serve(new Request("https://www.localley.io/"), cache, async () => html());
    const stored = [...cache.store.entries()];
    expect(stored.find(([url]) => url.includes("/spots?"))?.[1].headers.get("cache-control")).toBe(`public, s-maxage=${300 + EDGE_STALE_SECONDS}`);
    expect(stored.find(([url]) => url.startsWith("https://www.localley.io/?"))?.[1].headers.get("cache-control")).toBe(`public, s-maxage=${86400 + EDGE_STALE_SECONDS}`);
    const hit = await serve(new Request("https://www.localley.io/spots"), cache, async () => html());
    expect(hit.headers.get("cache-control")).toBe("private, no-store");
  });

  it("never stores responses that set cookies, fail, or are not HTML", async () => {
    for (const response of [html({ "set-cookie": "a=1" }), new Response("x", { status: 500, headers: { "content-type": "text/html" } }), new Response("{}", { headers: { "content-type": "application/json" } })]) {
      const cache = memoryCache();
      await serve(new Request("https://www.localley.io/"), cache, async () => response);
      expect(cache.put).not.toHaveBeenCalled();
    }
  });

  it("stores sitemaps for an hour as XML and never stores a non-XML or missing sitemap", async () => {
    const xml = () => new Response("<urlset/>", { headers: { "content-type": "application/xml; charset=utf-8", "cache-control": "public, max-age=3600" } });
    for (const path of ["/sitemap.xml", "/sitemaps/pages.xml", "/sitemaps/guides.xml", "/sitemaps/spots-12.xml"]) {
      expect(edgeTtlSeconds(path)).toBe(3600);
      const cache = memoryCache();
      const handler = vi.fn(async () => xml());
      expect((await serve(new Request(`https://www.localley.io${path}`), cache, handler)).headers.get(EDGE_CACHE_HEADER)).toBe("MISS");
      const hit = await serve(new Request(`https://www.localley.io${path}`), cache, handler);
      expect(hit.headers.get(EDGE_CACHE_HEADER)).toBe("HIT");
      expect(hit.headers.get("cache-control")).toBe("public, max-age=3600");
      expect(await hit.text()).toBe("<urlset/>");
      expect(handler).toHaveBeenCalledTimes(1);
    }
    for (const path of ["/sitemaps/other.xml", "/sitemaps/spots-0.xml", "/sitemaps/spots-12345.xml", "/sitemaps/pages.xml/x"]) {
      expect(edgeTtlSeconds(path)).toBeUndefined();
    }
    expect(isEdgeCacheable(new Request("https://www.localley.io/sitemap.xml?x=1"))).toBe(false);
    for (const response of [html(), new Response("missing", { status: 404, headers: { "content-type": "application/xml" } })]) {
      const cache = memoryCache();
      await serve(new Request("https://www.localley.io/sitemaps/spots-99.xml"), cache, async () => response);
      expect(cache.put).not.toHaveBeenCalled();
    }
  });

  it("bypasses the cache for other routes, queries, methods, RSC requests and missing versions", async () => {
    expect(isEdgeCacheable(new Request("https://www.localley.io/spots/abc"))).toBe(false);
    expect(isEdgeCacheable(new Request("https://www.localley.io/spots/15614d97-380f-4e8d-8aa6-aa6f43609bcf"))).toBe(true);
    expect(isEdgeCacheable(new Request("https://www.localley.io/spots/15614d97-380f-4e8d-8aa6-aa6f43609bcf?data_candidate=d1"))).toBe(false);
    expect(isEdgeCacheable(new Request("https://www.localley.io/spots/15614D97-380F-4E8D-8AA6-AA6F43609BCF"))).toBe(false);
    expect(isEdgeCacheable(new Request("https://www.localley.io/spots/15614d97-380f-4e8d-8aa6-aa6f43609bcf/edit"))).toBe(false);
    expect(isEdgeCacheable(new Request("https://www.localley.io/spots/submit"))).toBe(true);
    expect(isEdgeCacheable(new Request("https://www.localley.io/spots/submit?url=https%3A%2F%2Fwww.instagram.com%2Fp%2Fx"))).toBe(false);
    expect(isEdgeCacheable(new Request("https://www.localley.io/spots/submissions"))).toBe(false);
    expect(isEdgeCacheable(new Request("https://www.localley.io/privacy"))).toBe(true);
    expect(isEdgeCacheable(new Request("https://www.localley.io/terms"))).toBe(true);
    expect(isEdgeCacheable(new Request("https://www.localley.io/credits"))).toBe(true);
    expect(isEdgeCacheable(new Request("https://www.localley.io/trending"))).toBe(true);
    expect(isEdgeCacheable(new Request("https://www.localley.io/trending/justin-bieber-seoul-2026-10"))).toBe(true);
    expect(isEdgeCacheable(new Request("https://www.localley.io/trending/justin-bieber-seoul-2026-10?x=1"))).toBe(false);
    expect(isEdgeCacheable(new Request("https://www.localley.io/trending/Justin-Bieber"))).toBe(false);
    expect(isEdgeCacheable(new Request("https://www.localley.io/trending/a/b"))).toBe(false);
    expect(isEdgeCacheable(new Request("https://www.localley.io/spots/city/seoul"))).toBe(true);
    expect(isEdgeCacheable(new Request("https://www.localley.io/itineraries/new"))).toBe(true);
    expect(isEdgeCacheable(new Request("https://www.localley.io/itineraries/new?city=Seoul"))).toBe(true);
    expect(isEdgeCacheable(new Request("https://www.localley.io/itineraries/preview"))).toBe(true);
    expect(isEdgeCacheable(new Request("https://www.localley.io/itineraries/preview?payment=success"))).toBe(false);
    expect(isEdgeCacheable(new Request("https://www.localley.io/itineraries/preview", { headers: { rsc: "1" } }))).toBe(false);
    expect(isEdgeCacheable(new Request("https://www.localley.io/itineraries/abc"))).toBe(false);
    for (const path of ["/sign-in", "/sign-up", "/forgot-password"]) {
      expect(isEdgeCacheable(new Request(`https://www.localley.io${path}`))).toBe(true);
      expect(isEdgeCacheable(new Request(`https://www.localley.io${path}?redirect_url=%2Fusers%2Fx`))).toBe(false);
    }
    // Push BB1: a signed-in visitor must reach the page, which redirects them on; a cached form would stop them.
    for (const path of ["/sign-in", "/sign-up", "/sign-up?redirect_url=%2Fitineraries%2Fpreview"]) {
      for (const cookie of ["__Secure-better-auth.session_token=t.s", "better-auth.session_token=t.s"]) {
        expect(isEdgeCacheable(new Request(`https://www.localley.io${path}`, { headers: { cookie } }))).toBe(false);
      }
      expect(isEdgeCacheable(new Request(`https://www.localley.io${path}`, { headers: { cookie: "lly_hint=1" } }))).toBe(true);
    }
    expect(isEdgeCacheable(new Request("https://www.localley.io/reset-password"))).toBe(false);
    expect(isEdgeCacheable(new Request("https://www.localley.io/spots/city/atlantis"))).toBe(false);
    expect(isEdgeCacheable(new Request("https://www.localley.io/spots/city/seoul?category=Food"))).toBe(false);
    expect(isEdgeCacheable(new Request("https://www.localley.io/spots/city/seoul?view=map"))).toBe(true);
    expect(isEdgeCacheable(new Request("https://www.localley.io/spots/city/tokyo?view=list"))).toBe(true);
    expect(isEdgeCacheable(new Request("https://www.localley.io/spots?view=map"))).toBe(true);
    expect(isEdgeCacheable(new Request("https://www.localley.io/spots/city/seoul?view=grid"))).toBe(false);
    expect(isEdgeCacheable(new Request("https://www.localley.io/spots/city/seoul?view=map&view=list"))).toBe(false);
    expect(isEdgeCacheable(new Request("https://www.localley.io/spots/city/seoul?city=tokyo"))).toBe(false);
    expect(isEdgeCacheable(new Request("https://www.localley.io/spots/city/seoul?view=map&category=Food"))).toBe(false);
    // Plan B7: the Beauty landing (one fixed category value, city hub paths only) is cached; other values are not.
    expect(isEdgeCacheable(new Request("https://www.localley.io/spots/city/seoul?category=Beauty"))).toBe(true);
    expect(isEdgeCacheable(new Request("https://www.localley.io/spots/city/seoul?category=Beauty&view=map"))).toBe(true);
    expect(isEdgeCacheable(new Request("https://www.localley.io/spots/city/seoul?category=beauty"))).toBe(false);
    expect(isEdgeCacheable(new Request("https://www.localley.io/spots/city/seoul?category=Beauty&category=Food"))).toBe(false);
    expect(isEdgeCacheable(new Request("https://www.localley.io/spots/city/seoul?category=Beauty&score=5"))).toBe(false);
    expect(isEdgeCacheable(new Request("https://www.localley.io/spots?category=Beauty"))).toBe(false);
    expect(edgeCacheKey(new Request("https://www.localley.io/spots/city/seoul?view=map&category=Beauty&fbclid=1"), "v1").url)
      .toBe("https://www.localley.io/spots/city/seoul?__edge=v1&view=map&category=Beauty");
    expect(edgeCacheKey(new Request("https://www.localley.io/spots/city/seoul?category=Food"), "v1").url)
      .toBe("https://www.localley.io/spots/city/seoul?__edge=v1");
    expect(isEdgeCacheable(new Request("https://www.localley.io/spots/city/atlantis?view=map"))).toBe(false);
    expect(isEdgeCacheable(new Request("https://www.localley.io/spots/city/Seoul"))).toBe(false);
    // Push FF1: the old query hubs 301 in the middleware, so they are never cached.
    expect(isEdgeCacheable(new Request("https://www.localley.io/spots?city=seoul"))).toBe(false);
    expect(isEdgeCacheable(new Request("https://www.localley.io/spots/city/seoul?page=2"))).toBe(true);
    expect(isEdgeCacheable(new Request("https://www.localley.io/spots/city/tokyo?page=21&view=list"))).toBe(true);
    expect(isEdgeCacheable(new Request("https://www.localley.io/spots?page=99"))).toBe(true);
    for (const bad of ["1", "0", "02", "100", "2.5", "-3", "x", "", "2&page=3"]) {
      expect(isEdgeCacheable(new Request(`https://www.localley.io/spots/city/seoul?page=${bad}`))).toBe(false);
    }
    expect(isEdgeCacheable(new Request("https://www.localley.io/pricing?city=seoul"))).toBe(false);
    expect(isEdgeCacheable(new Request("https://www.localley.io/?utm=x"))).toBe(false);
    expect(isEdgeCacheable(new Request("https://www.localley.io/", { method: "POST" }))).toBe(false);
    expect(isEdgeCacheable(new Request("https://www.localley.io/", { method: "HEAD" }))).toBe(false);
    expect(isEdgeCacheable(new Request("https://www.localley.io/", { headers: { rsc: "1" } }))).toBe(false);
    expect(isEdgeCacheable(new Request("https://www.localley.io/", { headers: { "next-router-prefetch": "1" } }))).toBe(false);
    const cache = memoryCache();
    const response = await serveWithEdgeCache(new Request("https://www.localley.io/"), undefined, cache, () => undefined, async () => html());
    expect(response.headers.has(EDGE_CACHE_HEADER)).toBe(false);
    expect(cache.match).not.toHaveBeenCalled();
  });

  it("caches the static /templates page for a day", async () => {
    const cache = memoryCache();
    await serve(new Request("https://www.localley.io/templates"), cache, async () => html());
    const stored = [...cache.store.entries()];
    expect(stored.find(([url]) => url.includes("/templates?"))?.[1].headers.get("cache-control")).toBe(`public, s-maxage=${86400 + EDGE_STALE_SECONDS}`);
  });

  it("keeps a spot detail page for one hour under its own path", async () => {
    const cache = memoryCache();
    const path = "https://www.localley.io/spots/15614d97-380f-4e8d-8aa6-aa6f43609bcf";
    const handler = vi.fn(async () => html({ "cache-control": "private, no-store" }));
    expect((await serve(new Request(path), cache, handler)).headers.get(EDGE_CACHE_HEADER)).toBe("MISS");
    const hit = await serve(new Request(path), cache, handler);
    expect(hit.headers.get(EDGE_CACHE_HEADER)).toBe("HIT");
    expect(hit.headers.get("cache-control")).toBe("private, no-store");
    expect(handler).toHaveBeenCalledTimes(1);
    expect([...cache.store.keys()]).toEqual([`${path}?__edge=v1`]);
    expect(cache.store.get(`${path}?__edge=v1`)?.headers.get("cache-control")).toBe(`public, s-maxage=${3600 + EDGE_STALE_SECONDS}`);
  });

  it("treats ad and social click-tracking keys as the plain page: one entry, rewritten once, no tracking value rendered (Push AV1)", async () => {
    const cache = memoryCache();
    const spot = "https://www.localley.io/spots/15614d97-380f-4e8d-8aa6-aa6f43609bcf";
    const seen: string[] = [];
    const handler = vi.fn(async (request: Request) => { seen.push(request.url); return html({ "cache-control": "private, no-store" }); });
    const rewrite = vi.fn(async (response: Response) => new Response("<html>rewritten</html>", response));
    const pending: Promise<unknown>[] = [];
    const first = await serveWithEdgeCache(new Request(`${spot}?utm_source=instagram&utm_medium=social&fbclid=IwAR1`), "v1", cache, (p) => pending.push(p), handler, rewrite);
    await Promise.all(pending);
    expect(first.headers.get(EDGE_CACHE_HEADER)).toBe("MISS");
    expect(await first.text()).toBe("<html>rewritten</html>");
    expect(seen).toEqual([spot]);
    for (const query of ["", "?ttclid=E.C.P", "?gclid=abc&utm_campaign=seoul", "?igshid=x", "?igsh=y&si=z"]) {
      const hit = await serve(new Request(`${spot}${query}`), cache, handler);
      expect(hit.headers.get(EDGE_CACHE_HEADER)).toBe("HIT");
      expect(await hit.text()).toBe("<html>rewritten</html>");
    }
    expect(handler).toHaveBeenCalledTimes(1);
    expect(rewrite).toHaveBeenCalledTimes(1);
    expect([...cache.store.keys()]).toEqual([`${spot}?__edge=v1`]);
    // Real keys still decide: a tracking key next to one keeps the old answer for that key.
    expect(isEdgeCacheable(new Request(`${spot}?data_candidate=d1&utm_source=x`))).toBe(false);
    expect(isEdgeCacheable(new Request("https://www.localley.io/spots/city/seoul?utm_source=tiktok"))).toBe(true);
    expect(isEdgeCacheable(new Request("https://www.localley.io/spots/city/atlantis?fbclid=1"))).toBe(false);
    expect(isEdgeCacheable(new Request("https://www.localley.io/?utm_source=newsletter"))).toBe(true);
    expect(isEdgeCacheable(new Request("https://www.localley.io/sign-up?redirect_url=%2Fusers%2Fx&utm_source=x"))).toBe(false);
    expect(isEdgeCacheable(new Request("https://www.localley.io/itineraries/preview?payment=success&utm_source=x"))).toBe(false);
    // Lookalike keys are not tracking keys.
    expect(withoutTracking(new URL("https://www.localley.io/?utm=x&sid=1&utm_source=a")).search).toBe("?utm=x&sid=1");
    expect(withoutTracking(new URL("https://www.localley.io/spots/city/seoul?gclid=1")).search).toBe("");
  });

  it("renders a cacheable /spots city page from the cleaned URL, so a tracking value never lands in shared HTML", async () => {
    const cache = memoryCache();
    const handler = vi.fn(async (request: Request) => new Response(`<html>${new URL(request.url).pathname}${new URL(request.url).search}</html>`, {
      status: 200, headers: { "content-type": "text/html" },
    }));
    const miss = await serve(new Request("https://www.localley.io/spots/city/seoul?utm_source=tiktok&ttclid=T"), cache, handler);
    expect(await miss.text()).toBe("<html>/spots/city/seoul</html>");
    const hit = await serve(new Request("https://www.localley.io/spots/city/seoul"), cache, handler);
    expect(hit.headers.get(EDGE_CACHE_HEADER)).toBe("HIT");
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("keeps one entry per enabled city and view on /spots", async () => {
    const cache = memoryCache();
    const handler = vi.fn(async (request: Request) => new Response(`<html>${new URL(request.url).pathname}${new URL(request.url).search}</html>`, {
      status: 200,
      headers: { "content-type": "text/html" },
    }));
    await serve(new Request("https://www.localley.io/spots/city/seoul"), cache, handler);
    await serve(new Request("https://www.localley.io/spots/city/tokyo"), cache, handler);
    await serve(new Request("https://www.localley.io/spots/city/seoul?view=map"), cache, handler);
    const map = await serve(new Request("https://www.localley.io/spots/city/seoul?view=map&utm_source=x"), cache, handler);
    expect(map.headers.get(EDGE_CACHE_HEADER)).toBe("HIT");
    expect(await map.text()).toBe("<html>/spots/city/seoul?view=map</html>");
    const seoul = await serve(new Request("https://www.localley.io/spots/city/seoul"), cache, handler);
    expect(seoul.headers.get(EDGE_CACHE_HEADER)).toBe("HIT");
    expect(await seoul.text()).toBe("<html>/spots/city/seoul</html>");
    await serve(new Request("https://www.localley.io/spots/city/seoul?page=2"), cache, handler);
    const page2 = await serve(new Request("https://www.localley.io/spots/city/seoul?page=2&gclid=1"), cache, handler);
    expect(page2.headers.get(EDGE_CACHE_HEADER)).toBe("HIT");
    expect(await page2.text()).toBe("<html>/spots/city/seoul?page=2</html>");
    expect(handler).toHaveBeenCalledTimes(4);
    expect([...cache.store.keys()]).toEqual([
      "https://www.localley.io/spots/city/seoul?__edge=v1",
      "https://www.localley.io/spots/city/tokyo?__edge=v1",
      "https://www.localley.io/spots/city/seoul?__edge=v1&view=map",
      "https://www.localley.io/spots/city/seoul?__edge=v1&page=2",
    ]);
  });

  it("serves every planner query from one plain-path entry and never renders a query into it", async () => {
    const cache = memoryCache();
    const handler = vi.fn(async (request: Request) => new Response(`<html>${new URL(request.url).search}</html>`, {
      status: 200,
      headers: { "content-type": "text/html", "cache-control": "private, no-store" },
    }));
    const spot = "https://www.localley.io/itineraries/new?spot=043c722d-c213-448e-a448-9179d37506a8&city=Tokyo";
    const first = await serve(new Request(spot), cache, handler);
    expect(first.headers.get(EDGE_CACHE_HEADER)).toBe("MISS");
    expect(await first.text()).toBe("<html></html>");
    expect(new URL(handler.mock.calls[0][0].url).search).toBe("");
    for (const query of ["", "?city=Seoul", "?resume=1", "?template=x&days=3", "?utm_source=tiktok"]) {
      const hit = await serve(new Request(`https://www.localley.io/itineraries/new${query}`), cache, handler);
      expect(hit.headers.get(EDGE_CACHE_HEADER)).toBe("HIT");
      expect(hit.headers.get("cache-control")).toBe("private, no-store");
      expect(await hit.text()).toBe("<html></html>");
    }
    expect(handler).toHaveBeenCalledTimes(1);
    expect([...cache.store.keys()]).toEqual(["https://www.localley.io/itineraries/new?__edge=v1"]);
    const rsc = await serve(new Request(spot, { headers: { rsc: "1" } }), cache, handler);
    expect(rsc.headers.get(EDGE_CACHE_HEADER)).toBeNull();
    expect(handler).toHaveBeenCalledTimes(2);
  });

  it("caches only the planner's public city list as JSON, for five minutes", async () => {
    const cache = memoryCache();
    const json = () => new Response('{"success":true,"cities":[]}', { status: 200, headers: { "content-type": "application/json" } });
    const handler = vi.fn(async () => json());
    const url = "https://www.localley.io/api/cities?minSpots=1";
    expect((await serve(new Request(url), cache, handler)).headers.get(EDGE_CACHE_HEADER)).toBe("MISS");
    const hit = await serve(new Request(url), cache, handler);
    expect(hit.headers.get(EDGE_CACHE_HEADER)).toBe("HIT");
    expect(await hit.text()).toBe('{"success":true,"cities":[]}');
    expect(handler).toHaveBeenCalledTimes(1);
    expect([...cache.store.values()][0].headers.get("cache-control")).toBe(`public, s-maxage=${300 + EDGE_STALE_SECONDS}`);
    for (const other of ["/api/cities", "/api/cities?minSpots=0", "/api/cities?minSpots=1&data_candidate=d1", "/api/cities?minSpots=1&noCache=true", "/api/conditions"]) {
      expect(isEdgeCacheable(new Request(`https://www.localley.io${other}`)), other).toBe(false);
    }
  });

  it("never stores a city list that is not JSON, failed or sets a cookie", async () => {
    for (const response of [
      new Response("<html>", { headers: { "content-type": "text/html" } }),
      new Response("{}", { status: 500, headers: { "content-type": "application/json" } }),
      new Response("{}", { headers: { "content-type": "application/json", "set-cookie": "a=1" } }),
    ]) {
      const cache = memoryCache();
      await serve(new Request("https://www.localley.io/api/cities?minSpots=1"), cache, async () => response);
      expect(cache.put).not.toHaveBeenCalled();
    }
  });

  it("caches the map pin index per enabled city and each pin card, for five minutes", async () => {
    const cache = memoryCache();
    const json = () => new Response('{"v":1}', { status: 200, headers: { "content-type": "application/json" } });
    const handler = vi.fn(async () => json());
    for (const url of ["/api/spots/pins", "/api/spots/pins?city=tokyo", "/api/spots/pins/0a1b2c3d"]) {
      const full = `https://www.localley.io${url}`;
      expect((await serve(new Request(full), cache, handler)).headers.get(EDGE_CACHE_HEADER), url).toBe("MISS");
      expect((await serve(new Request(full), cache, handler)).headers.get(EDGE_CACHE_HEADER), url).toBe("HIT");
    }
    expect(handler).toHaveBeenCalledTimes(3);
    for (const other of [
      "/api/spots/pins?city=atlantis",
      "/api/spots/pins?search=noodles",
      "/api/spots/pins?city=tokyo&category=Food",
      "/api/spots/pins/short",
      "/api/spots/pins/../admin",
      "/api/spots/pins/0A1B2C3D",
    ]) {
      expect(isEdgeCacheable(new Request(`https://www.localley.io${other}`)), other).toBe(false);
    }
  });

  it("keeps viral events and pin cards at five minutes while spot pages get one hour", () => {
    expect(edgeTtlSeconds("/spots/15614d97-380f-4e8d-8aa6-aa6f43609bcf")).toBe(3600);
    expect(edgeTtlSeconds("/trending/songkran-water-fight")).toBe(300);
    expect(edgeTtlSeconds("/credits/seoul")).toBe(3600);
    expect(edgeTtlSeconds("/credits/ho-chi-minh-city")).toBe(3600);
    expect(edgeTtlSeconds("/credits/Seoul")).toBeUndefined();
    expect(edgeTtlSeconds("/credits/seoul/x")).toBeUndefined();
    // Push CB2: the city A-Z list page.
    expect(edgeTtlSeconds("/spots/a-z/seoul")).toBe(3600);
    expect(edgeTtlSeconds("/spots/a-z/hong-kong")).toBe(3600);
    expect(edgeTtlSeconds("/spots/a-z/Seoul")).toBeUndefined();
    expect(edgeTtlSeconds("/spots/a-z/seoul/x")).toBeUndefined();
    expect(edgeTtlSeconds("/api/spots/pins/15614d97")).toBe(300);
    expect(edgeTtlSeconds("/spots/15614d97-380f-4e8d-8aa6-aa6f43609bcf/edit")).toBeUndefined();
  });
});

describe("auth pages on the money-path redirects", () => {
  const origin = "https://www.localley.io";
  const moneyRedirects = [
    GENERATED_PREVIEW_PATH,
    `${GENERATED_PREVIEW_PATH}?continue=save`,
    PLANNER_RESUME_PATH,
    ...(["pro", "premium"] as const).flatMap((tier) => (["monthly", "yearly"] as const).map((cycle) =>
      new URL(checkoutSignUpUrl(tier, cycle), origin).searchParams.get("redirect_url")!)),
  ];

  it("lists the redirect the preview Save button really sends (Push BH4)", () => {
    const client = readFileSync("app/itineraries/preview/preview-client.tsx", "utf8");
    expect(client).toContain("/sign-up?redirect_url=${encodeURIComponent(`${GENERATED_PREVIEW_PATH}?continue=save`)}");
    expect(EDGE_AUTH_REDIRECTS.has(`${GENERATED_PREVIEW_PATH}?continue=save`)).toBe(true);
    expect(isEdgeCacheable(new Request(`${origin}/sign-up?redirect_url=${encodeURIComponent(`${GENERATED_PREVIEW_PATH}?continue=save`)}`))).toBe(true);
    expect(isEdgeCacheable(new Request(`${origin}/sign-up?redirect_url=${encodeURIComponent(`${GENERATED_PREVIEW_PATH}?continue=edit`)}`))).toBe(false);
  });

  it("lists exactly the redirects the app sends to sign-up", () => {
    expect([...EDGE_AUTH_REDIRECTS].sort()).toEqual([...moneyRedirects].sort());
  });

  it("caches each money redirect under its own key and nothing else", async () => {
    const cache = memoryCache();
    for (const path of ["/sign-up", "/sign-in"]) {
      for (const redirect of moneyRedirects) {
        const url = `${origin}${path}?redirect_url=${encodeURIComponent(redirect)}`;
        expect(isEdgeCacheable(new Request(url))).toBe(true);
        const handler = vi.fn(async () => new Response(`<html>${path} ${redirect}</html>`, { status: 200, headers: { "content-type": "text/html" } }));
        expect((await serve(new Request(url), cache, handler)).headers.get(EDGE_CACHE_HEADER)).toBe("MISS");
        const hit = await serve(new Request(url), cache, handler);
        expect(hit.headers.get(EDGE_CACHE_HEADER)).toBe("HIT");
        expect(await hit.text()).toBe(`<html>${path} ${redirect}</html>`);
        expect(handler).toHaveBeenCalledTimes(1);
      }
    }
    expect(cache.store.size).toBe(2 * moneyRedirects.length);
    for (const search of [
      "?redirect_url=%2Fusers%2Fx",
      "?redirect_url=%2Fpricing%3Fcheckout%3Dgold-monthly",
      "?redirect_url=%2F%2Fevil.example%2Fitineraries%2Fpreview",
      "?redirect_url=%2Fitineraries%2Fpreview&redirect_url=%2Fdashboard",
      "?redirect_url=%2Fitineraries%2Fpreview&utm=x",
      "?next=%2Fitineraries%2Fpreview",
    ]) {
      expect(isEdgeCacheable(new Request(`${origin}/sign-up${search}`))).toBe(false);
    }
    expect(isEdgeCacheable(new Request(`${origin}/forgot-password?redirect_url=%2Fitineraries%2Fpreview`))).toBe(false);
    expect(isEdgeCacheable(new Request(`${origin}/pricing?redirect_url=%2Fitineraries%2Fpreview`))).toBe(false);
  });
});

describe("per-visitor preview draft", () => {
  const url = "https://www.localley.io/itineraries/preview";
  const withDraft = (cookie = "lly_draft=131f863a-7371-4924-aeda-a93a6528d7bf") => new Request(url, { headers: { cookie: `theme=dark; ${cookie}` } });
  const render = vi.fn(async (request: Request) => new Response(
    request.headers.get("cookie")?.includes("lly_draft=1") ? "<html>MY TRIP</html>" : "<html>empty</html>",
    { status: 200, headers: { "content-type": "text/html; charset=utf-8" } },
  ));

  it("never stores a draft holder's page and never serves the shared page to a draft holder", async () => {
    const cache = memoryCache();
    const mine = await serve(withDraft(), cache, render);
    expect(await mine.text()).toBe("<html>MY TRIP</html>");
    expect(mine.headers.get(EDGE_CACHE_HEADER)).toBeNull();
    expect(cache.put).not.toHaveBeenCalled();
    const other = await serve(new Request(url), cache, render);
    expect(await other.text()).toBe("<html>empty</html>");
    expect(other.headers.get(EDGE_CACHE_HEADER)).toBe("MISS");
    expect((await serve(new Request(url), cache, render)).headers.get(EDGE_CACHE_HEADER)).toBe("HIT");
    const againMine = await serve(withDraft(), cache, render);
    expect(await againMine.text()).toBe("<html>MY TRIP</html>");
    expect(cache.match).toHaveBeenCalledTimes(2);
  });

  it("bypasses only for a non-empty draft cookie on the preview path", () => {
    expect(isEdgeCacheable(withDraft())).toBe(false);
    expect(isEdgeCacheable(withDraft("lly_draft="))).toBe(true);
    expect(isEdgeCacheable(withDraft("xlly_draft=1"))).toBe(true);
    expect(isEdgeCacheable(new Request("https://www.localley.io/", { headers: { cookie: "lly_draft=1" } }))).toBe(true);
  });
});

describe("per-spot share card at the edge", () => {
  const og = "https://www.localley.io/spots/f242e187-56ee-4cc8-9736-52f4ea46aebc/og";
  it("caches the PNG for a week and only for the exact path", () => {
    expect(edgeTtlSeconds(new URL(og).pathname)).toBe(604800);
    expect(isEdgeCacheable(new Request(og))).toBe(true);
    expect(isEdgeCacheable(new Request(`${og}?v=2`))).toBe(false);
    expect(isEdgeCacheable(new Request("https://www.localley.io/spots/not-a-uuid/og"))).toBe(false);
  });

  it("stores a PNG but never HTML or an error on the card path", async () => {
    const cache = memoryCache();
    const png = vi.fn(async () => new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), { headers: { "content-type": "image/png" } }));
    await serve(new Request(og), cache, png);
    expect((await serve(new Request(og), cache, png)).headers.get(EDGE_CACHE_HEADER)).toBe("HIT");
    expect(png).toHaveBeenCalledTimes(1);
    const other = memoryCache();
    await serve(new Request(og), other, async () => html());
    await serve(new Request(og), other, async () => new Response("x", { status: 404, headers: { "content-type": "image/png" } }));
    expect(other.put).not.toHaveBeenCalled();
  });

  it("serves a card hit across deploys: the key carries the card revision, not the Worker version (Push DM1)", async () => {
    const cache = memoryCache();
    const png = vi.fn(async () => new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), { headers: { "content-type": "image/png" } }));
    expect((await serve(new Request(og), cache, png, "v1")).headers.get(EDGE_CACHE_HEADER)).toBe("MISS");
    expect((await serve(new Request(og), cache, png, "v2")).headers.get(EDGE_CACHE_HEADER)).toBe("HIT");
    expect(png).toHaveBeenCalledTimes(1);
    expect([...cache.store.keys()]).toEqual([`${og}?__og=${SPOT_OG_REVISION}`]);
  });
});

describe("stored spot photos at the edge (hero LCP)", () => {
  const base = "https://www.localley.io/media/spot/01053a4b-458b-4377-bf9d-2b70837b006e/" + "a".repeat(64);
  const webp = (cacheControl: string, status = 200) => vi.fn(async () => new Response(new Uint8Array([0x52, 0x49, 0x46, 0x46]), {
    status, headers: { "content-type": "image/webp", "cache-control": cacheControl },
  }));
  const immutable = "public, max-age=31536000, immutable";

  it("caches the full photo and its size copies for a week, exact path only", () => {
    for (const suffix of ["", "-w960", "-w480", "-w144"]) {
      expect(edgeTtlSeconds(new URL(`${base}${suffix}.webp`).pathname)).toBe(604800);
      expect(isEdgeCacheable(new Request(`${base}${suffix}.webp`))).toBe(true);
    }
    expect(isEdgeCacheable(new Request(`${base}.webp?v=2`))).toBe(false);
    expect(isEdgeCacheable(new Request(`${base}-480.webp`))).toBe(false);
    expect(isEdgeCacheable(new Request(`${base}.jpg`))).toBe(false);
    expect(isEdgeCacheable(new Request(`${base}.webp`, { method: "HEAD" }))).toBe(false);
    for (const suffix of ["", "-w960", "-w480"]) expect(isEdgeCacheable(new Request(`${base}${suffix}.avif`))).toBe(true);
    expect(isEdgeCacheable(new Request(`${base}-w144.avif`))).toBe(false);
  });

  it("stores an AVIF twin only as image/avif, never its one-hour WebP stand-in (Push CI2)", async () => {
    const cache = memoryCache();
    await serve(new Request(`${base}-w480.avif`), cache, webp("public, max-age=3600"));
    await serve(new Request(`${base}-w480.avif`), cache, webp(immutable));
    expect(cache.put).not.toHaveBeenCalled();
    await serve(new Request(`${base}-w480.avif`), cache, async () => new Response(new Uint8Array([0]), { headers: { "content-type": "image/avif", "cache-control": immutable } }));
    expect([...cache.store.keys()]).toEqual([`${base}-w480.avif`]);
  });

  it("serves a hit across deploys: the key has no Worker version", async () => {
    const cache = memoryCache();
    const origin = webp(immutable);
    expect((await serve(new Request(`${base}-w480.webp`), cache, origin, "v1")).headers.get(EDGE_CACHE_HEADER)).toBe("MISS");
    const hit = await serve(new Request(`${base}-w480.webp`), cache, origin, "v2");
    expect(hit.headers.get(EDGE_CACHE_HEADER)).toBe("HIT");
    expect(hit.headers.get("cache-control")).toBe(immutable);
    expect(hit.headers.get("content-type")).toBe("image/webp");
    expect(origin).toHaveBeenCalledTimes(1);
    expect([...cache.store.keys()]).toEqual([`${base}-w480.webp`]);
  });

  it("never stores a stand-in copy, a 404, a cookie answer or a non-webp body", async () => {
    const cache = memoryCache();
    await serve(new Request(`${base}-w144.webp`), cache, webp("public, max-age=3600"));
    await serve(new Request(`${base}.webp`), cache, webp("no-store", 404));
    await serve(new Request(`${base}.webp`), cache, async () => new Response("x", { headers: { "content-type": "image/webp", "cache-control": immutable, "set-cookie": "a=1" } }));
    await serve(new Request(`${base}.webp`), cache, async () => html({ "cache-control": immutable }));
    expect(cache.put).not.toHaveBeenCalled();
  });
});

describe("unknown paths share one 404 entry (Push AM5)", () => {
  const notFound = (headers: Record<string, string> = {}) => vi.fn(async () => new Response("<html>404</html>", {
    status: 404,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "private, no-cache, no-store, max-age=0, must-revalidate", ...headers },
  }));

  it("lists exactly the top-level names under app/, so no route is mistaken for an unknown path", () => {
    expect([...APP_TOP_LEVEL_NAMES].sort()).toEqual(readdirSync("app").sort());
  });

  it("renders the 404 once, then serves every unknown path from the same entry with status 404", async () => {
    const cache = memoryCache();
    const handler = notFound();
    const first = await serve(new Request("https://www.localley.io/nope-xyz"), cache, handler);
    expect(first.status).toBe(404);
    expect(first.headers.get(EDGE_CACHE_HEADER)).toBe("MISS");
    expect(await first.text()).toBe("<html>404</html>");
    for (const path of ["/nope-xyz", "/wp-login.php", "/cities/seoul", "/a/b/c"]) {
      const hit = await serve(new Request(`https://www.localley.io${path}`), cache, handler);
      expect(hit.status).toBe(404);
      expect(hit.headers.get(EDGE_CACHE_HEADER)).toBe("HIT");
      expect(hit.headers.get("cache-control")).toBe("private, no-cache, no-store, max-age=0, must-revalidate");
      expect(hit.headers.has("x-localley-origin-status")).toBe(false);
      expect(await hit.text()).toBe("<html>404</html>");
    }
    expect(handler).toHaveBeenCalledTimes(1);
    expect([...cache.store.keys()]).toEqual(["https://www.localley.io/__not-found?__edge=v1"]);
  });

  it("re-renders after a deploy (the key carries the version)", async () => {
    const cache = memoryCache();
    const handler = notFound();
    await serve(new Request("https://www.localley.io/nope"), cache, handler, "v1");
    await serve(new Request("https://www.localley.io/nope"), cache, handler, "v2");
    expect(handler).toHaveBeenCalledTimes(2);
  });

  it("uses the root 404 document on a cold missing-city request and shares it with A–Z", async () => {
    const cache = memoryCache();
    const handler = vi.fn(async (request: Request) => new Response(new URL(request.url).pathname, {
      status: 404,
      headers: { "content-type": "text/html" },
    }));
    for (const [path, cacheStatus] of [
      ["/spots/city/neverland", "MISS"],
      ["/spots/a-z/neverland", "HIT"],
    ]) {
      const response = await serve(new Request(`https://www.localley.io${path}`), cache, handler);
      expect(response.status).toBe(404);
      expect(response.headers.get(EDGE_CACHE_HEADER)).toBe(cacheStatus);
      expect(await response.text()).toBe("/_localley-not-found");
    }
    expect(handler).toHaveBeenCalledTimes(1);
    expect([...cache.store.keys()]).toEqual(["https://www.localley.io/__not-found?__edge=v1"]);
  });

  it("uses the shared 404 after a missing event lookup and still serves a later publication", async () => {
    const cache = memoryCache();
    const event = new Request("https://www.localley.io/trending/new-event");
    const headers = { "content-type": "text/html; charset=utf-8" };
    const handler = vi.fn(async (request: Request) =>
      new Response(new URL(request.url).pathname, { status: 404, headers }));

    for (const cacheStatus of ["MISS", "HIT"]) {
      const response = await serve(event, cache, handler);
      expect(response.status).toBe(404);
      expect(response.headers.get(EDGE_CACHE_HEADER)).toBe(cacheStatus);
      expect(await response.text()).toBe("/_localley-not-found");
    }
    expect(handler.mock.calls.map(([request]) => new URL(request.url).pathname))
      .toEqual(["/trending/new-event", "/_localley-not-found", "/trending/new-event"]);
    expect([...cache.store.keys()]).toEqual(["https://www.localley.io/__not-found?__edge=v1"]);

    handler.mockResolvedValueOnce(new Response("New event", { headers }));
    const published = await serve(event, cache, handler);
    expect(published.status).toBe(200);
    expect(await published.text()).toBe("New event");
    expect(cache.store.has("https://www.localley.io/trending/new-event?__edge=v1")).toBe(true);
  });

  it("keeps the original event 404 for signed-in visitors and when the root render fails", async () => {
    const cache = memoryCache();
    const url = "https://www.localley.io/trending/missing-event";
    const handler = vi.fn(async (request: Request) => {
      if (new URL(request.url).pathname === "/_localley-not-found") throw new Error("render failed");
      return new Response("Original event 404", {
        status: 404,
        headers: { "content-type": "text/html" },
      });
    });
    const signedIn = new Request(url, { headers: { cookie: "__Secure-better-auth.session_token=abc.def" } });
    expect(await (await serve(signedIn, cache, handler)).text()).toBe("Original event 404");
    expect(handler).toHaveBeenCalledTimes(1);
    const anonymous = await serve(new Request(url), cache, handler);
    expect(anonymous.status).toBe(404);
    expect(await anonymous.text()).toBe("Original event 404");
    expect(handler).toHaveBeenCalledTimes(3);
    expect(cache.put).not.toHaveBeenCalled();
  });

  it("never stores a non-404, a cookie answer or a non-HTML body", async () => {
    const cache = memoryCache();
    await serve(new Request("https://www.localley.io/nope"), cache, async () => html());
    await serve(new Request("https://www.localley.io/nope"), cache, notFound({ "set-cookie": "a=1" }));
    await serve(new Request("https://www.localley.io/nope"), cache, notFound({ "content-type": "application/json" }));
    expect(cache.put).not.toHaveBeenCalled();
  });

  it("leaves app routes, queries, the apex host, sessions, framework paths, RSC and non-GET to the Worker", () => {
    const req = (url: string, init?: RequestInit) => new Request(url, init);
    expect(isUnknownPagePath(req("https://www.localley.io/nope-xyz"))).toBe(true);
    for (const request of [
      req("https://www.localley.io/"),
      req("https://www.localley.io/spots/nope"),
      req("https://www.localley.io/spots/city/seoul"),
      req("https://www.localley.io/spots/a-z/penang"),
      req("https://www.localley.io/spots/city/neverland?view=list"),
      req("https://www.localley.io/spots/a-z/neverland", { headers: { rsc: "1" } }),
      req("https://www.localley.io/dashboard"),
      req("https://www.localley.io/blog/x"),
      req("https://www.localley.io/nope?error=TOKEN_EXPIRED"),
      req("https://localley.io/nope"),
      req("https://localley.nkopp.workers.dev/nope"),
      req("https://www.localley.io/nope", { headers: { cookie: "__Secure-better-auth.session_token=abc.def" } }),
      req("https://www.localley.io/_next/static/x.js"),
      req("https://www.localley.io/cdn-cgi/trace"),
      req("https://www.localley.io/.well-known/x"),
      req("https://www.localley.io/nope", { headers: { rsc: "1" } }),
      req("https://www.localley.io/nope", { method: "POST" }),
    ]) {
      expect(isUnknownPagePath(request), request.url).toBe(false);
    }
    expect(isUnknownPagePath(req("https://www.localley.io/nope", { headers: { cookie: "theme=dark" } }))).toBe(true);
  });
});

describe("stale-while-revalidate (Push AW1)", () => {
  const spot = "https://www.localley.io/spots/0022dc9c-5f13-41fd-9940-38a190795704";
  const page = (body: string) => async () => new Response(body, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });

  it("serves a fresh copy as HIT, an expired copy at once as STALE, and stores one background render", async () => {
    const cache = memoryCache();
    let clock = 1_000_000;
    const now = () => clock;
    let n = 0;
    const handler = vi.fn(async () => page(`<html>v${++n}</html>`)());
    const first = await serve(new Request(spot), cache, handler, "v1", now);
    expect(first.headers.get(EDGE_CACHE_HEADER)).toBe("MISS");
    clock += 3599_000;
    const fresh = await serve(new Request(spot), cache, handler, "v1", now);
    expect(fresh.headers.get(EDGE_CACHE_HEADER)).toBe("HIT");
    expect(fresh.headers.has("x-localley-stored-at")).toBe(false);
    expect(handler).toHaveBeenCalledTimes(1);
    clock += 2_000;
    const stale = await serve(new Request(spot), cache, handler, "v1", now);
    expect(stale.headers.get(EDGE_CACHE_HEADER)).toBe("STALE");
    expect(await stale.text()).toBe("<html>v1</html>");
    expect(handler).toHaveBeenCalledTimes(2);
    const after = await serve(new Request(spot), cache, handler, "v1", now);
    expect(after.headers.get(EDGE_CACHE_HEADER)).toBe("HIT");
    expect(await after.text()).toBe("<html>v2</html>");
    expect(handler).toHaveBeenCalledTimes(2);
    expect(cache.store.size).toBe(1);
  });

  it("drops the stale copy when the page is gone, and a new version never reads the old copy", async () => {
    const cache = memoryCache();
    let clock = 1_000_000;
    const now = () => clock;
    const handler = vi.fn(async () => page("<html>spot</html>")());
    await serve(new Request(spot), cache, handler, "v1", now);
    clock += 3601_000;
    const gone = vi.fn(async () => new Response("missing", { status: 404, headers: { "content-type": "text/html" } }));
    expect((await serve(new Request(spot), cache, gone, "v1", now)).headers.get(EDGE_CACHE_HEADER)).toBe("STALE");
    expect(gone).toHaveBeenCalledTimes(1);
    expect(cache.store.size).toBe(0);
    expect((await serve(new Request(spot), cache, gone, "v1", now)).status).toBe(404);
    await serve(new Request(spot), cache, handler, "v1", now);
    const next = await serve(new Request(spot), cache, handler, "v2", now);
    expect(next.headers.get(EDGE_CACHE_HEADER)).toBe("MISS");
  });

  it("keeps entries without a stored time (written before this change) as plain hits", async () => {
    const cache = memoryCache();
    cache.store.set(`${spot}?__edge=v1`, new Response("<html>old</html>", { headers: { "content-type": "text/html" } }));
    const handler = vi.fn(async () => page("<html>new</html>")());
    const res = await serve(new Request(spot), cache, handler, "v1", () => 9e15);
    expect(res.headers.get(EDGE_CACHE_HEADER)).toBe("HIT");
    expect(handler).not.toHaveBeenCalled();
  });

  it("refreshes a tracking-query visit under the plain URL", async () => {
    const cache = memoryCache();
    let clock = 1_000_000;
    const seen: string[] = [];
    const handler = vi.fn(async (r: Request) => { seen.push(r.url); return page("<html>s</html>")(); });
    await serve(new Request(spot), cache, handler, "v1", () => clock);
    clock += 3601_000;
    expect((await serve(new Request(`${spot}?utm_source=tiktok&ttclid=abc`), cache, handler, "v1", () => clock)).headers.get(EDGE_CACHE_HEADER)).toBe("STALE");
    expect(seen).toEqual([spot, spot]);
    expect(cache.store.size).toBe(1);
  });
});

describe("auth pages on the signed-out walls (Push BC3)", () => {
  const origin = "https://www.localley.io";
  it("caches each wall and email-link redirect under its own key, never a query or sub-path variant", async () => {
    const cache = memoryCache();
    for (const path of ["/sign-up", "/sign-in"]) {
      for (const redirect of EDGE_AUTH_WALL_REDIRECTS) {
        const url = `${origin}${path}?redirect_url=${encodeURIComponent(redirect)}`;
        expect(isEdgeCacheable(new Request(url))).toBe(true);
        const handler = vi.fn(async () => new Response(`<html>${path} ${redirect}</html>`, { status: 200, headers: { "content-type": "text/html" } }));
        await serve(new Request(url), cache, handler);
        const hit = await serve(new Request(url), cache, handler);
        expect(hit.headers.get(EDGE_CACHE_HEADER)).toBe("HIT");
        expect(await hit.text()).toBe(`<html>${path} ${redirect}</html>`);
        expect(handler).toHaveBeenCalledTimes(1);
        // A session still skips the cache: the page forwards a signed-in visitor (Push BB1).
        expect(isEdgeCacheable(new Request(url, { headers: { cookie: "__Secure-better-auth.session_token=t.s" } }))).toBe(false);
      }
    }
    expect(cache.store.size).toBe(2 * EDGE_AUTH_WALL_REDIRECTS.size);
    for (const redirect of ["/community/abc", "/users/x", "/leaderboard?tab=week", "/explore/", "/settings/billing"]) {
      expect(isEdgeCacheable(new Request(`${origin}/sign-up?redirect_url=${encodeURIComponent(redirect)}`))).toBe(false);
    }
  });

  it("caches the bottom-nav tab walls too (Push BG2)", () => {
    for (const redirect of ["/chat", "/itineraries", "/profile"]) {
      expect(EDGE_AUTH_WALL_REDIRECTS.has(redirect)).toBe(true);
      expect(isEdgeCacheable(new Request(`${origin}/sign-up?redirect_url=${encodeURIComponent(redirect)}`))).toBe(true);
    }
    for (const redirect of ["/chat/abc", "/itineraries/123", "/profile?tab=x"]) {
      expect(isEdgeCacheable(new Request(`${origin}/sign-up?redirect_url=${encodeURIComponent(redirect)}`))).toBe(false);
    }
  });

  it("lists only redirects with their own fixed heading (no visitor data in the cached HTML)", () => {
    for (const redirect of EDGE_AUTH_WALL_REDIRECTS) {
      for (const mode of ["sign-up", "sign-in"] as const) {
        expect(authCopy(mode, redirect).title).not.toBe(authCopy(mode, null).title);
      }
    }
  });
});

describe("worker entry keeps the Next server bundle lazy", () => {
  // A cold isolate must answer an edge-cache HIT, /api/version and signed-out redirects without evaluating the
  // ~27 MB Next server bundle. The eager import (#1091) put that work in front of every cold request.
  it("does not import server-functions/default/handler.mjs", () => {
    const code = readFileSync("cloudflare/opennext/worker.ts", "utf8").split("\n").filter((line) => !line.trim().startsWith("//")).join("\n");
    expect(code).not.toMatch(/import\s+["'][^"']*server-functions\/default\/handler\.mjs["']/);
    expect(code).not.toMatch(/from\s+["'][^"']*server-functions\/default\/handler\.mjs["']/);
  });
});


describe("public cache front", () => {
  const originUrl = "https://www.localley.io";

  async function serveCacheFront(request: Request, env: Parameters<typeof cacheFront.fetch>[1], cache: ReturnType<typeof memoryCache>) {
    vi.stubGlobal("caches", { default: cache });
    const pending: Promise<unknown>[] = [];
    try {
      const response = await cacheFront.fetch(request, env, { waitUntil: (p) => { pending.push(p); } });
      await Promise.all(pending);
      return response;
    } finally {
      vi.unstubAllGlobals();
    }
  }

  it.each([
    ["/sign-up?redirect_url=%2Fitineraries%2Fpreview", "/sign-up?redirect_url=%2Fitineraries%2Fpreview"],
    ["/itineraries/new", "/itineraries/new?city=seoul"],
    // Push DT1: the other public pages whose cold-isolate HIT took 0.5-2.2 s through the main Worker.
    ["/sign-in?redirect_url=%2Fsettings", "/sign-in?redirect_url=%2Fsettings"],
    ["/forgot-password", "/forgot-password"],
    ["/spots/city/seoul?view=map", "/spots/city/seoul?view=map"],
    ["/spots/a-z/seoul", "/spots/a-z/seoul?fbclid=abc"],
    ["/spots/95116c7e-1234-4abc-8def-0123456789ab", "/spots/95116c7e-1234-4abc-8def-0123456789ab"],
    // Push DU2: the viral event pages and the photo credits.
    ["/trending", "/trending"],
    ["/trending/justin-bieber-seoul-2026-10", "/trending/justin-bieber-seoul-2026-10"],
    ["/credits", "/credits"],
    ["/credits/seoul", "/credits/seoul"],
  ])("serves fresh origin HTML for %s without invoking the app", async (seed, requested) => {
    const cache = memoryCache();
    await serve(new Request(originUrl + seed), cache, async () => html());
    const fetch = vi.fn(async (request: Request) => new Response(request.url));
    const response = await serveCacheFront(new Request(originUrl + requested), { ORIGIN: { fetch }, ORIGIN_VERSION: "v1" }, cache);
    expect(response.headers.get("x-localley-cache-front")).toBe("HIT");
    expect(response.headers.get("cache-control")).toBe("s-maxage=31536000");
    expect(response.headers.has("x-localley-stored-at")).toBe(false);
    expect(await response.text()).toBe("<html>home</html>");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("forwards sessions, RSC, unsupported redirects, methods and prefix matches intact", async () => {
    const cache = memoryCache();
    const fetch = vi.fn(async (request: Request) => new Response(request.url));
    const env = { ORIGIN: { fetch }, ORIGIN_VERSION: "v1" };
    const requests = [
      new Request(originUrl + "/sign-up", { headers: { cookie: "__Secure-better-auth.session_token=registered" } }),
      new Request(originUrl + "/sign-up", { headers: { authorization: "Bearer example" } }),
      new Request(originUrl + "/sign-up?redirect_url=%2Fcommunity%2F123"),
      new Request(originUrl + "/itineraries/new", { headers: { rsc: "1" } }),
      new Request(originUrl + "/itineraries/new", { method: "HEAD" }),
      new Request(originUrl + "/itineraries/new-old"),
      new Request(originUrl + "/sign-in", { headers: { cookie: "__Secure-better-auth.session_token=registered" } }),
      new Request(originUrl + "/spots?city=seoul"),
      new Request(originUrl + "/spots/city/nowhere"),
      new Request(originUrl + "/spots/95116c7e-1234-4abc-8def-0123456789ab/og"),
      new Request(originUrl + "/spots/a-z/Seoul"),
      new Request(originUrl + "/spots/submit"),
      new Request(originUrl + "/templates"),
      new Request(originUrl + "/trending/Bad_Slug"),
      new Request(originUrl + "/trending/x/y"),
      new Request(originUrl + "/credits/seoul/extra"),
      new Request("https://localley.io/spots/a-z/seoul"),
    ];
    for (const request of requests) await serveCacheFront(request, env, cache);
    expect(cache.match).not.toHaveBeenCalled();
    expect(fetch.mock.calls).toEqual(requests.map((request) => [request]));
  });

  it("serves a stored spot photo across releases and forwards a stand-in or a bad name (Push DT2)", async () => {
    const photo = originUrl + "/media/spot/01053a4b-458b-4377-bf9d-2b70837b006e/" + "a".repeat(64);
    const immutable = "public, max-age=31536000, immutable";
    const cache = memoryCache();
    await serve(new Request(`${photo}-w960.avif`), cache, async () => new Response(new Uint8Array([0]), {
      headers: { "content-type": "image/avif", "cache-control": immutable },
    }), "v1");
    const fetch = vi.fn(async (request: Request) => new Response(request.url));
    const env = { ORIGIN: { fetch }, ORIGIN_VERSION: "v2" };
    const hit = await serveCacheFront(new Request(`${photo}-w960.avif`), env, cache);
    expect(hit.headers.get("x-localley-cache-front")).toBe("HIT");
    expect(hit.headers.get("content-type")).toBe("image/avif");
    expect(hit.headers.get("cache-control")).toBe(immutable);
    const forwarded = [new Request(`${photo}-w480.avif`), new Request(`${photo}-480.webp`), new Request(`${photo}.webp?v=2`)];
    for (const request of forwarded) await serveCacheFront(request, env, cache);
    expect(fetch.mock.calls).toEqual(forwarded.map((request) => [request]));
  });

  it("sends an expired copy at once while the app is still starting, and the app refreshes it once", async () => {
    const cache = memoryCache();
    const request = new Request(originUrl + "/itineraries/new?city=seoul");
    await serve(request, cache, async () => html(), "v1", () => 1);
    const render = vi.fn(async () => new Response("<html>new</html>", { headers: { "content-type": "text/html" } }));
    let appStarted!: () => void;
    const cold = new Promise<void>((resolve) => { appStarted = resolve; });
    const fetch = vi.fn(async (forwarded: Request) => { await cold; return serve(forwarded, cache, render); });
    const env = { ORIGIN: { fetch }, ORIGIN_VERSION: "v1" };
    vi.stubGlobal("caches", { default: cache });
    const pending: Promise<unknown>[] = [];
    try {
      const response = await cacheFront.fetch(request, env, { waitUntil: (p) => { pending.push(p); } });
      expect(response.headers.get(EDGE_CACHE_HEADER)).toBe("STALE");
      expect(response.headers.get("x-localley-cache-front")).toBe("HIT");
      expect(await response.text()).toBe("<html>home</html>");
      expect(render).not.toHaveBeenCalled();
      appStarted();
      await Promise.all(pending);
      expect(render).toHaveBeenCalledTimes(1);
      const next = await cacheFront.fetch(request, env, { waitUntil: (p) => { pending.push(p); } });
      expect(next.headers.get(EDGE_CACHE_HEADER)).toBe("HIT");
      expect(await next.text()).toBe("<html>new</html>");
      expect(fetch).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("drops an expired copy of a removed page, and keeps it when the app fails", async () => {
    const spot = new Request(originUrl + "/spots/95116c7e-1234-4abc-8def-0123456789ab");
    const cache = memoryCache();
    await serve(spot, cache, async () => html(), "v1", () => 1);
    const down = { ORIGIN: { fetch: vi.fn(async () => { throw new Error("app down"); }) }, ORIGIN_VERSION: "v1" };
    expect((await serveCacheFront(spot, down, cache)).status).toBe(200);
    expect(cache.store.size).toBe(1);
    const gone = async (forwarded: Request) => serve(forwarded, cache, async () => new Response("gone", { status: 404, headers: { "content-type": "text/html" } }));
    const env = { ORIGIN: { fetch: vi.fn(gone) }, ORIGIN_VERSION: "v1" };
    expect((await serveCacheFront(spot, env, cache)).headers.get(EDGE_CACHE_HEADER)).toBe("STALE");
    expect(cache.store.size).toBe(0);
    expect((await serveCacheFront(spot, env, cache)).status).toBe(404);
  });

  it("forwards a miss for a new release and a cache failure", async () => {
    const cache = memoryCache();
    const fetch = vi.fn(async (request: Request) => new Response(request.url));
    const request = new Request(originUrl + "/sign-up");
    await serve(request, cache, async () => html(), "v1");
    await serveCacheFront(request, { ORIGIN: { fetch }, ORIGIN_VERSION: "v2" }, cache);
    cache.match.mockRejectedValueOnce(new Error("Cache API unavailable"));
    await serveCacheFront(request, { ORIGIN: { fetch }, ORIGIN_VERSION: "v2" }, cache);
    expect(fetch.mock.calls).toEqual([[request], [request]]);
  });
});

describe("shared page copies (KV)", () => {
  const HOUR = 3600_000;
  const SPOT = "https://www.localley.io/spots/0022dc9c-5f13-41fd-9940-38a190795704";
  const HUB = "https://www.localley.io/spots/city/osaka";
  let clock = Date.UTC(2026, 11, 27);

  /** One Cloudflare location. Entries expire by s-maxage, as in the Cache API. */
  function location() {
    const store = new Map<string, { response: Response; until: number }>();
    return {
      store,
      match: vi.fn(async (request: Request) => {
        const entry = store.get(request.url);
        return entry && clock < entry.until ? entry.response.clone() : undefined;
      }),
      put: vi.fn(async (request: Request, response: Response) => {
        const age = Number(/s-maxage=(\d+)/.exec(response.headers.get("cache-control") ?? "")?.[1]);
        store.set(request.url, { response: new Response(await response.arrayBuffer(), { headers: response.headers }), until: clock + age * 1000 });
      }),
      delete: vi.fn(async (request: Request) => store.delete(request.url)),
    };
  }

  /** KV: one store for all locations; a value is gone after its expirationTtl. */
  function kvStore() {
    const store = new Map<string, { value: ArrayBuffer; metadata: unknown; until: number }>();
    const live = (key: string) => { const entry = store.get(key); return entry && clock < entry.until ? entry : undefined; };
    return {
      store,
      get: vi.fn(async (key: string) => live(key)?.value ?? null),
      getWithMetadata: vi.fn(async (key: string) => ({ value: live(key) ? new Response("x").body : null, metadata: live(key)?.metadata ?? null })),
      put: vi.fn(async (key: string, value: ArrayBuffer, options: { expirationTtl: number; metadata: unknown }) => {
        store.set(key, { value, metadata: options.metadata, until: clock + options.expirationTtl * 1000 });
      }),
      delete: vi.fn(async (key: string) => { store.delete(key); }),
    };
  }

  const environment = (kv = kvStore(), limit = async () => ({ success: true })) =>
    ({ SHARED_PAGES: "on", SHARED_PAGE_COPIES: kv, SHARED_PAGE_WRITES: { limit: vi.fn(limit) } }) as SharedPagesEnv & { SHARED_PAGE_COPIES: ReturnType<typeof kvStore> };

  const page = (body = "home", headers: Record<string, string> = {}, status = 200) => new Response(`<!DOCTYPE html><html><body>${body}</body></html>`, {
    status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store", vary: "rsc, next-router-state-tree, next-router-prefetch, next-router-segment-prefetch", link: "</a.css>; rel=preload", ...headers },
  });
  const spotPage = (text: string) => page(`<script>self.__llF;</script>${text}<script>(self.__next_f=self.__next_f||[]).push([0])</script><script>self.__next_f.push([1,"${text}"])</script>`);

  type Render = (request: Request) => Promise<Response> | Response;
  /** The app Worker, wired as in worker.ts. */
  async function app(request: Request, env: SharedPagesEnv, cache: ReturnType<typeof location>, render: Render, version = "v1") {
    const pending: Promise<unknown>[] = [];
    const response = await serveWithEdgeCache(request, version, cache, (promise) => pending.push(promise), async (r) => render(r),
      (fresh) => withSplitFlight(fresh, cache, "https://www.localley.io", 90_000), () => clock,
      env.SHARED_PAGES === "on" ? {
        stored: (r, entry) => writeSharedPage(r, entry, version, env, cache, () => clock),
        gone: (r, status) => dropSharedPage(r, status, env),
      } : undefined);
    const text = await response.text();
    while (pending.length) await Promise.all(pending.splice(0));
    return { response, text };
  }

  /** A visitor in one location: cache front, and the app behind it. */
  async function visit(request: Request, env: SharedPagesEnv, cache: ReturnType<typeof location>, render: Render, version = "v1") {
    vi.stubGlobal("caches", { default: cache });
    const pending: Promise<unknown>[] = [];
    const origin = vi.fn(async (r: Request) => { const { response, text } = await app(r, env, cache, render, version); return new Response(text, response); });
    const response = await cacheFront.fetch(request, { ...env, ORIGIN: { fetch: origin }, ORIGIN_VERSION: version }, { waitUntil: (promise) => { pending.push(promise); } });
    const text = await response.text();
    while (pending.length) await Promise.all(pending.splice(0));
    return { response, text, origin };
  }

  beforeEach(() => {
    clock = Date.UTC(2026, 11, 27);
    vi.spyOn(Date, "now").mockImplementation(() => clock);
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it("a page rendered in one location answers in another one without the app, with the same bytes, headers and flight file", async () => {
    const env = environment();
    const [warsaw, saoPaulo] = [location(), location()];
    const first = await visit(new Request(SPOT), env, warsaw, () => spotPage("Tea Room"));
    const second = await visit(new Request(SPOT), env, saoPaulo, () => { throw new Error("no render"); });
    expect(second.origin).not.toHaveBeenCalled();
    expect(second.text).toBe(first.text);
    expect(second.response.headers.get("x-localley-cache-front")).toBe("SHARED");
    for (const name of ["content-type", "cache-control", "vary", "link"]) expect(second.response.headers.get(name)).toBe(first.response.headers.get(name));
    expect([...second.response.headers.keys()].filter((name) => /stored-at|origin-cache/.test(name))).toEqual([]);
    const flight = /self\.__llF="([^"]+)"/.exec(second.text)?.[1];
    expect(await (await saoPaulo.match(new Request(`https://www.localley.io${flight}`)))?.text()).toContain("Tea Room");
    // The third visit there needs no KV at all.
    const third = await visit(new Request(SPOT), env, saoPaulo, () => { throw new Error("no render"); });
    expect(third.response.headers.get("x-localley-cache-front")).toBe("HIT");
    expect(env.SHARED_PAGE_COPIES.get).toHaveBeenCalledTimes(2);
  });

  it("a page of an unnamed other version is refused, and the page with its flight file is one value", async () => {
    const env = environment();
    await visit(new Request(SPOT), env, location(), () => spotPage("old build"), "v1");
    expect([...env.SHARED_PAGE_COPIES.store.keys()]).toEqual([`page:2:${new URL(SPOT).pathname}`]);
    const next = await visit(new Request(SPOT), env, location(), () => spotPage("new build"), "v2");
    expect(next.origin).toHaveBeenCalledTimes(1);
    expect(next.text).toContain("new build");
    // The new build replaces the value at once, also inside the write interval.
    expect(env.SHARED_PAGE_COPIES.store.size).toBe(1);
    expect((await visit(new Request(SPOT), env, location(), () => spotPage("no"), "v2")).text).toContain("new build");
    // Also a value under a wrong key is refused.
    const kv = env.SHARED_PAGE_COPIES;
    kv.store.set(`page:2:${new URL(HUB).pathname}`, [...kv.store.values()][0]);
    expect((await visit(new Request(HUB), env, location(), () => page("hub"), "v2")).text).toContain("hub");
  });

  it("after a release one reader gets the page of an earlier release at once; every later reader gets the new page", async () => {
    const env = environment();
    await visit(new Request(SPOT), env, location(), () => spotPage("old release"), "v1");
    clock += 60_000; // younger than the page's own time limit: it is renewed all the same
    const released = { ...env, PAGE_VERSIONS: "v2,v1" };
    const place = location();
    const first = await visit(new Request(SPOT), released, place, () => spotPage("new release"), "v3");
    expect(first.text).toContain("old release");
    expect([first.response.headers.get("x-localley-cache-front"), first.response.headers.get(EDGE_CACHE_HEADER)]).toEqual(["SHARED", "STALE"]);
    expect(first.origin).toHaveBeenCalledTimes(1);
    const flight = /self\.__llF="([^"]+)"/.exec(first.text)?.[1];
    expect(await (await place.match(new Request(`https://www.localley.io${flight}`)))?.text()).toContain("old release");
    for (const there of [place, location()]) {
      const next = await visit(new Request(SPOT), released, there, () => { throw new Error("no render"); }, "v3");
      expect(next.text).toContain("new release");
      expect(next.response.headers.get(EDGE_CACHE_HEADER)).toBe("HIT");
    }
  });

  it.each([["none"], [undefined], ["v0"]])("a rollback or a release without the old files (PAGE_VERSIONS=%s) serves no page of another version", async (value) => {
    const env = environment();
    await visit(new Request(SPOT), env, location(), () => spotPage("taken back"), "v2");
    const { text, origin } = await visit(new Request(SPOT), { ...env, PAGE_VERSIONS: value }, location(), () => spotPage("good"), "v1");
    expect(text).toContain("good");
    expect(origin).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["the planner with a city and a spot", "https://www.localley.io/itineraries/new?city=Bangkok&spot=1", "https://www.localley.io/itineraries/new?spot=2"],
    ["a click-tracking key", `${HUB}?fbclid=1`, `${HUB}?utm_source=x&gclid=2`],
  ])("%s: one copy serves every such address in every location, and no query value is in it", async (_name, first, second) => {
    const env = environment();
    const seen: string[] = [];
    const render = (request: Request) => { seen.push(request.url); return page("plain"); };
    await visit(new Request(first), env, location(), render);
    expect(seen).toEqual([first.split("?")[0]]);
    expect(env.SHARED_PAGE_COPIES.store.size).toBe(1);
    for (const url of [second, first, first.split("?")[0]]) {
      const other = await visit(new Request(url), env, location(), () => { throw new Error("no render"); });
      expect(other.response.headers.get("x-localley-cache-front")).toBe("SHARED");
    }
  });

  it("without its flight file a spot page is not shared", async () => {
    const env = environment();
    const cache = location();
    const entry = page('<script>self.__llF="/_localley/flight/0123456789abcdef0123456789abcdef.js"</script>', { "x-localley-stored-at": String(clock) });
    await writeSharedPage(new Request(SPOT), entry, "v1", env, cache, () => clock);
    expect(env.SHARED_PAGE_COPIES.put).not.toHaveBeenCalled();
  });

  const cookie = (value: string) => new Request(HUB, { headers: { cookie: value } });
  it.each([
    ...SESSION_COOKIE_NAMES.map((name): [string, Request] => [`session cookie ${name}`, cookie(`a=1; ${name}=token`)]),
    ["a query", new Request(`${HUB}?view=map`)],
    ["a tracking query with a filter", new Request(`${HUB}?fbclid=1&category=Food`)],
    ["a spot page with its own query", new Request(`${SPOT}?data_candidate=1`)],
    ["authorization", new Request(HUB, { headers: { authorization: "Bearer x" } })],
    ["router data", new Request(HUB, { headers: { rsc: "1" } })],
    ["POST", new Request(HUB, { method: "POST" })],
    ["another host", new Request(HUB.replace("www.", "next."))],
    ...["/", "/pricing", "/sign-in", "/sign-up", "/forgot-password", "/itineraries/preview", "/dashboard", "/api/cities", "/spots/city/atlantis", "/spots/not-an-id", "/unknown"]
      .map((path): [string, Request] => [`path ${path}`, new Request(`https://www.localley.io${path}`)]),
  ])("never reads or writes a copy for %s", async (_name, request) => {
    const env = environment();
    expect(isSharedPageRequest(request)).toBe(false);
    await visit(new Request(HUB), env, location(), () => page("public"));
    env.SHARED_PAGE_COPIES.get.mockClear();
    env.SHARED_PAGE_COPIES.put.mockClear();
    await visit(request, env, location(), () => page("mine"));
    expect(env.SHARED_PAGE_COPIES.get).not.toHaveBeenCalled();
    expect(env.SHARED_PAGE_COPIES.put).not.toHaveBeenCalled();
  });

  it.each([
    ["Set-Cookie", () => page("x", { "set-cookie": "a=1" })],
    ["404", () => page("x", {}, 404)],
    ["500", () => page("x", {}, 500)],
    ["JSON", () => page("x", { "content-type": "application/json" })],
    ["Vary: Cookie", () => page("x", { vary: "rsc, Cookie" })],
    ["Vary: CF-IPCountry (location)", () => page("x", { vary: "CF-IPCountry" })],
    ["Vary: X-Experiment", () => page("x", { vary: "x-experiment" })],
    ["cut HTML", () => new Response("<!DOCTYPE html><html><body>half", { headers: { "content-type": "text/html" } })],
    ["a streamed server error", () => page('<template data-dgst="123456"></template>')],
    ["the error page", () => page('<div id="__next_error__">')],
  ])("never shares an answer with %s", async (_name, render) => {
    const env = environment();
    await visit(new Request(HUB), env, location(), render);
    expect(env.SHARED_PAGE_COPIES.put).not.toHaveBeenCalled();
  });

  it("the source of every shared page reads no cookie, country or experiment", () => {
    const files = ["spots/page.tsx", "spots/city/[city]/page.tsx", "spots/a-z/[city]/page.tsx", "spots/[id]/page.tsx", "itineraries/new/page.tsx",
      "trending/page.tsx", "trending/[slug]/page.tsx", "credits/page.tsx", "credits/[city]/page.tsx", "layout.tsx"];
    for (const file of files) {
      const source = readFileSync(`app/${file}`, "utf8");
      expect(source, file).not.toMatch(/\bcookies\(\s*\)|cf-ipcountry|accept-language|request\.cf|experiment/i);
      // The spot page reads one header: the host name of the preview Worker.
      const headerReads = [...source.matchAll(/equestHeaders\.get\("([^"]+)"\)/g)].map((match) => match[1]);
      expect(/\bheaders\(\s*\)/.test(source) ? headerReads : [], file).toEqual(file === "spots/[id]/page.tsx" ? ["host"] : []);
    }
  });

  it("a KV error goes on as without KV", async () => {
    const env = environment();
    env.SHARED_PAGE_COPIES.get.mockRejectedValue(new Error("KV down"));
    env.SHARED_PAGE_COPIES.put.mockRejectedValue(new Error("KV down"));
    const { response, text, origin } = await visit(new Request(HUB), env, location(), () => page("rendered"));
    expect([response.status, response.headers.get(EDGE_CACHE_HEADER)]).toEqual([200, "MISS"]);
    expect(text).toContain("rendered");
    expect(origin).toHaveBeenCalledTimes(1);
  });

  it("a damaged value goes on as without KV", async () => {
    const env = environment();
    env.SHARED_PAGE_COPIES.get.mockResolvedValue(new TextEncoder().encode("not gzip").buffer as ArrayBuffer);
    expect((await visit(new Request(HUB), env, location(), () => page("rendered"))).text).toContain("rendered");
  });

  it("a KV read that never answers costs only the time limit", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const env = environment();
    env.SHARED_PAGE_COPIES.get.mockReturnValue(new Promise(() => {}));
    const answer = visit(new Request(HUB), env, location(), () => page("rendered"));
    let done = false;
    void answer.then(() => { done = true; });
    await vi.advanceTimersByTimeAsync(READ_LIMIT_MS - 1);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    vi.useRealTimers();
    expect((await answer).text).toContain("rendered");
    expect(READ_LIMIT_MS).toBeLessThanOrEqual(250);
  });

  it.each([[600, "shared", "SHARED"], [2_000, "rendered", null]])("a copy after %i ms against an app that needs 1000 ms: the visitor gets the %s page", async (ms, text, front) => {
    const env = environment();
    await visit(new Request(HUB), env, location(), () => page("shared"));
    const value = [...env.SHARED_PAGE_COPIES.store.values()][0].value;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    env.SHARED_PAGE_COPIES.get.mockImplementation(() => new Promise((resolve) => { setTimeout(() => resolve(value), ms); }));
    const place = location();
    const answer = visit(new Request(HUB), env, place, () => new Promise<Response>((resolve) => { setTimeout(() => resolve(page("rendered")), 1_000); }));
    let done = false;
    void answer.then(() => { done = true; });
    for (let waited = 0; waited < 10_000 && !done; waited += 50) { await vi.advanceTimersByTimeAsync(50); await new Promise((resolve) => setImmediate(resolve)); }
    // Also the slower of the two ends now: a late copy must not replace the newer page of the app.
    for (let waited = 0; waited < 3_000; waited += 50) { await vi.advanceTimersByTimeAsync(50); await new Promise((resolve) => setImmediate(resolve)); }
    vi.useRealTimers();
    const result = await answer;
    expect(result.origin).toHaveBeenCalledTimes(1);
    expect(env.SHARED_PAGE_COPIES.get).toHaveBeenCalledTimes(2); // one per lookup: the first visit and this one
    expect(result.text).toContain(text);
    expect(result.response.headers.get("x-localley-cache-front")).toBe(front);
    expect((await visit(new Request(HUB), env, place, () => page("no"))).text).toContain("rendered");
    expect(env.SHARED_PAGE_COPIES.get).toHaveBeenCalledTimes(2);
  });

  it("a slow or failed KV write does not hold the page back", async () => {
    const env = environment();
    env.SHARED_PAGE_COPIES.put.mockReturnValue(new Promise(() => {}));
    const cache = location();
    const pending: Promise<unknown>[] = [];
    const response = await serveWithEdgeCache(new Request(HUB), "v1", cache, (promise) => pending.push(promise), async () => page("rendered"), undefined, () => clock,
      { stored: (r, entry) => writeSharedPage(r, entry, "v1", env, cache, () => clock), gone: async () => {} });
    expect(await response.text()).toContain("rendered");
  });

  /** One visit every 10 minutes for 48 hours in each location; the page expires after 5 minutes, so each visit renders. */
  async function twoDays(env: ReturnType<typeof environment>, places: ReturnType<typeof location>[]) {
    let renders = 0;
    const start = clock;
    for (; clock < start + 48 * HOUR; clock += 10 * 60_000) for (const place of places) await visit(new Request(HUB), env, place, () => page(`render ${++renders}`));
    return renders;
  }

  it("writes one page at most once in 6 hours over all locations", async () => {
    const env = environment();
    expect(await twoDays(env, [location(), location(), location()])).toBeGreaterThan(500);
    expect(WRITE_INTERVAL_SECONDS).toBe(6 * 3600);
    expect(env.SHARED_PAGE_COPIES.put.mock.calls.length).toBeGreaterThan(4);
    expect(env.SHARED_PAGE_COPIES.put.mock.calls.length).toBeLessThanOrEqual(8);
  });

  it("also when every KV write fails: at most once in 6 hours per location", async () => {
    const env = environment();
    env.SHARED_PAGE_COPIES.put.mockRejectedValue(new Error("KV down"));
    await twoDays(env, [location(), location()]);
    expect(env.SHARED_PAGE_COPIES.put.mock.calls.length).toBeGreaterThan(8);
    expect(env.SHARED_PAGE_COPIES.put.mock.calls.length).toBeLessThanOrEqual(16);
  });

  it("does not write when the claim cannot be stored or the minute limit is reached", async () => {
    const noClaim = environment();
    const cache = location();
    const put = cache.put.getMockImplementation()!;
    cache.put.mockImplementation(async (request, response) => { if (request.url.includes("__shared-claim")) throw new Error("full"); return put(request, response); });
    await visit(new Request(HUB), noClaim, cache, () => page("a"));
    expect(noClaim.SHARED_PAGE_COPIES.put).not.toHaveBeenCalled();
    const busy = environment(kvStore(), async () => ({ success: false }));
    expect((await visit(new Request(HUB), busy, location(), () => page("a"))).text).toContain("a");
    expect(busy.SHARED_PAGE_COPIES.put).not.toHaveBeenCalled();
  });

  it("no location answers with a copy of 48 hours or more, also when later writes fail or KV keeps it too long", async () => {
    const env = environment();
    await visit(new Request(SPOT), env, location(), () => spotPage("first"));
    expect(env.SHARED_PAGE_COPIES.put.mock.calls[0][2].expirationTtl).toBe(MAX_AGE_SECONDS);
    expect(MAX_AGE_SECONDS).toBe(48 * 3600);
    env.SHARED_PAGE_COPIES.put.mockRejectedValue(new Error("KV down"));
    clock += 48 * HOUR - 1000;
    expect((await visit(new Request(SPOT), env, location(), () => spotPage("second"))).text).toContain("first");
    clock += 1000;
    const late = location();
    expect((await visit(new Request(SPOT), env, late, () => spotPage("second"))).text).toContain("second");
    // KV forgets to delete: the age in the value still counts.
    for (const entry of env.SHARED_PAGE_COPIES.store.values()) entry.until = Infinity;
    expect((await visit(new Request(SPOT), env, location(), () => spotPage("third"))).text).toContain("third");
  });

  it("an old shared copy answers at once and is renewed by the app; a local copy never lives longer than before", async () => {
    const env = environment();
    await visit(new Request(SPOT), env, location(), () => spotPage("first"));
    clock += 8 * HOUR;
    const place = location();
    const stale = await visit(new Request(SPOT), env, place, () => spotPage("second"));
    expect(stale.text).toContain("first");
    expect(stale.response.headers.get(EDGE_CACHE_HEADER)).toBe("STALE");
    expect(stale.origin).toHaveBeenCalledTimes(1);
    expect((await visit(new Request(SPOT), env, place, () => spotPage("no"))).text).toContain("second");
    expect((await visit(new Request(SPOT), env, location(), () => spotPage("no"))).text).toContain("second");
  });

  it("a removed page leaves KV at the first renewal; a server error keeps the copy", async () => {
    const env = environment();
    await visit(new Request(SPOT), env, location(), () => spotPage("first"));
    clock += 2 * HOUR;
    await visit(new Request(SPOT), env, location(), () => page("broken", {}, 500));
    expect(env.SHARED_PAGE_COPIES.store.size).toBe(1);
    await visit(new Request(SPOT), env, location(), () => page("gone", {}, 404));
    expect(env.SHARED_PAGE_COPIES.store.size).toBe(0);
    expect((await visit(new Request(SPOT), env, location(), () => page("gone", {}, 404))).response.status).toBe(404);
  });

  it.each(["off", undefined, "true"])("SHARED_PAGES=%s: KV is not touched and the pages work as before", async (value) => {
    const env = { ...environment(), SHARED_PAGES: value };
    const cache = location();
    expect((await visit(new Request(HUB), env, cache, () => page("rendered"))).response.headers.get(EDGE_CACHE_HEADER)).toBe("MISS");
    expect((await visit(new Request(HUB), env, cache, () => page("no"))).response.headers.get("x-localley-cache-front")).toBe("HIT");
    for (const call of [env.SHARED_PAGE_COPIES.get, env.SHARED_PAGE_COPIES.getWithMetadata, env.SHARED_PAGE_COPIES.put, env.SHARED_PAGE_COPIES.delete]) expect(call).not.toHaveBeenCalled();
  });

  it("the app and the cache front have the same switch and the same namespace", () => {
    const app = readFileSync("wrangler.jsonc", "utf8").split('"production": {')[1];
    const front = readFileSync("cloudflare/opennext/cache-front.wrangler.jsonc", "utf8");
    for (const pattern of [/"SHARED_PAGES": "(on|off)"/, /"SHARED_PAGE_COPIES", "id": "([0-9a-f]{32})"/]) {
      expect(pattern.exec(app)?.[1]).toBeTruthy();
      expect(pattern.exec(front)?.[1]).toBe(pattern.exec(app)?.[1]);
    }
  });
});
