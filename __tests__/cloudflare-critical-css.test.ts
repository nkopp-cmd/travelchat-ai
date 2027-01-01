import { describe, expect, it, vi } from "vitest";
import { applyCriticalCss, CITY_CRITICAL_CSS_PATH, isCriticalCss, loadCriticalCss, PLANNER_CRITICAL_CSS_PATH, SPOT_CRITICAL_CSS_PATH, withCriticalCss, withoutSheetPreloads } from "@/cloudflare/opennext/critical-css";
import { EDGE_CACHE_HEADER, serveWithEdgeCache } from "@/cloudflare/opennext/edge-html-cache";
// @ts-expect-error -- plain ESM build script without type declarations
import { CITY_CRITICAL_CSS_ASSET, PLANNER_CRITICAL_CSS_ASSET, SPOT_CRITICAL_CSS_ASSET, spotSprite } from "../scripts/cf-static-public-html.mjs";

const A = "/_next/static/chunks/a.css";
const B = "/_next/static/chunks/b.css";
const critical = { css: { [A]: ".hero{color:#fff}", [B]: "" } };
// Spot page order (b before a) differs from the build's key order: the page order must win.
const spot = `<!DOCTYPE html><html><head><meta charSet="utf-8"/><link rel="stylesheet" href="${B}" data-precedence="next"/>`
  + `<link rel="stylesheet" href="${A}" data-precedence="next"/><title>Spot</title></head><body><h1 class="hero">x</h1></body></html>`;
const CITY_URL = "https://www.localley.io/spots/city/seoul";
const SPOT_URL = "https://www.localley.io/spots/0022dc9c-5f13-41fd-9940-38a190795704";

describe("spot critical CSS", () => {
  it("inlines the rules in page order, makes every sheet async and keeps a noscript fallback", () => {
    const out = applyCriticalCss(spot, critical)!;
    const head = out.slice(0, out.indexOf("</head>"));
    expect(head).toContain(`<link rel="stylesheet" href="${B}" data-precedence="next" media="print" onload="this.media='all'"><style>.hero{color:#fff}</style><link rel="stylesheet" href="${A}" data-precedence="next" media="print" onload="this.media='all'">`);
    expect(head.replace(/<noscript>[\s\S]*?<\/noscript>/, "")).not.toMatch(/<link\b(?![^>]*media="print")[^>]*rel="stylesheet"/);
    expect(head).toContain(`<noscript><link rel="stylesheet" href="${B}" data-precedence="next"/><link rel="stylesheet" href="${A}" data-precedence="next"/></noscript>`);
    expect(out.slice(out.indexOf("</head>"))).toBe(spot.slice(spot.indexOf("</head>")));
  });

  it("leaves pages that do not link exactly the build's sheets unchanged", () => {
    expect(applyCriticalCss(spot.replace(B, "/_next/static/chunks/other.css"), critical)).toBeNull();
    expect(applyCriticalCss(spot.replace(`<link rel="stylesheet" href="${B}" data-precedence="next"/>`, ""), critical)).toBeNull();
    expect(applyCriticalCss(spot.replace(`href="${A}"`, `href="${A}" media="print"`), critical)).toBeNull();
    expect(applyCriticalCss(applyCriticalCss(spot, critical)!, critical)).toBeNull();
    expect(applyCriticalCss("<html><body>no head</body></html>", critical)).toBeNull();
  });

  it("accepts only a well-formed asset", () => {
    expect(isCriticalCss(critical)).toBe(true);
    expect(isCriticalCss({ css: { [A]: "</style><script>" } })).toBe(false);
    expect(isCriticalCss({ css: { [A]: 1 } })).toBe(false);
    expect(isCriticalCss(null)).toBe(false);
    expect(isCriticalCss({ ...critical, sprite: {} })).toBe(false);
    const unsafe = '<svg xmlns="http://www.w3.org/2000/svg"><script></script></svg>';
    expect(isCriticalCss({ ...critical, sprite: { href: "/icons/sprite-abc.svg", source: unsafe } })).toBe(false);
    expect(CITY_CRITICAL_CSS_PATH).toBe(`/${CITY_CRITICAL_CSS_ASSET}`);
    expect(SPOT_CRITICAL_CSS_PATH).toBe(`/${SPOT_CRITICAL_CSS_ASSET}`);
  });

  it("loads the asset once per isolate and retries after a failed read", async () => {
    const assets = { fetch: vi.fn(async () => new Response("nope", { status: 404 })) };
    expect(await loadCriticalCss(assets)).toBeNull();
    assets.fetch.mockImplementation(async () => Response.json(critical));
    expect(await loadCriticalCss(assets)).toEqual(critical);
    expect(await loadCriticalCss(assets)).toEqual(critical);
    expect(assets.fetch).toHaveBeenCalledTimes(2);
    expect(new URL((assets.fetch.mock.calls[1] as unknown as [Request])[0].url).pathname).toBe(SPOT_CRITICAL_CSS_PATH);
    expect(await loadCriticalCss(undefined)).toBeNull();
  });

  it("keeps the planner rules separate from the spot rules in the same isolate", async () => {
    vi.resetModules();
    const { loadCriticalCss: load } = await import("@/cloudflare/opennext/critical-css");
    const planner = { css: { [A]: ".planner-page{display:flex}" } };
    const fetch = vi.fn(async (request: Request) =>
      Response.json(new URL(request.url).pathname === `/${PLANNER_CRITICAL_CSS_ASSET}` ? planner : critical));
    expect(await load({ fetch }, PLANNER_CRITICAL_CSS_PATH)).toEqual(planner);
    expect(await load({ fetch })).toEqual(critical);
    expect(await load({ fetch }, PLANNER_CRITICAL_CSS_PATH)).toEqual(planner);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("a request never waits for the load of another request (that visitor may have left)", async () => {
    vi.resetModules();
    const { loadCriticalCss: load } = await import("@/cloudflare/opennext/critical-css");
    const fetch = vi.fn(async () => Response.json(critical)).mockImplementationOnce(() => new Promise<Response>(() => undefined));
    void load({ fetch });
    const second = await Promise.race([load({ fetch }), new Promise((resolve) => setTimeout(() => resolve("hangs"), 50))]);
    expect(second).toEqual(critical);
    expect(await load({ fetch })).toEqual(critical);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("keeps the original bytes without critical CSS or on a mismatch", async () => {
    const res = () => new Response(spot.replace(A, "/x.css"), { headers: { "content-type": "text/html", "content-length": "9" } });
    const same = res();
    expect(await withCriticalCss(same, null)).toBe(same);
    const mismatch = await withCriticalCss(res(), critical);
    expect(await mismatch.text()).toBe(spot.replace(A, "/x.css"));
    expect(mismatch.headers.has("content-length")).toBe(false);
  });

  it("push CI2: drops the build sheets' preload Link entries once the sheets are async, keeps other entries", async () => {
    // Live shape from Next.js on /spots/<id> (2026-11-22).
    const live = `</>; rel=preconnect; crossorigin="", <${B}>; rel=preload; as="style", <${A}>; rel=preload; as="style", </_next/static/chunks/other.css>; rel=preload; as="style"`;
    const page = (body: string, link: string) => new Response(body, { headers: { "content-type": "text/html", link } });
    const out = await withCriticalCss(page(spot, live), critical);
    expect(await out.text()).toContain("<style>.hero{color:#fff}</style>");
    expect(out.headers.get("link")).toBe(`</>; rel=preconnect; crossorigin="", </_next/static/chunks/other.css>; rel=preload; as="style"`);
    const only = await withCriticalCss(page(spot, `<${A}>; rel=preload; as="style", <${B}>; rel=preload; as=style`), critical);
    expect(only.headers.has("link")).toBe(false);
    // Blocking sheets (no rewrite) keep their preloads.
    const mismatch = await withCriticalCss(page(spot.replace(A, "/x.css"), live), critical);
    expect(mismatch.headers.get("link")).toBe(live);
    expect(withoutSheetPreloads(`<${A}>; rel=preload; as="font"`, critical)).toBe(`<${A}>; rel=preload; as="font"`);
  });

  it.each([
    [SPOT_URL, "spot"],
    ["https://www.localley.io/itineraries/new?city=Seoul&days=1", "planner"],
    [CITY_URL, "city"],
    ["https://www.localley.io/spots/city/tokyo?utm_source=google", "city"],
  ])(
    "edge cache stores the rewritten HTML only for eligible requests at %s", async (url, kind) => {
      const store = new Map<string, Response>();
      const cache = { match: async (r: Request) => store.get(r.url)?.clone(), put: async (r: Request, res: Response) => { store.set(r.url, res); } };
      const page = () => new Response(spot, { headers: { "content-type": "text/html; charset=utf-8" } });
      const rewrite = vi.fn(async (response: Response) => withCriticalCss(response, critical));
      const pending: Promise<unknown>[] = [];
      const serve = (url: string) => serveWithEdgeCache(new Request(url), "v1", cache, (p) => pending.push(p), async () => page(), rewrite);
      const miss = await serve(url);
      expect(rewrite).toHaveBeenCalledWith(expect.any(Response), kind);
      expect(miss.headers.get(EDGE_CACHE_HEADER)).toBe("MISS");
      expect(await miss.text()).toContain("<style>.hero{color:#fff}</style>");
      await Promise.all(pending);
      const hit = await serve(url);
      expect(hit.headers.get(EDGE_CACHE_HEADER)).toBe("HIT");
      expect(await hit.text()).toContain("<style>.hero{color:#fff}</style>");
      expect(rewrite).toHaveBeenCalledTimes(1);
      for (const suffix of ["?view=map", "?page=2", "?category=Beauty"]) {
        expect(await (await serve(CITY_URL + suffix)).text()).toBe(spot);
      }
      expect(await (await serve("https://www.localley.io/pricing")).text()).toBe(spot);
      expect(await (await serve(`${SPOT_URL}?data_candidate=1`)).text()).toBe(spot);
      expect(rewrite).toHaveBeenCalledTimes(1);
    },
  );
});

describe("spot chunks start after the hero (Push AM2)", () => {
  const hero = '<img alt="Spot" fetchPriority="high" data-nimg="fill" src="/media/spot/x.webp"/>';
  const withChunks = (body: string) => spot.replace("<title>", '<script src="/_next/static/chunks/main.js" async=""></script><title>')
    .replace("</body>", `${body}<script src="/_next/static/chunks/page.js" async=""></script></body>`);

  it("moves the chunks and the async sheets into the post-hero loader after critical CSS", async () => {
    const out = await (await withCriticalCss(new Response(withChunks(hero), { headers: { "content-type": "text/html" } }), critical)).text();
    expect(out).toContain("<style>.hero{color:#fff}</style>");
    expect(out).not.toMatch(/<script src="\/_next\/static\/chunks\/(main|page)\.js"/);
    expect(out).not.toMatch(/media="print"/);
    expect(out).toContain(`var S=["/_next/static/chunks/main.js","/_next/static/chunks/page.js"]`);
    expect(out).toContain(`C=["${B}","${A}"]`);
    expect(out).toContain(`<noscript><link rel="stylesheet" href="${B}" data-precedence="next"/>`);
  });

  it("a city listing photo never defers the chunks or changes the page body", async () => {
    const html = withChunks(hero);
    const out = await (await withCriticalCss(new Response(html), critical, "city")).text();
    expect(out).toContain('media="print"');
    expect(out).toContain('src="/_next/static/chunks/main.js"');
    expect(out.slice(out.indexOf("</head>"))).toBe(html.slice(html.indexOf("</head>")));
  });

  it("starts only the city entry and keeps the filters, flight data and styles intact", async () => {
    const cityEntry = `/_next/static/chunks/city-entry-${"a".repeat(32)}.js`;
    const assets = { ...critical, cityEntry };
    expect(isCriticalCss(assets)).toBe(true);
    expect(isCriticalCss({ ...assets, cityEntry: '"><script>' })).toBe(false);
    const filters = '<fieldset disabled="" aria-label="Spot filters"></fieldset>';
    const flight = '<script>(self.__next_f=self.__next_f||[]).push([0])</script>';
    const html = withChunks(filters + flight).replace("</head>",
      '<link rel="preload" as="script" href="/_next/static/chunks/main.js"/></head>');
    const render = async (input: string) => (await withCriticalCss(new Response(input), assets, "city")).text();
    const out = await render(html);
    expect(out).toContain(`<script defer src="${cityEntry}" data-chunks="/_next/static/chunks/main.js /_next/static/chunks/page.js"`);
    expect(out).not.toContain("<script src=");
    expect(out.match(/<link [^>]*as="script"[^>]*>/g)).toEqual([
      '<link rel="preload" as="script" fetchpriority="low" href="/_next/static/chunks/main.js">',
      '<link rel="preload" as="script" fetchpriority="low" href="/_next/static/chunks/page.js">',
    ]);
    expect(out).toContain(filters + flight);
    expect(out).toContain(".space-y-6:has(>div>.animate-pulse){content-visibility:auto");
    expect(out).toContain('[aria-label="Quick filters"] button:is(:active,[aria-busy=true])');
    expect(out).toContain('fieldset[aria-label="Spot filters"]~div [data-spot-view=grid]>.spot-card{content-visibility:auto');
    expect(out).toContain('media="print"');
    expect(out).toContain("<noscript>");
    for (const other of [html.replace(filters, ""), html.replace(flight, ""), html.replace("page.js", "bad file.js")]) {
      expect(await render(other)).toBe(applyCriticalCss(other, assets));
    }
    expect(await (await withCriticalCss(new Response(html), assets, "planner")).text()).toBe(applyCriticalCss(html, assets));
  });

  it("keeps the original tab icon and enables the manifest before hydration only for photo spots", async () => {
    const links = '<link rel="manifest" href="/manifest.json"/><link rel="icon" href="/favicon.ico?v=1" sizes="48x48"/>';
    const page = withChunks(hero).replace("</head>", links + "</head>");
    const assets = { ...critical, iconBase64: "AAABAA==" };
    expect(isCriticalCss(assets)).toBe(true);
    expect(isCriticalCss({ ...assets, iconBase64: '"><script>' })).toBe(false);
    const out = await (await withCriticalCss(new Response(page), assets)).text();
    expect(out).toContain('<noscript><link rel="manifest" href="/manifest.json"/></noscript>');
    expect(out).toContain('data-entry-icon="/favicon.ico?v=1" href="data:image/x-icon;base64,AAABAA=="');
    expect(out).toContain('m.rel="manifest"');
    expect(out.indexOf("t.href=t.dataset.entryIcon")).toBeGreaterThan(0);
    expect(out.indexOf("t.href=t.dataset.entryIcon")).toBeLessThan(out.indexOf("e.src=u"));
    expect(await (await withCriticalCss(new Response(page), assets, "city")).text()).toContain(links);
    expect(await (await withCriticalCss(new Response(page.replace(hero, "")), assets)).text()).toContain(links);
  });

  it("accepts the generated Phosphor artwork packaged with the spot rules", async () => {
    const sprite = await spotSprite(process.cwd());
    expect(sprite?.source).toContain("<symbol");
    expect(isCriticalCss({ ...critical, sprite })).toBe(true);
  });

  it("inlines only referenced symbols for a deferred photo and restores their URLs before hydration", async () => {
    const href = "/icons/sprite-abc.svg";
    const source = '<svg xmlns="http://www.w3.org/2000/svg"><!-- license --><symbol id="Map"><path d="M1 1"></path></symbol><symbol id="Other"></symbol></svg>';
    expect(isCriticalCss({ ...critical, sprite: { href, source } })).toBe(true);
    const icon = `<svg><use href="${href}#Map"></use></svg>`;
    const rewrite = async (html: string) => (await withCriticalCss(new Response(html), { ...critical, sprite: { href, source } })).text();
    const out = await rewrite(withChunks(hero + icon + icon));
    expect(out).toContain(`data-spot-icons="${href}"`);
    expect(out).toContain("<!-- license -->");
    expect(out.match(/<symbol id="Map"/g)).toHaveLength(1);
    expect(out).not.toContain('id="Other"');
    expect(out.match(/<use data-spot-icon="" href="#Map"/g)).toHaveLength(2);
    expect(out.indexOf('u.removeAttribute("data-spot-icon")')).toBeGreaterThan(0);
    expect(out.indexOf('u.removeAttribute("data-spot-icon")')).toBeLessThan(out.indexOf("e.src=u"));
    expect(await rewrite(withChunks(icon))).toContain(icon);
    expect(await rewrite(withChunks(hero + icon + icon.replace("#Map", "#Unknown")))).toContain(icon);
    expect(await rewrite(withChunks(hero + icon.replace("abc", "def")))).toContain("/icons/sprite-def.svg#Map");
    expect(await rewrite(withChunks(hero + icon).replace(A, "/changed.css"))).toContain(icon);
  });

  it("push CI2: a spot without a photo defers behind its intro text; a page with neither keeps its chunks", async () => {
    const intro = '<p data-testid="spot-intro" class="text-base">A quiet cafe.</p>';
    const text = await (await withCriticalCss(new Response(withChunks(intro)), critical)).text();
    expect(text).not.toMatch(/<script src="\/_next\/static\/chunks\/(main|page)\.js"/);
    expect(text).toContain('document.querySelector("p[data-testid=\\"spot-intro\\"]")');
    expect(text).toContain(`C=["${B}","${A}"]`);
    // With a photo the hero still wins: one loader, waiting for the image.
    const both = await (await withCriticalCss(new Response(withChunks(`${hero}${intro}`)), critical)).text();
    expect(both.match(/var S=/g)).toHaveLength(1);
    expect(both).toContain('document.querySelector("img[fetchpriority=\\"high\\"]")');
    const noPhoto = await (await withCriticalCss(new Response(withChunks("<p>x</p>")), critical)).text();
    expect(noPhoto).toContain('<script src="/_next/static/chunks/page.js" async=""></script>');
    expect(noPhoto).toContain("<style>.hero{color:#fff}</style>");
    const mismatch = withChunks(hero).replace(A, "/x.css");
    expect(await (await withCriticalCss(new Response(mismatch), critical)).text()).toBe(mismatch);
  });
});
