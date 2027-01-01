// Copies the exact prerendered HTML of fully static public pages into the
// Workers static assets, after `opennextjs-cloudflare build`.
//
// Why: the asset service answers these GETs in every Cloudflare location
// without starting the Worker. Through the Worker, a visit to a quiet location
// (ICN for Korean visitors) misses the per-location edge cache after every
// deploy and then reads the prerender from R2 and the tag cache from D1 far
// away: field TTFB p75 1.6-3.6 s on mobile in Korea (Cloudflare RUM 2026-10-22).
//
// Only pages with `initialRevalidateSeconds: false` qualify: they change only
// on deploy, and the HTML ships in the same asset upload as its hashed chunks.
// The bytes are copied unchanged except for the pages in CRITICAL_CSS_PAGES.
// Their critical CSS is inlined and their full stylesheets load asynchronously.
import assert from "node:assert/strict";
import { copyFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import Beasties from "beasties";
import path from "node:path";
import postcss from "postcss";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { ENTRY_POSTS } from "../lib/landing/entry-posts.mjs";
import { blogSlugs } from "./blog-index.mjs";
import { createHash } from "node:crypto";
import { deferChunkScripts, HOME_HERO, loaderScript, prioritizePosterOverIcons } from "./cf-defer-scripts.mjs";

// route -> file in .next/server/app and in the asset directory
// ("/pricing" resolves to pricing.html under the default html_handling).
// The planner (/itineraries/new) renders its live city list and revalidates every 5 minutes,
// so it stays on the Worker with the edge HTML cache (cloudflare/opennext/edge-html-cache.ts).
// "Help me say this" phrase cards (app/help): force-static, one page per country in lib/help/phrases.ts.
export const HELP_COUNTRY_SLUGS = ["korea", "japan", "thailand", "vietnam", "taiwan", "singapore"];
const HELP_MENU_ROUTES = HELP_COUNTRY_SLUGS.map((slug) => `/help/${slug}/menu`);
// app/newsletter/[state] (generateStaticParams over lib/newsletter/states.ts; the test keeps both lists equal).
export const NEWSLETTER_STATE_SLUGS = ["thanks", "confirmed", "unsubscribed", "invalid", "check-email", "retry"];
// localley-seoul-book: venue slugs from lib/seoul-book/venues.json (same list as generateStaticParams: hidden records have no page).
export function seoulBookSlugs(file = fileURLToPath(new URL("../lib/seoul-book/venues.json", import.meta.url))) {
  return JSON.parse(readFileSync(file, "utf8")).venues.filter((v) => !v.hidden).map((v) => v.slug);
}
export const STATIC_PUBLIC_PAGES = {
  "/": "index.html",
  "/pricing": "pricing.html",
  "/help": "help.html",
  ...Object.fromEntries(HELP_COUNTRY_SLUGS.map((slug) => [`/help/${slug}`, `help/${slug}.html`])),
  ...Object.fromEntries(HELP_COUNTRY_SLUGS.map((slug) => [`/help/${slug}/pay`, `help/${slug}/pay.html`])),
  ...Object.fromEntries(HELP_COUNTRY_SLUGS.map((slug) => [`/help/${slug}/open`, `help/${slug}/open.html`])),
  ...Object.fromEntries(HELP_MENU_ROUTES.map((route) => [route, `${route.slice(1)}.html`])),
  // Journal (app/blog): force-static, one page per content/blog post. The RSS route stays on the Worker.
  "/blog": "blog.html",
  ...Object.fromEntries(blogSlugs().map((slug) => [`/blog/${slug}`, `blog/${slug}.html`])),
  // Push DR3: planner comparison (app/vs/wanderlog), force-static from lib/vs/wanderlog.ts.
  "/vs/wanderlog": "vs/wanderlog.html",
  // Push DT3: itinerary templates (app/templates), a pure prerender of lib/templates.ts (s-maxage=31536000). Through
  // the Worker its edge HIT took 1.0-1.1 s on a cold isolate from ci-1 (2026-11-28).
  "/templates": "templates.html",
  // Push ZA5: newsletter sign-up and its answer pages (app/newsletter, force-static; the form posts to /api). Through
  // the Worker their edge HIT took p50 797 ms from ci-1 (2026-12-05), / and /pricing 47-55 ms as assets.
  "/newsletter": "newsletter.html",
  ...Object.fromEntries(NEWSLETTER_STATE_SLUGS.map((slug) => [`/newsletter/${slug}`, `newsletter/${slug}.html`])),
  // Push OE1: the paid Seoul table-booking page (app/seoul/reservations, force-static; the form posts to
  // /api/concierge/request). Through the Worker it had no edge HIT: warm TTFB 72-89 ms (2026-12-14). Its notice and
  // status pages stay on the Worker (no asset under seoul/reservations/).
  "/seoul/reservations": "seoul/reservations.html",
  // localley-seoul-book B1/B3: the booking checker and one page per checked venue (force-static, lib/seoul-book).
  "/seoul/book": "seoul/book.html",
  ...Object.fromEntries(seoulBookSlugs().map((slug) => [`/seoul/book/${slug}`, `seoul/book/${slug}.html`])),
};

/**
 * Pages whose HTML gets inlined critical CSS (Push AL3, home LCP). The 25 KB gzip global sheet blocked the first
 * paint for one extra round trip: Lighthouse mobile LCP 2.1 s with the hero image already at fetchpriority high.
 * "/" first (the landing page). Push CI1: the journal posts too; their text LCP equals FCP, and the three blocking sheets
 * (29 KB) held FCP at 1.2 s in PSI mobile on paying-in-singapore. The lead paragraph is usually the largest text.
 * Push DJ2: "/pricing" (the checkout page) too; its H1 text LCP equalled FCP at 1205 ms in PSI mobile (3 runs, budget
 * 1200 ms), held by the same three blocking sheets. No hero, so its scripts stay unchanged.
 * Other pages keep the exact bytes.
 * Push DR3: "/vs/wanderlog" too (text LCP, no hero, same blocking sheets).
 * The Help menu uploader also has a text first view and uses the same blocking sheets.
 */
export const CRITICAL_CSS_PAGES = new Set([
  "/", "/help", "/help/singapore/pay", "/pricing", ...HELP_MENU_ROUTES, ...blogSlugs().map((slug) => `/blog/${slug}`), "/vs/wanderlog",
  "/seoul/reservations", "/seoul/book", ...seoulBookSlugs().map((slug) => `/seoul/book/${slug}`),
]);

const STYLESHEET_LINK = /<link\b[^>]*\brel="stylesheet"[^>]*>/g;
const hrefOf = (tag) => /\bhref="([^"]+)"/.exec(tag)?.[1] ?? null;
const isBlocking = (tag) => !/\bmedia="print"/.test(tag);

/**
 * Inline the CSS rules the page uses and load every full stylesheet without blocking the first paint
 * (media="print" + onload, a <noscript> fallback). Sheets under 8 KB are inlined whole: the rule filter drops the
 * [data-localley-design=borderless] token block on <html>, which left buttons and pills without colours.
 * Every original stylesheet keeps an async <link> with the same href, so React finds the resource on hydration and
 * does not insert (and wait for) a blocking copy.
 */
export async function inlineCriticalCss(html, assetsDir) {
  const before = (html.match(STYLESHEET_LINK) ?? []).map(hrefOf).filter(Boolean);
  if (!before.length) return html;
  const beasties = new Beasties({
    path: assetsDir, publicPath: "/", preload: "media", inlineThreshold: 8192, pruneSource: false,
    reduceInlineStyles: false, mergeStylesheets: true, inlineFonts: false, preloadFonts: false, logLevel: "warn",
  });
  // Beasties marks the root it worked on; the attribute is not ours and React would see an extra attribute on <html>.
  let out = (await beasties.process(html)).replace(/ data-beasties-container(?:="")?/g, "");
  const head = out.slice(0, out.indexOf("</head>"));
  const asyncLinks = (head.replace(/<noscript>[\s\S]*?<\/noscript>/g, "").match(STYLESHEET_LINK) ?? []);
  const missing = before.filter((href) => !asyncLinks.some((tag) => hrefOf(tag) === href));
  if (missing.length) {
    const tags = missing.map((href) => `<link rel="stylesheet" href="${href}" data-precedence="next" media="print" onload="this.media='all'">`).join("");
    out = out.replace("</head>", `${tags}</head>`);
  }
  const final = out.slice(0, out.indexOf("</head>")).replace(/<noscript>[\s\S]*?<\/noscript>/g, "").match(STYLESHEET_LINK) ?? [];
  assert.ok(final.every((tag) => !isBlocking(tag)), "a stylesheet still blocks the first paint");
  assert.match(out, /<style>[^<]+<\/style>/, "no critical CSS was inlined");
  return out;
}

// Spot detail pages (/spots/<uuid>) render per request on the Worker and are edge-cached for an hour
// (cloudflare/opennext/edge-html-cache.ts), so the build cannot rewrite their HTML. Instead it writes the critical CSS
// for the spot template here; the Worker inlines it into each spot HTML on an edge-cache miss
// (cloudflare/opennext/critical-css.ts). Push AL2: the hero photo loaded in 180 ms, but LCP waited on the same three
// render-blocking sheets as the home page.
export const SPOT_CRITICAL_CSS_ASSET = "_localley/critical-spot.json";

// Anonymous, unfiltered /spots/city/<slug>. Keep one of each repeated city chip,
// both navigation bars and the intro. No content or generated chunk names.
export const CITY_TEMPLATE_FIXTURE = "scripts/fixtures/city-critical.html";
export const CITY_CRITICAL_CSS_ASSET = "_localley/critical-city.json";

// The city picker is dynamic. Match the build's styles against its server markup,
// with text, URLs, scripts and repeated cards stripped. Never serve this fixture.
export const PLANNER_TEMPLATE_FIXTURE = "scripts/fixtures/planner-critical.html";
export const PLANNER_CRITICAL_CSS_ASSET = "_localley/critical-planner.json";
// The first screen of a live spot page (scripts and preloads removed), the template the rules are matched against.
// Push NX5: only the content down to 1.2 screens (phone and desktop) plus the fixed header, bottom nav and chat button;
// the async full sheet styles the rest long before anyone scrolls to it. Refresh it after a larger spot page
// redesign: curl a live /spots/<uuid>, strip <script> and preload tags, save it as scripts/fixtures/spot-full.html and
// run scripts/fixtures/trim-spot-fixture.mjs. A missing class only paints unstyled until the async full sheet
// arrives; it never breaks the page.
export const SPOT_TEMPLATE_FIXTURE = "scripts/fixtures/spot-critical.html";
// Push NX7: first-screen blocks only some spots show (photo placeholder tile, "why it is trending"); appended inside
// <body> so their rules reach the inline CSS whatever spot the fixture was cut from.
export const SPOT_TEMPLATE_VARIANTS = "scripts/fixtures/spot-critical-variants.html";
export async function spotTemplate(root = process.cwd()) {
  const [template, variants] = await Promise.all([SPOT_TEMPLATE_FIXTURE, SPOT_TEMPLATE_VARIANTS].map((file) => readFile(path.join(root, file), "utf8")));
  assert.ok(template.includes("</body>"), "the spot template has no </body>");
  return template.replace("</body>", () => `${variants}</body>`);
}

// Push NX5: rules that cannot paint before the async full sheet arrives stay out of the inline spot CSS.
// - interaction states (:hover, :focus, :focus-visible, :focus-within, :active): nobody hovers or tabs within the
//   first second, and the full sheet carries them;
// - @font-face for non-Latin subsets: a face with a unicode-range downloads only for those characters, and the full
//   sheet adds them. The Latin face (U+0-FF, minified "U+??") and faces without a range (the size-adjusted local
//   fallback that keeps text metrics stable) stay.
const INTERACTION_STATE = /:(?:hover|focus(?:-visible|-within)?|active)\b/;
const LATIN_RANGE = /U\+(?:\?\?|0+-0*FF)(?![0-9A-F?])/i;
export function firstPaintRules(css) {
  if (!css) return css;
  const root = postcss.parse(css);
  root.walkRules((rule) => {
    if (rule.parent?.type === "atrule" && /keyframes$/i.test(rule.parent.name)) return;
    const kept = rule.selectors.filter((selector) => !INTERACTION_STATE.test(selector));
    if (!kept.length) rule.remove();
    else if (kept.length < rule.selectors.length) rule.selectors = kept;
  });
  root.walkAtRules("font-face", (face) => {
    let range = null;
    face.walkDecls("unicode-range", (decl) => { range = decl.value; });
    if (range && !LATIN_RANGE.test(range)) face.remove();
  });
  root.walkAtRules((atRule) => { if (atRule.nodes && !atRule.nodes.length && atRule.name !== "font-face") atRule.remove(); });
  return root.toString();
}

/**
 * Critical CSS per stylesheet for dynamic pages. The planner, city hubs and spot detail use the same sheets as
 * "/" (root layout CSS), so their hrefs come from the home prerender; the order can differ between routes, so each
 * sheet is matched on its own and the Worker emits the entries in the page's own link order (cascade kept).
 * Returns null when "/" has no stylesheet. The Worker applies the CSS only when a page links exactly these sheets.
 */
export async function templateCriticalCss(homeHtml, templateHtml, assetsDir) {
  const head = homeHtml.slice(0, homeHtml.indexOf("</head>")).replace(/<noscript>[\s\S]*?<\/noscript>/g, "");
  const sheets = [...new Set((head.match(STYLESHEET_LINK) ?? []).map(hrefOf).filter(Boolean))];
  if (!sheets.length) return null;
  assert.ok((templateHtml.match(STYLESHEET_LINK) ?? []).length, "the template has no stylesheet link");
  const styleTags = (html) => html.match(/<style\b[^>]*>[\s\S]*?<\/style>/g) ?? [];
  const css = {};
  for (const href of sheets) {
    let first = true;
    const page = templateHtml.replace(STYLESHEET_LINK, () => (first ? ((first = false), `<link rel="stylesheet" href="${href}" data-precedence="next"/>`) : ""));
    const before = new Set(styleTags(page));
    css[href] = styleTags(await inlineCriticalCss(page, assetsDir)).filter((tag) => !before.has(tag))
      .map((tag) => tag.replace(/^<style\b[^>]*>/, "").replace(/<\/style>$/, "")).join("");
    css[href] = firstPaintRules(css[href]);
    assert.doesNotMatch(css[href], /<\/style/i, "critical CSS would close its <style> tag");
  }
  assert.ok(Object.values(css).some((rules) => rules.length > 0), "no critical CSS for the template");
  return { css };
}

export function assertStaticPrerender(route, manifest, html) {
  const entry = manifest.routes?.[route];
  assert.ok(entry, `${route} is not prerendered`);
  assert.equal(entry.initialRevalidateSeconds, false, `${route} revalidates; it must stay on the Worker`);
  assert.match(html, /^<!DOCTYPE html>/i, `${route} prerender is not an HTML document`);
  assert.match(html, /<\/html>\s*$/, `${route} prerender is incomplete`);
  // A per-request nonce would be frozen into every response.
  assert.doesNotMatch(html, /\bnonce="[^"]+"/, `${route} prerender carries a nonce`);
}

// Keep the full Next application for members and interactive controls. Reading
// these documents needs only the small entry script and native HTML.
// A blocked script must not leave the mobile drawer button inert. Expose
// the same server-rendered navigation links, without duplicating the menu.
const MENU_FALLBACK = `<style id="entry-menu-fallback">@media(max-width:47.99rem){
header[data-app-chrome]>div{height:auto;flex-wrap:wrap}
header[data-app-chrome] button[aria-haspopup="dialog"]{display:none}
header[data-app-chrome] nav{display:flex;order:1;width:100%;overflow-x:auto}
}</style>`;
const POST_TEXT = { marker: /<article><h1\b/, selector: "article > p:nth-of-type(2)" };
const ENTRY_TARGETS = new Map([
  ["/", HOME_HERO],
  ["/help/singapore/pay", { marker: /id="pay-cards"/, selector: 'section[aria-labelledby="pay-cards"] li' }],
  ["/help", { marker: /id="help-pay"/, selector: "main header p" }],
  ...Array.from(ENTRY_POSTS, slug => [`/blog/${slug}`, POST_TEXT]),
]);
const FLIGHT = /<script>((?:\(self\.__next_f=self\.__next_f\|\|\[\]\)|self\.__next_f)\.push\([\s\S]*?\))<\/script>/g;

function tabIcon() {
  return readFileSync(new URL("../app/favicon.ico", import.meta.url)).toString("base64");
}

// The map competes with the whole site's icon sprite and five pin photos.
// Inline just the symbols used on this page. Keep their original IDs for
// <use>, and the license comment from the generated Phosphor file.
function prioritizeMap(html) {
  const hints = html.match(/<link rel="preload" as="image" imagesrcset="\/images\/landing\/[^"]+"[^>]*>/g);
  if (hints && html.includes("<style>")) {
    // React expects the originals in the body. The browser coalesces identical hints.
    html = html.replace("<style>", () => hints.join("") + "<style>");
  }
  // The full stylesheet restores the photos over the icons after map paint.
  html = html.replace(/(<style>[^<]*?\.ll-hero-pin-photo\{[^}]*?)background:var\(--ll-pin-photo\)[^;]+;/, "$1");
  const sprite = html.match(/<use href="(\/icons\/sprite-[a-f0-9]+\.svg)#/)?.[1];
  if (!sprite) return html;
  const source = readFileSync(new URL("../public" + sprite, import.meta.url), "utf8");
  const symbols = source.replace(/<symbol id="([^"]+)"[\s\S]*?<\/symbol>/g,
    (symbol, id) => html.includes(`${sprite}#${id}"`) ? symbol : "");
  const inline = symbols.replace("<svg ", `<svg data-entry-icons="${sprite}" aria-hidden="true" style="display:none" `);
  return html.replaceAll(`<use href="${sprite}#`, '<use href="#')
    .replace("</body>", () => inline + "</body>");
}

export async function entryDocument(html, route, assets) {
  const hero = ENTRY_TARGETS.get(route);
  if (!hero || !hero.marker.test(html)) return html;
  const bodies = [...html.matchAll(FLIGHT)].map(match => match[1]);
  if (!bodies[0]?.startsWith("(self.__next_f=")) return html;
  const shell = html.replace(FLIGHT, "");
  if (shell.includes("self.__next_f")) return html;

  // Keep the content-addressed Flight payload with the archived Next chunks.
  const flight = bodies.join(";\n") + ";\n";
  const hash = createHash("sha256").update(flight).digest("hex").slice(0, 32);
  const src = `/_next/static/chunks/entry-${hash}.js`;
  const { build } = await import("esbuild");
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL("./public-entry.ts", import.meta.url))],
    bundle: true, minify: true, write: false, format: "iife", globalName: "LocalleyEntry", target: "es2020",
  });
  const result = deferChunkScripts(shell, hero, (scripts, _preloads, sheets, selector) => {
    const urls = JSON.stringify([src, ...scripts]).replace(/</g, "\\u003c");
    // Full CSS still arrives after first paint even without interaction.
    return loaderScript([], [], sheets, selector)
      + `<script>${outputFiles[0].text}LocalleyEntry.startEntry(${urls})</script>`;
  });
  if (result === shell) return html;
  await mkdir(path.dirname(path.join(assets, src)), { recursive: true });
  await writeFile(path.join(assets, src), flight);
  if (route === "/") return prioritizePosterOverIcons(prioritizeMap(result), tabIcon());
  if (route === "/help" || hero === POST_TEXT) {
    return result.replace("</head>", `${MENU_FALLBACK}<script>document.getElementById("entry-menu-fallback").disabled=true</script></head>`);
  }
  return result;
}

// Bundle the generated Phosphor file with the spot rules. A cache miss needs
// no second asset read. The Worker selects only symbols in the rendered page.
export async function spotSprite(root) {
  const dir = path.join(root, "public/icons");
  const file = (await readdir(dir)).find(name => /^sprite-[a-f0-9]+\.svg$/.test(name));
  return file ? { href: "/icons/" + file, source: await readFile(path.join(dir, file), "utf8") } : undefined;
}

// The same content-addressed asset is shared by all city hubs in this build.
export async function cityEntryAsset(assets) {
  const { build } = await import("esbuild");
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL("./city-entry.ts", import.meta.url))],
    bundle: true, minify: true, write: false, format: "iife", target: "es2020",
  });
  const code = outputFiles[0].contents;
  const hash = createHash("sha256").update(code).digest("hex").slice(0, 32);
  const src = `/_next/static/chunks/city-entry-${hash}.js`;
  await mkdir(path.dirname(path.join(assets, src)), { recursive: true });
  await writeFile(path.join(assets, src), code);
  return src;
}

export async function packageStaticPublicHtml(root = process.cwd()) {
  const app = path.join(root, ".next", "server", "app");
  const assets = path.join(root, ".open-next", "assets");
  const manifest = JSON.parse(await readFile(path.join(root, ".next", "prerender-manifest.json"), "utf8"));
  const copied = [];
  for (const [route, file] of Object.entries(STATIC_PUBLIC_PAGES)) {
    const source = path.join(app, file);
    assertStaticPrerender(route, manifest, await readFile(source, "utf8"));
    await mkdir(path.dirname(path.join(assets, file)), { recursive: true });
    if (CRITICAL_CSS_PAGES.has(route)) {
      const styled = await inlineCriticalCss(await readFile(source, "utf8"), assets);
      const entry = await entryDocument(styled, route, assets);
      await writeFile(path.join(assets, file), entry === styled ? deferChunkScripts(styled) : entry);
      copied.push(`${route} -> ${file} (critical CSS${entry !== styled ? ", on-demand JS" : ""})`);
    } else {
      await copyFile(source, path.join(assets, file));
      copied.push(`${route} -> ${file}`);
    }
  }
  const home = await readFile(path.join(app, STATIC_PUBLIC_PAGES["/"]), "utf8");
  const critical = (home.match(STYLESHEET_LINK) ?? []).length
    ? await templateCriticalCss(home, await spotTemplate(root), assets)
    : null;
  if (critical) {
    await mkdir(path.dirname(path.join(assets, SPOT_CRITICAL_CSS_ASSET)), { recursive: true });
    await writeFile(path.join(assets, SPOT_CRITICAL_CSS_ASSET), JSON.stringify({ ...critical, sprite: await spotSprite(root), iconBase64: tabIcon() }));
    copied.push(`spot critical CSS -> ${SPOT_CRITICAL_CSS_ASSET} (${Object.values(critical.css).join("").length} B)`);

    const hub = await readFile(path.join(root, CITY_TEMPLATE_FIXTURE), "utf8");
    const city = await templateCriticalCss(home, hub, assets);
    await writeFile(path.join(assets, CITY_CRITICAL_CSS_ASSET), JSON.stringify({ ...city, cityEntry: await cityEntryAsset(assets) }));
    copied.push(`city critical CSS -> ${CITY_CRITICAL_CSS_ASSET}`);

    const picker = await readFile(path.join(root, PLANNER_TEMPLATE_FIXTURE), "utf8");
    const planner = await templateCriticalCss(home, picker, assets);
    await writeFile(path.join(assets, PLANNER_CRITICAL_CSS_ASSET), JSON.stringify(planner));
    copied.push(`planner critical CSS -> ${PLANNER_CRITICAL_CSS_ASSET}`);
  }
  return copied;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const line of await packageStaticPublicHtml()) console.log(`static public HTML: ${line}`);
}
