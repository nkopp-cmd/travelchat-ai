/**
 * Shared trip pages (/shared/<code>) from the cache front (2026-12-28).
 *
 * A friend who opens a shared trip waited for the app to start (910 ms server time in PageSpeed). The HTML is the same
 * for every visitor, but the owner can edit the trip or stop sharing it, so a time-based copy is not acceptable. The
 * front therefore reads the trip row on EVERY visit and uses a copy only when it was made from that same row:
 *   - the key holds a hash of the row, so an edit makes a new key and the next visit renders the new trip;
 *   - no row with shared = 1 means no copy: the app answers (404) at once after "stop sharing";
 *   - a slow or failed read, a signed-in visitor, any query except click tracking: the app answers, as before.
 *
 * The front stores the page, not the app, and only when the app says that it is the version the key names
 * (APP_VERSION_HEADER): during a release the front already points at the next version while the old app still answers.
 * Cost guard: one KV write per trip state and app version, only after KV had no copy; KV deletes it after a day.
 */
import { SESSION_COOKIE_NAMES } from "../../lib/auth/session-cookie";
import { hasCookie, ORIGIN_CACHE_CONTROL, withoutTracking } from "./edge-html-cache";
import { CANONICAL_HOST } from "./robots-host";
import { gunzip, gzip, isCompleteHtml, isPlainAnswer, type SharedKv } from "./shared-pages";

export const SHARED_TRIP_PATH = /^\/shared\/[a-z0-9]{8}$/;
export const APP_VERSION_HEADER = "x-localley-app-version";
export const ROW_LIMIT_MS = 800;
export const COPY_LIMIT_MS = 250;
export const COPY_SECONDS = 24 * 3600;
const MAX_BYTES = 1_000_000;

export interface TripDatabase {
  prepare(sql: string): { bind(...values: unknown[]): { first(): Promise<Record<string, unknown> | null> } };
}

export interface SharedTripEnv {
  APP_DB?: TripDatabase;
  SHARED_PAGES?: string;
  SHARED_PAGE_COPIES?: Pick<SharedKv, "put"> & { get(key: string, type: "arrayBuffer"): Promise<ArrayBuffer | null> };
}

interface TripCache {
  match(request: Request): Promise<Response | undefined>;
  put(request: Request, response: Response): Promise<void>;
}

export interface TripAnswer {
  response: Response;
  from: "HIT" | "SHARED" | "MISS";
}

// Columns that change without a change of the page. Every other column is in the hash, also a future one.
const NOT_ON_PAGE = new Set(["like_count", "view_count", "ai_backgrounds"]);

export function isSharedTripRequest(request: Request): boolean {
  const url = withoutTracking(new URL(request.url));
  if (request.method !== "GET" || url.hostname !== CANONICAL_HOST || url.search || !SHARED_TRIP_PATH.test(url.pathname)) return false;
  if (request.headers.has("authorization") || hasCookie(request, SESSION_COOKIE_NAMES)) return false;
  for (const name of request.headers.keys()) if (name === "rsc" || name.startsWith("next-router-")) return false;
  return true;
}

/** The app says which version rendered a shared trip; the front needs it before it stores the page. */
export function withAppVersion(request: Request, response: Response, version: string | undefined): Response {
  if (!version || !SHARED_TRIP_PATH.test(new URL(request.url).pathname)) return response;
  const marked = new Response(response.body, response);
  marked.headers.set(APP_VERSION_HEADER, version);
  return marked;
}

function slidesExpired(value: unknown, now: number): boolean {
  try {
    const slides = (typeof value === "string" ? JSON.parse(value) : value) as { expires_at?: string } | null;
    return !(slides?.expires_at && new Date(slides.expires_at).getTime() > now);
  } catch {
    return true;
  }
}

/** One value for everything that the page can show from this row. */
export async function tripStateHash(row: Record<string, unknown>, now: number): Promise<string> {
  const fields = Object.keys(row).filter((name) => !NOT_ON_PAGE.has(name)).sort().map((name) => [name, row[name]]);
  const text = JSON.stringify([fields, slidesExpired(row.story_slides, now)]);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** The promise's value, or null when it fails or takes longer than the limit. */
async function within<T>(promise: Promise<T>, limit: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), limit); });
  try {
    return await Promise.race([promise.catch(() => null), late]);
  } finally {
    clearTimeout(timer);
  }
}

function entryOf(html: string, headers: [string, string][]): Response {
  const entry = new Response(html, { headers });
  entry.headers.set(ORIGIN_CACHE_CONTROL, entry.headers.get("cache-control") ?? "private, no-store");
  entry.headers.set("cache-control", `public, s-maxage=${COPY_SECONDS}`);
  return entry;
}

function answerOf(entry: Response): Response {
  const response = new Response(entry.body, entry);
  // The browser gets the app's own rule (no-store), so it asks again and always sees the current trip.
  response.headers.set("cache-control", response.headers.get(ORIGIN_CACHE_CONTROL) ?? "private, no-store");
  response.headers.delete(ORIGIN_CACHE_CONTROL);
  response.headers.delete("age");
  return response;
}

async function readCopy(bytes: ArrayBuffer | null): Promise<Response | null> {
  if (!bytes) return null;
  const page = JSON.parse(await gunzip(bytes)) as { html: string; headers: [string, string][] };
  return isCompleteHtml(page.html) ? entryOf(page.html, page.headers) : null;
}

async function storeCopy(rendered: Response, key: string, cacheKey: Request, env: SharedTripEnv, cache: TripCache): Promise<void> {
  const html = await rendered.text();
  if (!isCompleteHtml(html)) return;
  const headers = [...rendered.headers].filter(([name]) => ![APP_VERSION_HEADER, "content-length", "content-encoding"].includes(name));
  await cache.put(cacheKey, entryOf(html, headers));
  const value = await gzip(JSON.stringify({ html, headers }));
  if (value.byteLength <= MAX_BYTES) await env.SHARED_PAGE_COPIES?.put(key, value, { expirationTtl: COPY_SECONDS, metadata: { at: Date.now() } });
}

/** The page for a plain visit to a shared trip, or null: the caller then sends the request to the app. Never throws before the app is asked. */
export async function serveSharedTrip(request: Request, env: SharedTripEnv, version: string | undefined, cache: TripCache,
  app: () => Promise<Response>, waitUntil: (promise: Promise<unknown>) => void, now: () => number = Date.now): Promise<TripAnswer | null> {
  const db = env.APP_DB;
  if (env.SHARED_PAGES !== "on" || !db || !version || !isSharedTripRequest(request)) return null;
  const { origin, pathname } = new URL(request.url);
  const code = pathname.slice("/shared/".length);
  const row = await within((async () => db.prepare("SELECT * FROM itineraries WHERE share_code = ? AND shared = 1").bind(code).first())(), ROW_LIMIT_MS);
  if (!row) return null;

  const key = `trip:1:${version}:${code}:${await tripStateHash(row, now())}`;
  const cacheKey = new Request(`${origin}/__shared-trip?key=${encodeURIComponent(key)}`);
  const local = await within(cache.match(cacheKey), COPY_LIMIT_MS);
  if (local) return { response: answerOf(local), from: "HIT" };

  const kv = env.SHARED_PAGE_COPIES;
  const other = kv ? await within(kv.get(key, "arrayBuffer").then(readCopy), COPY_LIMIT_MS) : null;
  if (other) {
    waitUntil(cache.put(cacheKey, other.clone()).catch(() => undefined));
    return { response: answerOf(other), from: "SHARED" };
  }

  const rendered = await app();
  const response = new Response(rendered.body, rendered);
  if (isPlainAnswer(response) && response.headers.get(APP_VERSION_HEADER) === version) {
    waitUntil(storeCopy(response.clone(), key, cacheKey, env, cache).catch((error) => {
      console.warn("[shared-trip] copy not stored:", error instanceof Error ? error.message : error);
    }));
  }
  response.headers.delete(APP_VERSION_HEADER);
  return { response, from: "MISS" };
}
