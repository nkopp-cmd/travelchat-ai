/**
 * Shared page copies in Workers KV (10WH, 2026-12-27).
 *
 * The Cache API is per Cloudflare location, so a page that one location already rendered is rendered again in the
 * next one (0.5-1.4 s of app work far from the database). The app Worker writes a finished public page to KV; the cache
 * front reads it when its own location has no copy, puts it into the local cache and answers. After that every rule of
 * edge-html-cache.ts applies as before (TTL, stale copy, refresh).
 *
 * A release does not empty the store (10WH, 2026-12-31): with a release every 1-2 hours on a busy day, 89 % of the lookups
 * found nothing. The front also takes the copy of an earlier release while that release's static files are still online
 * (PAGE_VERSIONS, written by scripts/release/production.mjs). Such a copy always counts as expired: one reader gets it,
 * and the app renders the new page at once. To refuse every older copy in one release, raise the number in KEY_PREFIX.
 *
 * Cost guards: a page is written at most once per WRITE_INTERVAL and location (a claim in the local cache, set BEFORE the
 * write, so a failed write counts too), and not at all while KV holds a copy younger than that; 60 writes a minute and
 * location (rate limit binding); KV deletes each copy after MAX_AGE. SHARED_PAGES other than "on" switches all of it off.
 * The account-wide alarm is shared/scripts/cf-usage-watchdog.py (kv_writes).
 */
import { SESSION_COOKIE_NAMES } from "../../lib/auth/session-cookie";
import { FLIGHT_PATH } from "./flight-split";
import {
  CREDITS_CITY_PATH, EDGE_STALE_SECONDS, edgeCacheKey, edgeTtlSeconds, hasCookie, isEdgeCacheable, isSpotDetailPath,
  readEdgeHtml, SPOTS_AZ_PATH, SPOTS_CITY_HUB_PATH, STORED_AT, VIRAL_EVENT_PATH,
} from "./edge-html-cache";
import { CANONICAL_HOST } from "./robots-host";

export const WRITE_INTERVAL_SECONDS = 6 * 3600;
export const MAX_AGE_SECONDS = 48 * 3600;
export const READ_LIMIT_MS = 250;
const MAX_BYTES = 1_000_000;

interface PageCache {
  match(request: Request): Promise<Response | undefined>;
  put(request: Request, response: Response): Promise<void>;
}

export interface SharedKv {
  get(key: string, type: "arrayBuffer"): Promise<ArrayBuffer | null>;
  getWithMetadata(key: string, type: "stream"): Promise<{ value: ReadableStream | null; metadata: unknown }>;
  put(key: string, value: ArrayBuffer, options: { expirationTtl: number; metadata: { at: number; version?: string } }): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface SharedPagesEnv {
  SHARED_PAGES?: string;
  /** Front only: ids of earlier app versions whose /_next/static files the live version still serves, or "none". */
  PAGE_VERSIONS?: string;
  SHARED_PAGE_COPIES?: SharedKv;
  SHARED_PAGE_WRITES?: { limit(options: { key: string }): Promise<{ success: boolean }> };
}

/** The page and its flight file in ONE value, so a reader never gets parts of two renders. */
interface SharedPage {
  version: string;
  path: string;
  storedAt: number;
  headers: [string, string][];
  html: string;
  flight: { path: string; script: string } | null;
}

// Public catalog pages with the same HTML for everybody. Sign-in pages, APIs and photos are not in it.
const SHARED_PATHS = new Set(["/spots", "/itineraries/new", "/trending", "/credits"]);
export const isSharedPagePath = (pathname: string) => SHARED_PATHS.has(pathname) || isSpotDetailPath(pathname)
  || SPOTS_CITY_HUB_PATH.test(pathname) || SPOTS_AZ_PATH.test(pathname) || VIRAL_EVENT_PATH.test(pathname) || CREDITS_CITY_PATH.test(pathname);

/** A query that the edge cache ignores (isEdgeCacheable): the page is the plain page, also in the local cache. */
const hasOwnQuery = (request: Request) => {
  const [asked, plain] = [request.url, request.url.split("?")[0]].map((url) => edgeCacheKey(new Request(url), "").url);
  return asked !== plain;
};

/** A signed-out GET of a known public page on the live host. A query that changes the page stays out. */
export function isSharedPageRequest(request: Request): boolean {
  const url = new URL(request.url);
  return url.hostname === CANONICAL_HOST && !(url.search && hasOwnQuery(request)) && isSharedPagePath(url.pathname) && isEdgeCacheable(request)
    && !request.headers.has("authorization") && !hasCookie(request, SESSION_COOKIE_NAMES);
}

// Next.js names its router headers in Vary. Any other name means that the page depends on the visitor.
const PLAIN_VARY = /^(?:rsc|next-router-[a-z-]+|next-url|accept-encoding)$/;
// A server error inside a streamed page still answers 200; Next.js marks the place. The bailout mark is a normal client part.
const ERROR_MARK = /id="__next_error__"|data-dgst="(?!BAILOUT_TO_CLIENT_SIDE_RENDERING")/;
const FLIGHT_NAME = /<script>self\.__llF="([^"]+)"<\/script>/;

export function isPlainAnswer(response: Response): boolean {
  return response.status === 200 && !response.headers.has("set-cookie")
    && (response.headers.get("content-type") ?? "").startsWith("text/html")
    && (response.headers.get("vary") ?? "").split(",").map((name) => name.trim().toLowerCase()).filter(Boolean).every((name) => PLAIN_VARY.test(name));
}
export const isCompleteHtml = (html: string) => /^\s*<!doctype html/i.test(html) && html.trimEnd().endsWith("</html>") && !ERROR_MARK.test(html);

// One value per page. It names the version that made it, and the reader takes only the versions that it knows, so after a
// rollback nobody gets a page of the version that was taken back.
const KEY_PREFIX = "page:2:";
const kvKey = (pathname: string) => `${KEY_PREFIX}${pathname}`;
const claimKey = (key: string) => new Request(`https://${CANONICAL_HOST}/__shared-claim?key=${encodeURIComponent(key)}`);

export const gzip = (text: string) => new Response(new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer();
export const gunzip = (bytes: ArrayBuffer) => new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).text();

const isOn = (env: SharedPagesEnv) => env.SHARED_PAGES === "on";

/** `stored` is the local cache entry of a fresh render (after critical CSS and the flight split). Never throws. */
export async function writeSharedPage(request: Request, stored: Response, version: string, env: SharedPagesEnv, cache: PageCache, now: () => number = Date.now): Promise<void> {
  const kv = env.SHARED_PAGE_COPIES;
  try {
    if (!isOn(env) || !kv || !env.SHARED_PAGE_WRITES || !isSharedPageRequest(request) || !isPlainAnswer(stored)) return void await stored.body?.cancel();
    const { origin, pathname } = new URL(request.url);
    const key = kvKey(pathname);
    const claimed = claimKey(`${key}:${version}`);
    const claim = await cache.match(claimed);
    if (claim && now() - Number(claim.headers.get(STORED_AT)) < WRITE_INTERVAL_SECONDS * 1000) return void await stored.body?.cancel();
    const headers = [...stored.headers].filter(([name]) => name !== "content-length" && name !== "content-encoding");
    const html = await stored.text();
    if (!isCompleteHtml(html)) return;
    const flightPath = FLIGHT_NAME.exec(html)?.[1];
    const script = flightPath ? await (await cache.match(new Request(`${origin}${flightPath}`)))?.text() : undefined;
    if (flightPath && !script) return;
    const page: SharedPage = { version, path: pathname, storedAt: Number(stored.headers.get(STORED_AT)), headers, html, flight: flightPath && script ? { path: flightPath, script } : null };
    const value = await gzip(JSON.stringify(page));
    if (value.byteLength > MAX_BYTES || !(await env.SHARED_PAGE_WRITES.limit({ key: "write" })).success) return;
    // The claim comes first: a KV read or write that fails now is not tried again here for the whole interval.
    await cache.put(claimed, new Response("claimed", { headers: { "cache-control": `public, s-maxage=${WRITE_INTERVAL_SECONDS}`, [STORED_AT]: String(now()) } }));
    const current = await kv.getWithMetadata(key, "stream");
    await current.value?.cancel();
    const known = current.metadata as { at?: number; version?: string } | null;
    if (current.value && known?.version === version && now() - Number(known.at) < WRITE_INTERVAL_SECONDS * 1000) return;
    await kv.put(key, value, { expirationTtl: MAX_AGE_SECONDS, metadata: { at: page.storedAt, version } });
  } catch (error) {
    console.warn("[shared-pages] copy not written:", error instanceof Error ? error.message : error);
  }
}

/** The page is gone (404, redirect): other locations must not get its copy any more. A server error keeps the copy. Never throws. */
export async function dropSharedPage(request: Request, status: number, env: SharedPagesEnv): Promise<void> {
  if (!isOn(env) || !env.SHARED_PAGE_COPIES || status >= 500 || !isSharedPageRequest(request)) return;
  await env.SHARED_PAGE_COPIES.delete(kvKey(new URL(request.url).pathname)).catch(() => undefined);
}

function parsePage(text: string, versions: readonly string[], path: string, now: number): SharedPage | null {
  const page = JSON.parse(text) as SharedPage;
  if (!versions.includes(page.version) || page.path !== path || !isCompleteHtml(page.html)) return null;
  if (!(page.storedAt > 0) || now - page.storedAt >= MAX_AGE_SECONDS * 1000) return null;
  if ((FLIGHT_NAME.exec(page.html)?.[1] ?? null) !== (page.flight?.path ?? null) || (page.flight && !FLIGHT_PATH.test(page.flight.path))) return null;
  return page;
}

async function load(request: Request, version: string, earlier: readonly string[], kv: SharedKv, cache: PageCache, now: () => number) {
  const url = new URL(request.url);
  const bytes = await kv.get(kvKey(url.pathname), "arrayBuffer");
  const page = bytes && parsePage(await gunzip(bytes), [version, ...earlier], url.pathname, now());
  if (!page) return null;
  const ttl = edgeTtlSeconds(url.pathname) ?? 0;
  const lifetime = ttl + EDGE_STALE_SECONDS;
  // The flight file first, and for an hour longer than the page: the browser asks for it after the HTML.
  if (page.flight) await cache.put(new Request(`${url.origin}${page.flight.path}`), new Response(page.flight.script, {
    headers: { "content-type": "application/javascript; charset=utf-8", "cache-control": `public, s-maxage=${lifetime + 3600}` },
  }));
  const headers = new Headers(page.headers);
  headers.set("cache-control", `public, s-maxage=${Math.max(60, lifetime - Math.floor((now() - page.storedAt) / 1000))}`);
  // Made by an earlier release: expired from the start, so the front and the app renew it with this very visit.
  if (page.version !== version) headers.set(STORED_AT, String(Math.min(page.storedAt, now() - ttl * 1000 - 1)));
  const entry = new Response(page.html, { headers });
  // The same reader as for a local copy: same checks, same headers, HIT or STALE by the age of the render.
  const response = await readEdgeHtml(request, version, { match: async () => entry.clone() }, now);
  return response && { response, stored: () => cache.put(edgeCacheKey(request, version), entry) };
}

export interface SharedHit {
  response: Response;
  /** Keeps the copy in this location. Missing for a late copy: the app is rendering then, and its newer page is stored. */
  store?: () => Promise<void>;
}

/** The shared copy, or null on no copy or an error. It can take long far from the store: see firstAnswer. Never throws. */
async function readSharedPage(request: Request, version: string, earlier: readonly string[], kv: SharedKv, cache: PageCache, now: () => number): Promise<SharedHit | null> {
  const started = Date.now();
  let shared = "none";
  const found = await load(request, version, earlier, kv, cache, now).catch(() => { shared = "error"; return null; });
  if (found) shared = "hit";
  console.log(JSON.stringify({ shared, ms: Date.now() - started, colo: (request as { cf?: { colo?: string } }).cf?.colo }));
  return found && { response: found.response, store: () => found.stored().catch(() => undefined) };
}

/**
 * The shared copy or the app's answer. The app starts when KV has no copy, or has not answered after READ_LIMIT_MS; then
 * the first of the two wins. So a slow KV costs at most READ_LIMIT_MS, and a copy that comes late still saves the wait.
 */
export async function firstAnswer(request: Request, version: string, env: SharedPagesEnv, cache: PageCache, app: () => Promise<Response>,
  waitUntil: (promise: Promise<unknown>) => void, now: () => number = Date.now): Promise<SharedHit | Response> {
  const kv = env.SHARED_PAGE_COPIES;
  if (!isOn(env) || !kv || !isSharedPageRequest(request)) return app();
  const copy = readSharedPage(request, version, (env.PAGE_VERSIONS ?? "").split(","), kv, cache, now);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const early = await Promise.race([copy, new Promise<"slow">((resolve) => { timer = setTimeout(() => resolve("slow"), READ_LIMIT_MS); })]);
  clearTimeout(timer);
  if (early !== "slow") return early ?? app();
  const answer = app();
  const winner = await Promise.race<SharedHit | Response>([answer, copy.then<SharedHit | Response>((hit) => hit ?? answer)]);
  // The app still finishes its render and stores it, as for an expired copy.
  if (winner instanceof Response) return winner;
  waitUntil(answer.then((response) => response.arrayBuffer()).catch(() => undefined));
  return { response: winner.response };
}
