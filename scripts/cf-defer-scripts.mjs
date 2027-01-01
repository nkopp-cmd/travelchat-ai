import assert from "node:assert/strict";

/**
 * Start the Next.js client chunks after the hero image has painted (Push AL3 attempt 5, home LCP).
 *
 * After critical CSS (attempt 4) nothing blocks the first paint, but ~190 KB gzip of async framework JS still
 * downloads in parallel with the 29 KB hero. Lighthouse's lantern LCP counts every request that starts before the
 * observed LCP, so those bytes pushed mobile LCP to 1.5-2.0 s. Here the chunk <script async> tags and script
 * preloads leave the HTML; a tiny inline loader adds them (same order, still async) once the hero has loaded and one
 * frame has painted, or at the first input, or after 3 s, whichever comes first. The page is plain links and text
 * until then; hydration starts a few hundred ms later on a fast phone.
 *
 * The loader only adds nodes to <head>; React 19 skips unknown <head> nodes during hydration.
 *
 * Attempt 6: the full stylesheets (async media=print links after critical CSS, ~28 KB gzip in 3 requests) also
 * started before the first paint and shared the throttled link with the hero. The loader now adds them too, first,
 * with data-precedence kept so React 19 finds them as its own stylesheet resources at hydration. The critical
 * <style> covers the first screen; the <noscript> copies stay for visitors without JS.
 *
 * Push AT1 attempt 3: the loader fired ~40 ms before the hero actually painted (load + one frame = 166 ms, observed LCP
 * 208 ms), so lantern still counted 28 KB of VeryHigh CSS and the High-priority scripts as LCP blockers (simulated LCP
 * 1.2-1.6 s while the observed LCP was ~207 ms). The loader now also waits for the hero's own largest-contentful-paint
 * entry. When another element is larger than the hero's visible area (the hero can never be the LCP), the hero load
 * alone is enough. Without LCP support, on hero error, in background tabs (no LCP entry), at the first input or after
 * 3 s it behaves as before.
 */
export const HERO_SELECTOR = "img.ll-hero-poster";
/** The page's LCP image: a marker that must be in the HTML and the selector the loader waits for. */
export const HOME_HERO = { marker: /class="ll-hero-poster"/, selector: HERO_SELECTOR };
// Push AM2: spot detail pages (Worker edge-cache miss rewrite, cloudflare/opennext/critical-css.ts). Their hero is the
// next/image photo with fetchPriority="high"; a spot without a photo has no such image and stays unchanged.
export const SPOT_HERO = { marker: /<img\b[^>]*\bfetchPriority="high"/, selector: 'img[fetchpriority="high"]' };
// Push CI2: a spot without a photo paints its intro paragraph as the LCP (4 of 5 PSI samples, simulated LCP
// 1.35-1.65 s while the chunks and full sheets started right after the document). The loader waits for that text's
// LCP entry the same way; a text element has no load event, so it counts as loaded at once.
export const SPOT_TEXT = { marker: /<p\b[^>]*\bdata-testid="spot-intro"/, selector: 'p[data-testid="spot-intro"]' };
export const DEFER_FALLBACK_MS = 3000;
// Push NX3: a spot page whose RSC flight data moved to /_localley/flight/<hash>.js (cloudflare/opennext/flight-split.ts)
// sets self.__llF to that URL. The loader then runs the flight script before the chunks (Next reads self.__next_f at
// start-up) and preloads the chunks meanwhile. If the flight file is gone (edge cache evicted, other colo), the page
// reloads once with this cookie; the Worker then skips the shared entry and sends the plain page with inline flight.
export const FLIGHT_INLINE_COOKIE = "lly_nf";

const CHUNK_SCRIPT = /<script\b(?=[^>]*\bsrc="(\/_next\/static\/[^"]+\.js)")(?=[^>]*\basync\b)(?![^>]*\bnomodule\b)[^>]*><\/script>/gi;
const ASYNC_SHEET = /<link\b(?=[^>]*\brel="stylesheet")(?=[^>]*\bmedia="print")(?=[^>]*\bhref="(\/_next\/static\/[^"]+\.css)")[^>]*\/?>/gi;
const SCRIPT_PRELOAD = /<link\b(?=[^>]*\brel="preload")(?=[^>]*\bas="script")(?=[^>]*\bhref="(\/_next\/static\/[^"]+\.js)")[^>]*\/?>/gi;

// The manifest starts an icon fetch, and Chrome also requests the tab icon
// at high priority while the poster is painting. Keep the exact ICO (all
// sizes) in the entry document and let the existing paint/input gate restore
// the manifest. Only rewrite the known local Next metadata in the head.
export function prioritizePosterOverIcons(html, iconBase64) {
  const end = html.indexOf("</head>");
  if (end < 0) return html;
  const head = html.slice(0, end)
    .replace(/<link rel="manifest" href="\/manifest\.json"\/?>/, tag =>
      '<link data-entry-manifest href="/manifest.json"><noscript>' + tag + '</noscript>')
    .replace(/<link rel="icon" href="(\/favicon\.ico(?:\?[^"]*)?)"[^>]*>/, (tag, href) => {
      return tag.replace(`href="${href}"`, () =>
        `data-entry-icon="${href}" href="data:image/x-icon;base64,${iconBase64}"`);
    });
  return head + html.slice(end);
}

export function loaderScript(scripts, preloads, sheets = [], selector = HERO_SELECTOR) {
  const json = (list) => JSON.stringify(list).replace(/</g, "\\u003c");
  return `<script>(function(){var S=${json(scripts)},P=${json(preloads)},C=${json(sheets)},d=0,h=document.head;`
    + `function go(){if(d)return;d=1;C.forEach(function(u){var l=document.createElement("link");l.rel="stylesheet";l.href=u;l.setAttribute("data-precedence","next");h.appendChild(l)});P.forEach(function(u){var l=document.createElement("link");l.rel="preload";l.as="script";l.href=u;h.appendChild(l)});`
    + (scripts.length ? `var F=self.__llF;if(!F)run();else{S.forEach(function(u){var l=document.createElement("link");l.rel="preload";l.as="script";l.href=u;h.appendChild(l)});`
    + `var e=document.createElement("script");e.src=F;e.onload=run;e.onerror=function(){try{if(!sessionStorage.getItem("llnf")){sessionStorage.setItem("llnf","1");`
    + `document.cookie="${FLIGHT_INLINE_COOKIE}=1; path=/; max-age=120; samesite=lax";location.reload()}}catch(x){}};h.appendChild(e)}}`
    + `function run(){`
    + (selector === SPOT_HERO.selector
      ? `var m=h.querySelector("link[data-entry-manifest]");if(m){m.rel="manifest";m.removeAttribute("data-entry-manifest")}`
        + `var t=h.querySelector("link[data-entry-icon]");if(t){t.href=t.dataset.entryIcon;t.removeAttribute("data-entry-icon")}`
        + `var a=document.querySelector("svg[data-spot-icons]");if(a){document.querySelectorAll("use[data-spot-icon]").forEach(function(u){u.setAttribute("href",a.dataset.spotIcons+u.getAttribute("href"));u.removeAttribute("data-spot-icon")});a.remove()}`
      : "")
    + `S.forEach(function(u){var e=document.createElement("script");e.src=u;e.async=true;h.appendChild(e)})}`
      : `dispatchEvent(new Event("localley:entry-painted"))}`)
    + `function later(){requestAnimationFrame(function(){setTimeout(go,0)})}`
    + `var i=document.querySelector(${JSON.stringify(selector).replace(/</g, "\\u003c")});`
    + `var L=0,H=0,M=0,t=self.PerformanceObserver,y=t&&t.supportedEntryTypes;`
    + `if(!i||!y||y.indexOf("largest-contentful-paint")<0)H=1;`
    + `function A(){var r=i.getBoundingClientRect(),w=Math.min(r.right,innerWidth)-Math.max(r.left,0),v=Math.min(r.bottom,innerHeight)-Math.max(r.top,0);return w>0&&v>0?w*v:0}`
    + `function k(){if(L&&(H||M>A()))later()}`
    + `if(!H)try{new t(function(l){l.getEntries().forEach(function(e){if(e.element===i)H=1;else if(e.size>M)M=e.size});k()}).observe({type:"largest-contentful-paint",buffered:true})}catch(x){H=1}`
    + `function f(){L=1;k()}function g(){L=H=1;k()}`
    + `if(!i||i.complete||i.tagName!=="IMG")f();else{i.addEventListener("load",f);i.addEventListener("error",g)}`
    + `["pointerdown","keydown","touchstart"].forEach(function(t){addEventListener(t,go,{once:true,passive:true})});`
    + `setTimeout(go,${DEFER_FALLBACK_MS})})()</script>`;
}

/** The HTML with chunk scripts started by the loader; the same bytes when the page has no hero or no chunks. */
export function deferChunkScripts(html, hero = HOME_HERO, renderLoader = loaderScript) {
  if (!hero.marker.test(html)) return html;
  const scripts = [...html.matchAll(CHUNK_SCRIPT)].map((m) => m[1]);
  if (!scripts.length) return html;
  const preloads = [...html.matchAll(SCRIPT_PRELOAD)].map((m) => m[1]).filter((u) => !scripts.includes(u));
  const headEnd = html.indexOf("</head>");
  const head = headEnd < 0 ? "" : html.slice(0, headEnd).replace(/<noscript>[\s\S]*?<\/noscript>/g, "");
  const sheets = [...new Set([...head.matchAll(ASYNC_SHEET)].map((m) => m[1]))];
  const withoutSheets = headEnd < 0 ? html : html.slice(0, headEnd).replace(/(<noscript>[\s\S]*?<\/noscript>)|<link\b[^>]*>/gi,
    (tag, noscript) => (noscript || !new RegExp(ASYNC_SHEET.source, "i").test(tag) ? tag : "")) + html.slice(headEnd);
  const loader = renderLoader(scripts, [...new Set(preloads)], sheets, hero.selector);
  const out = withoutSheets.replace(CHUNK_SCRIPT, "").replace(SCRIPT_PRELOAD, "")
    .replace("</body>", () => `${loader}</body>`);
  assert.equal([...out.matchAll(CHUNK_SCRIPT)].length, 0, "a chunk script still starts before the hero");
  assert.ok(out.includes(`${loader}</body>`) && out.length <= html.length + loader.length, "loader not inserted");
  return out;
}

/** City filters and cards are already HTML. Keep the streamed content, Flight and all styles in place. */
export function deferCityChunks(html, entry) {
  if (!html.includes('aria-label="Spot filters"') || !html.includes("</head>") || !html.includes("self.__next_f")) return html;
  const scripts = [...html.matchAll(CHUNK_SCRIPT)].map(match => match[1]);
  if (!scripts.length || scripts.some(src => !/^\/_next\/static\/chunks\/[\w.~-]+\.js$/.test(src))) return html;
  // The streamed SpotsLoading placeholder animates 49 shapes even below the fold.
  // Let the browser skip that subtree and the offscreen grid until needed.
  // Keep the offscreen rows skipped during filter transitions too. The
  // grid changes opacity while the router fetches the next set of results.
  const cards = '<style>@media(scripting:enabled){'
    + '.space-y-6:has(>div>.animate-pulse){content-visibility:auto;contain-intrinsic-block-size:auto 1500px}'
    + 'fieldset[aria-label="Spot filters"]~div [data-spot-view=grid]>.spot-card{content-visibility:auto;contain-intrinsic-block-size:auto clamp(510px,calc(325px + 54vw),590px)}'
    + '[aria-label="Quick filters"] button{touch-action:manipulation}'
    + '[aria-label="Quick filters"] button:is(:active,[aria-busy=true]){box-shadow:inset 0 0 0 2px currentColor;transition:none}'
    + '}</style>';
  // Download in parallel at low priority. The browser reuses these responses
  // when the entry attaches the ordered scripts, without executing Next now.
  const preloads = [...new Set(scripts)].map(src =>
    `<link rel="preload" as="script" fetchpriority="low" href="${src}">`).join("");
  // A stale or missing entry asset must still start the original app.
  const loader = `<script defer src="${entry}" data-chunks="${scripts.join(" ")}" onerror="this.dataset.chunks.split(' ').forEach(function(u){var s=document.createElement('script');s.src=u;s.async=false;document.head.appendChild(s)})"></script>`;
  return html.replace(CHUNK_SCRIPT, "").replace(SCRIPT_PRELOAD, "").replace("</head>", () => cards + loader + preloads + "</head>");
}
