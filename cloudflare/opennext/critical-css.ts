/**
 * Critical CSS for city, planner and spot detail HTML (Push AL2, spot hero LCP).
 *
 * Spot pages render per request and are edge-cached for an hour (edge-html-cache.ts). Their three stylesheets
 * blocked the first paint: the hero photo arrived in 180 ms, LCP still waited on the 25 KB gzip global sheet.
 * The build writes the critical rules of the page template per stylesheet (scripts/cf-static-public-html.mjs,
 * SPOT_CRITICAL_CSS_ASSET); on an edge-cache miss the Worker inlines them and loads the full sheets async, the same
 * shape as the static home page. The cached copy carries the result, so a HIT costs nothing extra.
 *
 * Safe by default: any mismatch (other sheets, already async links, no </head>) leaves the HTML unchanged.
 */
import { deferCityChunks, deferChunkScripts, prioritizePosterOverIcons, SPOT_HERO, SPOT_TEXT } from "../../scripts/cf-defer-scripts.mjs";

export const CITY_CRITICAL_CSS_PATH = "/_localley/critical-city.json";
export const PLANNER_CRITICAL_CSS_PATH = "/_localley/critical-planner.json";
export const SPOT_CRITICAL_CSS_PATH = "/_localley/critical-spot.json";

export interface CriticalCss {
  /** stylesheet href -> critical rules of the page template from that sheet */
  css: Record<string, string>;
  iconBase64?: string;
  cityEntry?: string;
  sprite?: { href: string; source: string };
}

const STYLESHEET_LINK = /<link\b[^>]*\brel="stylesheet"[^>]*>/g;
const hrefOf = (tag: string) => /\bhref="([^"]+)"/.exec(tag)?.[1] ?? null;

export function isCriticalCss(value: unknown): value is CriticalCss {
  if (!value || typeof value !== "object") return false;
  const { css, sprite, iconBase64, cityEntry } = value as Partial<CriticalCss>;
  if (cityEntry !== undefined && (typeof cityEntry !== "string"
    || !/^\/_next\/static\/chunks\/city-entry-[a-f0-9]{32}\.js$/.test(cityEntry))) return false;
  if (iconBase64 !== undefined && (typeof iconBase64 !== "string" || !/^[a-zA-Z0-9+/]+=*$/.test(iconBase64))) return false;
  if (sprite !== undefined && (!sprite || typeof sprite.href !== "string"
    || typeof sprite.source !== "string" || !sprite.source.startsWith('<svg xmlns="http://www.w3.org/2000/svg">')
    || !sprite.source.trimEnd().endsWith("</svg>") || /<(?!\/?(?:svg|symbol|path)\b|!--)|\son\w+\s*=/i.test(sprite.source))) return false;
  return !!css && typeof css === "object"
    && Object.values(css).every((rules) => typeof rules === "string" && !/<\/style/i.test(rules));
}

/** The HTML with critical CSS inlined and async full sheets, or null when the page does not match the build's sheets. */
export function applyCriticalCss(html: string, critical: CriticalCss): string | null {
  const headEnd = html.indexOf("</head>");
  if (headEnd < 0) return null;
  const head = html.slice(0, headEnd);
  if (head.includes("<noscript>")) return null;
  const links = head.match(STYLESHEET_LINK) ?? [];
  const hrefs = links.map(hrefOf);
  const known = Object.keys(critical.css);
  if (!links.length || links.some((tag) => /\bmedia=/.test(tag))) return null;
  if (hrefs.length !== known.length || hrefs.some((href) => !href || !Object.hasOwn(critical.css, href))) return null;
  if (new Set(hrefs).size !== hrefs.length) return null;
  // Same href, so React finds the resource on hydration and does not insert a blocking copy (as on "/").
  const rewritten = head.replace(STYLESHEET_LINK, (tag) => {
    const rules = critical.css[hrefOf(tag)!];
    const asyncTag = tag.replace(/\s*\/?>$/, ` media="print" onload="this.media='all'">`);
    return `${rules ? `<style>${rules}</style>` : ""}${asyncTag}`;
  });
  return `${rewritten}<noscript>${links.join("")}</noscript>${html.slice(headEnd)}`;
}

/**
 * Push AM2: after critical CSS, the spot page's client chunks (~190 KB gzip) and full sheets start after the hero photo
 * has painted (scripts/cf-defer-scripts.mjs, the same loader as "/"). Only when critical CSS applied (the sheets are
 * then async); any failure keeps the critical-CSS HTML.
 */
export function deferSpotChunks(html: string | null, assets?: CriticalCss): string | null {
  if (html === null) return null;
  try {
    // A photo spot waits for its hero; a spot without a photo waits for its intro text (Push CI2).
    const hero = deferChunkScripts(html, SPOT_HERO);
    if (hero === html) return deferChunkScripts(html, SPOT_TEXT);
    const inline = inlineSpotIcons(hero, assets?.sprite);
    return assets?.iconBase64 ? prioritizePosterOverIcons(inline, assets.iconBase64) : inline;
  } catch {
    return html;
  }
}

// Only the photo loader restores these references before hydration. Never
// substitute unknown symbols or a sprite from a different build.
function inlineSpotIcons(html: string, sprite: CriticalCss["sprite"]): string {
  const loader = "<script>(function(){var S=";
  if (!sprite || !/^\/icons\/sprite-[a-f0-9]+\.svg$/.test(sprite.href) || !html.includes(loader)) return html;
  const prefix = `<use href="${sprite.href}#`;
  if (!html.includes(prefix)) return html;
  const ids = new Set(html.split(prefix).slice(1).map(part => part.split('"', 1)[0]));
  const symbols = sprite.source.replace(/<symbol id="([^"]+)"[\s\S]*?<\/symbol>/g,
    (symbol, id) => ids.delete(id) ? symbol : "");
  if (ids.size) return html;
  const inline = symbols.replace("<svg ", `<svg data-spot-icons="${sprite.href}" aria-hidden="true" style="display:none" `);
  return html.replaceAll(prefix, '<use data-spot-icon="" href="#')
    .replace(loader, () => inline + loader);
}

interface AssetFetcher {
  fetch(request: Request): Promise<Response>;
}

// The finished value only, never the promise: a promise belongs to the request that started it, and when that visitor
// leaves early every other request that waits on it answers 500.
const loaded = new Map<string, CriticalCss>();

/** Reads the build's critical CSS from the static assets once per isolate (a failed read retries on the next miss). */
export async function loadCriticalCss(
  assets: AssetFetcher | undefined,
  path: typeof SPOT_CRITICAL_CSS_PATH | typeof PLANNER_CRITICAL_CSS_PATH | typeof CITY_CRITICAL_CSS_PATH = SPOT_CRITICAL_CSS_PATH,
): Promise<CriticalCss | null> {
  if (!assets) return null;
  const cached = loaded.get(path);
  if (cached) return cached;
  try {
    const response = await assets.fetch(new Request(`https://assets.local${path}`));
    const body: unknown = response.ok ? await response.json() : null;
    if (!isCriticalCss(body)) return null;
    loaded.set(path, body);
    return body;
  } catch {
    return null;
  }
}

/**
 * Push CI2: Next.js also sends `Link: <sheet>; rel=preload; as="style"` for every stylesheet of a dynamic page. The
 * browser fetched those 29 KB at VeryHigh priority before the hero photo (PSI mobile: sheets at +7 ms after the
 * document, hero at +12 ms; image LCP 1.2 s on every photo spot page while text spots were 0.93 s), which undid the
 * async sheets above. When the sheets are made async, their preload entries leave the header; other entries stay.
 */
export function withoutSheetPreloads(link: string, critical: CriticalCss): string {
  return link.split(/,\s*(?=<)/)
    .filter((entry) => {
      const href = /^<([^>]*)>/.exec(entry.trim())?.[1];
      return !(href && Object.hasOwn(critical.css, href) && /;\s*rel="?preload"?/i.test(entry) && /;\s*as="?style"?/i.test(entry));
    })
    .join(", ");
}

/** Response with critical CSS applied; the original bytes when the build has none or the page does not match. */
export async function withCriticalCss(response: Response, critical: CriticalCss | null, page: "spot" | "city" | "planner" = "spot"): Promise<Response> {
  if (!critical) return response;
  const html = await response.text();
  const headers = new Headers(response.headers);
  headers.delete("content-length");
  // A city listing can contain a high-priority photo below the fold. It is not a spot hero.
  const styled = applyCriticalCss(html, critical);
  const rewritten = page === "spot" ? deferSpotChunks(styled, critical)
    : page === "city" && styled && critical.cityEntry ? deferCityChunks(styled, critical.cityEntry) : styled;
  const link = headers.get("link");
  if (rewritten !== null && link) {
    const kept = withoutSheetPreloads(link, critical);
    if (kept) headers.set("link", kept);
    else headers.delete("link");
  }
  return new Response(rewritten ?? html, { status: response.status, statusText: response.statusText, headers });
}
