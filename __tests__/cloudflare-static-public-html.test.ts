import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
// @ts-expect-error -- plain ESM build script without type declarations
import { assertStaticPrerender, CITY_TEMPLATE_FIXTURE, CRITICAL_CSS_PAGES, firstPaintRules, HELP_COUNTRY_SLUGS, inlineCriticalCss, NEWSLETTER_STATE_SLUGS, packageStaticPublicHtml, PLANNER_TEMPLATE_FIXTURE, seoulBookSlugs, SPOT_CRITICAL_CSS_ASSET, SPOT_TEMPLATE_FIXTURE, templateCriticalCss, spotTemplate, STATIC_PUBLIC_PAGES } from "../scripts/cf-static-public-html.mjs";
import { HELP_COUNTRIES } from "../lib/help/phrases";
import { BLOG_POSTS } from "../lib/blog/posts";
import { NEWSLETTER_STATES } from "../lib/newsletter/states";

const page = '<!DOCTYPE html><html lang="en"><head><script src="/_next/static/chunks/a.js" async=""></script></head><body>Localley</body></html>';
const route = (initialRevalidateSeconds: number | false) => ({ initialRevalidateSeconds, srcRoute: "/" });

let root: string | undefined;
afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true });
  root = undefined;
});

async function buildTree(routes: Record<string, unknown>, html = page) {
  root = await mkdtemp(path.join(tmpdir(), "static-html-"));
  await mkdir(path.join(root, ".next", "server", "app"), { recursive: true });
  await mkdir(path.join(root, ".open-next", "assets"), { recursive: true });
  await writeFile(path.join(root, ".next", "prerender-manifest.json"), JSON.stringify({ routes }));
  for (const file of Object.values(STATIC_PUBLIC_PAGES) as string[]) {
    await mkdir(path.dirname(path.join(root, ".next", "server", "app", file)), { recursive: true });
    await writeFile(path.join(root, ".next", "server", "app", file), html);
  }
  return root;
}

describe("static public HTML assets", () => {
  it("covers only the fully static public pages", () => {
    expect(Object.keys(STATIC_PUBLIC_PAGES)).toEqual(["/", "/pricing", "/help", ...HELP_COUNTRY_SLUGS.map((s: string) => `/help/${s}`),
      ...HELP_COUNTRY_SLUGS.map((s: string) => `/help/${s}/pay`), ...HELP_COUNTRY_SLUGS.map((s: string) => `/help/${s}/open`), ...HELP_COUNTRY_SLUGS.map((s: string) => `/help/${s}/menu`),
      "/blog", ...BLOG_POSTS.map((p) => `/blog/${p.slug}`), "/vs/wanderlog", "/templates",
      "/newsletter", ...NEWSLETTER_STATE_SLUGS.map((s: string) => `/newsletter/${s}`), "/seoul/reservations",
      "/seoul/book", ...seoulBookSlugs().map((s: string) => `/seoul/book/${s}`)]);
    expect(STATIC_PUBLIC_PAGES["/seoul/reservations"]).toBe("seoul/reservations.html");
    expect(STATIC_PUBLIC_PAGES["/templates"]).toBe("templates.html");
    expect(STATIC_PUBLIC_PAGES["/newsletter"]).toBe("newsletter.html");
    expect(STATIC_PUBLIC_PAGES["/newsletter/check-email"]).toBe("newsletter/check-email.html");
    expect([...NEWSLETTER_STATE_SLUGS].sort()).toEqual(Object.keys(NEWSLETTER_STATES).sort());
    expect(STATIC_PUBLIC_PAGES["/blog/paying-in-seoul"]).toBe("blog/paying-in-seoul.html");
    expect(STATIC_PUBLIC_PAGES["/help/korea/open"]).toBe("help/korea/open.html");
    expect(STATIC_PUBLIC_PAGES["/help/korea/menu"]).toBe("help/korea/menu.html");
    expect(STATIC_PUBLIC_PAGES["/help/japan/pay"]).toBe("help/japan/pay.html");
    expect(STATIC_PUBLIC_PAGES["/help/korea"]).toBe("help/korea.html");
  });

  it("inlines critical CSS for the menu uploaders, Journal posts and Seoul booking pages", () => {
    expect([...CRITICAL_CSS_PAGES]).toEqual([
      "/", "/help", "/help/singapore/pay", "/pricing", ...HELP_COUNTRY_SLUGS.map((slug: string) => `/help/${slug}/menu`),
      ...BLOG_POSTS.map((p) => `/blog/${p.slug}`), "/vs/wanderlog",
      "/seoul/reservations", "/seoul/book", ...seoulBookSlugs().map((slug: string) => `/seoul/book/${slug}`),
    ]);
  });

  it("lists every help country page", () => {
    expect(HELP_COUNTRY_SLUGS).toEqual(HELP_COUNTRIES.map((c) => c.slug));
  });

  it("copies the exact prerendered bytes, scripts included", async () => {
    const all = Object.fromEntries(Object.keys(STATIC_PUBLIC_PAGES).map((r) => [r, route(false)]));
    const dir = await buildTree(all);
    expect(await packageStaticPublicHtml(dir)).toEqual(Object.entries(STATIC_PUBLIC_PAGES).map(([r, f]) => {
      const treatment = CRITICAL_CSS_PAGES.has(r) ? " (critical CSS)" : "";
      return `${r} -> ${f}${treatment}`;
    }));
    for (const file of Object.values(STATIC_PUBLIC_PAGES) as string[]) {
      expect(await readFile(path.join(dir, ".open-next", "assets", file), "utf8")).toBe(page);
    }
  });

  it("refuses a page that revalidates or is not prerendered", async () => {
    const all = Object.fromEntries(Object.keys(STATIC_PUBLIC_PAGES).map((r) => [r, route(false)]));
    await expect(packageStaticPublicHtml(await buildTree({ ...all, "/": route(60) }))).rejects.toThrow(/revalidates/);
    await rm(root!, { recursive: true, force: true });
    await expect(packageStaticPublicHtml(await buildTree({ "/": route(false) }))).rejects.toThrow(/\/pricing is not prerendered/);
  });

  it("refuses incomplete documents and frozen nonces", () => {
    const manifest = { routes: { "/": route(false) } };
    expect(() => assertStaticPrerender("/", manifest, page.slice(0, -7))).toThrow(/incomplete/);
    expect(() => assertStaticPrerender("/", manifest, page.replace("<script ", '<script nonce="abc" '))).toThrow(/nonce/);
  });

  it("home: inlines the used rules and loads every full sheet without blocking the first paint", async () => {
    root = await mkdtemp(path.join(tmpdir(), "critical-css-"));
    const chunks = path.join(root, "_next", "static", "chunks");
    await mkdir(chunks, { recursive: true });
    // Big sheet (> 8 KB): filtered to used rules. Small sheet: inlined whole, even rules on selectors the filter misses.
    const filler = Array.from({ length: 400 }, (_, i) => `.unused-${i}{color:red}`).join("");
    await writeFile(path.join(chunks, "big.css"), `.hero{color:#fff}.not-here{color:red}${filler}`);
    await writeFile(path.join(chunks, "small.css"), "[data-localley-design=borderless]{--ll-raised:1 2 3}.btn{color:blue}");
    const html = '<!DOCTYPE html><html lang="en" data-localley-design="borderless"><head>'
      + '<link rel="stylesheet" href="/_next/static/chunks/big.css" data-precedence="next"/>'
      + '<link rel="stylesheet" href="/_next/static/chunks/small.css" data-precedence="next"/>'
      + '<script src="/_next/static/chunks/a.js" async=""></script></head><body><h1 class="hero">Hi</h1><a class="btn">Go</a>'
      + '<script>self.__next_f.push([1,"x"])</script></body></html>';
    const out: string = await inlineCriticalCss(html, root);
    const style = /<style>([\s\S]*?)<\/style>/.exec(out)?.[1] ?? "";
    expect(style).toContain(".hero{color:#fff}");
    expect(style).not.toContain("not-here");
    expect(style).not.toContain("unused-1");
    expect(style).toContain("--ll-raised:1 2 3");
    const head = out.slice(0, out.indexOf("</head>")).replace(/<noscript>[\s\S]*?<\/noscript>/g, "");
    const links = head.match(/<link\b[^>]*rel="stylesheet"[^>]*>/g) ?? [];
    expect(links.map((l) => /href="([^"]+)"/.exec(l)?.[1]).sort()).toEqual(["/_next/static/chunks/big.css", "/_next/static/chunks/small.css"]);
    for (const link of links) expect(link).toMatch(/media="print"/);
    expect(out).toContain('self.__next_f.push([1,"x"])');
    expect(out).toMatch(/<script src="\/_next\/static\/chunks\/a\.js" async(="")?><\/script>/);
    expect(out).not.toContain("beasties");
  });

  it("home: a page without stylesheets stays unchanged", async () => {
    expect(await inlineCriticalCss(page, tmpdir())).toBe(page);
  });

  it("spot: critical rules per home stylesheet, matched against the spot template fixture", async () => {
    root = await mkdtemp(path.join(tmpdir(), "spot-critical-"));
    const chunks = path.join(root, "_next", "static", "chunks");
    await mkdir(chunks, { recursive: true });
    const filler = Array.from({ length: 400 }, (_, i) => `.unused-${i}{color:red}`).join("");
    await writeFile(path.join(chunks, "big.css"), `.spot-hero{color:#fff}.home-only{color:red}${filler}`);
    await writeFile(path.join(chunks, "font.css"), "@font-face{font-family:G;src:url(../media/g.woff2)format(\"woff2\")}");
    const home = '<!DOCTYPE html><html><head><link rel="stylesheet" href="/_next/static/chunks/big.css" data-precedence="next"/>'
      + '<link rel="stylesheet" href="/_next/static/chunks/font.css" data-precedence="next"/></head><body class="home-only"></body></html>';
    const template = '<!DOCTYPE html><html><head><link rel="stylesheet" href="/_next/static/chunks/old.css"/></head>'
      + '<body><h1 class="spot-hero">Spot</h1></body></html>';
    const result = await templateCriticalCss(home, template, root);
    expect(Object.keys(result.css)).toEqual(["/_next/static/chunks/big.css", "/_next/static/chunks/font.css"]);
    expect(result.css["/_next/static/chunks/big.css"]).toContain(".spot-hero{color:#fff}");
    expect(result.css["/_next/static/chunks/big.css"]).not.toContain("home-only");
    expect(result.css["/_next/static/chunks/big.css"]).not.toContain("unused-1");
    // Inline CSS resolves url() against the page, so relative font paths must become absolute.
    expect(result.css["/_next/static/chunks/font.css"]).toContain("url(/_next/static/media/g.woff2)");
    expect(await templateCriticalCss(page, template, root)).toBeNull();
  });

  it("city: includes the intro, booking links, city chips and both navigation bars", async () => {
    const hub = await readFile(path.join(process.cwd(), CITY_TEMPLATE_FIXTURE), "utf8");
    expect(hub).toContain('data-testid="concierge-line-hub"');
    expect(hub).toContain('data-testid="hub-plan-trip"');
    expect(hub).toContain("text-[15px] leading-6");
    expect(hub).toContain("city-chip-on");
    expect(hub).toContain("city-chip-off");
    expect(hub).toContain('class="spot-nav-slot"');
    expect(hub).toContain("spot-nav-action");
    expect(hub).toContain("grid-cols-7");
    expect(hub).toContain("spot-card-list");
    expect(hub.match(/data-app-chrome=/g)).toHaveLength(2);
    expect(hub).not.toMatch(/<script|<style|https?:/);
  });

  it("planner: the rules cover the reordered city picker, sticky actions and desktop intro", async () => {
    const picker = await readFile(path.join(process.cwd(), PLANNER_TEMPLATE_FIXTURE), "utf8");
    expect(picker).toContain("planner-page");
    expect(picker).toContain("planner-intro order-2 lg:order-1");
    expect(picker).toContain("min-[390px]:grid-cols-2");
    expect(picker).toContain("fixed inset-x-0 bottom-0");
    expect(picker).not.toMatch(/<script|<style|https?:/);
  });

  it("spot: the committed template fixture is a real spot page with the hero and stylesheet links", async () => {
    const fixture = await readFile(path.join(process.cwd(), SPOT_TEMPLATE_FIXTURE), "utf8");
    expect(fixture).toMatch(/<link rel="stylesheet" href="\/_next\/static\/chunks\/[^"]+\.css"/);
    expect(fixture).toMatch(/<img\b[^>]*fetchPriority="high"/i);
    expect(fixture).not.toMatch(/<script\b/);
    // FG3: the header's desktop CTA ("Start planning", sm:inline-flex) and mobile "Join free" (sm:hidden) must be in the
    // template, or their rules miss the critical CSS and the header shifts when the full sheet arrives (CLS 0.001).
    expect(fixture).toContain(">Start planning<");
    expect(fixture).toMatch(/class="[^"]*\bsm:inline-flex\b/);
    expect(fixture).toMatch(/class="[^"]*\bsm:hidden\b/);
    // NX1b: the round chat button (fixed, bottom right) and the phone free-plan lead with its GetYourGuide line were
    // missing from the template; the button painted in the page flow, then jumped into the corner when the full
    // sheet arrived (PSI mobile CLS 0.084).
    expect(fixture).toMatch(/<button\b[^>]*data-testid="spot-chat-open"[^>]*class="[^"]*\bfixed\b[^"]*\bh-14\b/);
    expect(fixture).toContain('data-testid="spot-plan-lead-mobile"');
    expect(fixture).toContain('data-testid="spot-gyg-top-link"');
    expect(fixture).not.toMatch(/<style\b|<noscript>|rel="(?:module)?preload"/);
    expect(SPOT_CRITICAL_CSS_ASSET).toBe("_localley/critical-spot.json");
  });

  it("spot NX5: the template is the first screen only (fixed header, nav and chat button kept, footer gone)", async () => {
    const fixture = await readFile(path.join(process.cwd(), SPOT_TEMPLATE_FIXTURE), "utf8");
    const full = await readFile(path.join(process.cwd(), "scripts/fixtures/spot-full.html"), "utf8");
    expect(full).toContain("<footer");
    expect(fixture).not.toContain("<footer");
    expect(fixture.length).toBeLessThan(full.length * 0.6);
    expect(fixture).toMatch(/<nav\b[^>]*class="[^"]*\bfixed\b/);
  });

  it("spot NX7: photo placeholder and trending rules reach the inline CSS from the variants fixture", async () => {
    // PSI mobile CLS 0.0158 on 82d4351: the placeholder icon grew 24 -> 56 px and the trending text moved 4 px when the
    // full sheet arrived, because the trimmed live fixture had neither block.
    root = await mkdtemp(path.join(tmpdir(), "spot-variants-"));
    const chunks = path.join(root, "_next", "static", "chunks");
    await mkdir(chunks, { recursive: true });
    const filler = Array.from({ length: 400 }, (_, i) => `.unused-${i}{color:red}`).join("");
    await writeFile(path.join(chunks, "app.css"), ".ll-photo-tile{display:grid}.ll-photo-tile-icon{width:clamp(20px,26%,56px)}"
      + "body:has(.spot-nav-slot) nav[data-app-chrome]{right:4rem}"
      + "body:has(nav[data-app-chrome]) .spot-nav-slot{height:var(--ll-nav-clearance)}"
      + "body:has(nav[data-app-chrome]) .spot-nav-action{border-radius:var(--ll-radius-control)}"
      + '.ll-photo-tile[data-tone="transport"]{--t:1}.h-5{height:1.25rem}.mt-0\\.5{margin-top:.125rem}.not-on-spot{color:red}' + filler);
    const home = '<!DOCTYPE html><html><head><link rel="stylesheet" href="/_next/static/chunks/app.css" data-precedence="next"/></head><body></body></html>';
    const template = await spotTemplate();
    expect(template.indexOf('data-fixture="first-screen-variants"')).toBeLessThan(template.indexOf("</body>"));
    const css = (await templateCriticalCss(home, template, root)).css["/_next/static/chunks/app.css"];
    for (const rule of [".ll-photo-tile-icon{", '.ll-photo-tile[data-tone="transport"]', ".h-5{", ".mt-0\\.5{"]) expect(css).toContain(rule);
    // The full stylesheet loads later. Keep chat beside the nav from the first paint.
    expect(css).toContain("nav[data-app-chrome]{right:4rem}");
    expect(css).toContain(".spot-nav-slot{height:var(--ll-nav-clearance)}");
    expect(css).toContain(".spot-nav-action{border-radius:var(--ll-radius-control)}");
    expect(css).not.toContain("not-on-spot");
  });

  it("spot NX5: interaction states and non-Latin font faces stay out of the inline CSS", () => {
    const css = ".a{color:red}.b:hover{color:blue}.c:focus-visible,.d{color:green}.group:hover .e{opacity:1}"
      + "@media (min-width:640px){.f:hover{color:red}.g{color:red}}@keyframes k{0%{opacity:0}to{opacity:1}}"
      + "@font-face{font-family:G;src:url(/c.woff2);unicode-range:U+400-45F}"
      + "@font-face{font-family:G;src:url(/l.woff2);unicode-range:U+??,U+131}"
      + "@font-face{font-family:G;src:url(/l2.woff2);unicode-range:U+0000-00FF}"
      + "@font-face{font-family:G Fallback;src:local(Arial);size-adjust:104%}";
    const out = firstPaintRules(css);
    expect(out).toContain(".a{color:red}");
    expect(out).not.toMatch(/hover|focus/);
    expect(out).toContain(".d{color:green}");
    expect(out).toContain("@media (min-width:640px){.g{color:red}}");
    expect(out).toContain("@keyframes k");
    expect(out).not.toContain("/c.woff2");
    expect(out).toContain("/l.woff2");
    expect(out).toContain("/l2.woff2");
    expect(out).toContain("local(Arial)");
    expect(firstPaintRules("")).toBe("");
  });
});
