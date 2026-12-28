import { CREDITS_CITY_PATH, EDGE_CACHE_HEADER, isSpotDetailPath, readEdgeHtml, SPOT_MEDIA_PATH, SPOTS_AZ_PATH, SPOTS_CITY_HUB_PATH, VIRAL_EVENT_PATH } from "./edge-html-cache";
import { CANONICAL_HOST } from "./robots-host";
import { firstAnswer, type SharedPagesEnv } from "./shared-pages";
import { serveSharedTrip, type TripDatabase } from "./shared-trip";

interface Env extends SharedPagesEnv {
  ORIGIN: { fetch(request: Request): Promise<Response> };
  ORIGIN_VERSION?: string;
  APP_DB?: TripDatabase;
}

// Push DT1: every public HTML page whose edge HIT still booted the main Worker on a cold isolate (0.5-2.2 s from
// ci-1 on 2026-11-28): the auth forms, the spots list, the A-Z hubs and the spot pages. Every
// rule of the main Worker's cache (session cookie, RSC, query, stale) stays in readEdgeHtml; anything else
// goes to the origin unchanged (/templates is a static asset, Push DT3). Keep the routes in cache-front.wrangler.jsonc in step.
// Push DU2: the viral event pages and the photo credits (0.6-0.85 s cold-isolate HITs from ci-1 on 2026-11-28).
const FRONT_PATHS = new Set(["/sign-up", "/sign-in", "/forgot-password", "/itineraries/new", "/spots", "/trending", "/credits"]);
// Push DT2: the stored spot photos (the spot hero is the LCP image). Their key has no Worker version, so a HIT
// here is the same immutable bytes the main Worker would send.
const isFrontPath = (pathname: string) =>
  FRONT_PATHS.has(pathname) || SPOTS_AZ_PATH.test(pathname) || SPOTS_CITY_HUB_PATH.test(pathname) || isSpotDetailPath(pathname) || SPOT_MEDIA_PATH.test(pathname) ||
  VIRAL_EVENT_PATH.test(pathname) || CREDITS_CITY_PATH.test(pathname);
const CACHE_FRONT_HEADER = "x-localley-cache-front";

interface Context {
  waitUntil(promise: Promise<unknown>): void;
}

async function serveCacheFront(request: Request, env: Env, ctx: Context, cache: Pick<Cache, "match" | "put">): Promise<Response> {
  const url = new URL(request.url);
  const trip = await serveSharedTrip(request, env, env.ORIGIN_VERSION, cache, () => env.ORIGIN.fetch(request), (promise) => ctx.waitUntil(promise));
  if (trip) {
    trip.response.headers.set(CACHE_FRONT_HEADER, trip.from);
    return trip.response;
  }
  if (url.hostname === CANONICAL_HOST && isFrontPath(url.pathname) && env.ORIGIN_VERSION && !request.headers.has("authorization")) {
    // Availability stays with the app on a miss or Cache API error.
    const local = await readEdgeHtml(request, env.ORIGIN_VERSION, cache).catch(() => null);
    // No copy in this location: another location may have shared one.
    const other = local ? null : await firstAnswer(request, env.ORIGIN_VERSION, env, cache, () => env.ORIGIN.fetch(request), (promise) => ctx.waitUntil(promise));
    if (other instanceof Response) return other;
    const hit = local ?? other?.response;
    const stored = other?.store?.();
    if (hit) {
      // Expired copy: the visitor gets it now and does not wait for the app to start (about 1 s on a cold isolate).
      // The app gets the same request, finds the same expired entry and refreshes it, exactly as before.
      if (hit.headers.get(EDGE_CACHE_HEADER) === "STALE" && (local || stored)) {
        // A shared copy must be stored here first, so that the app finds an expired entry too.
        ctx.waitUntil(Promise.resolve(stored).then(() => env.ORIGIN.fetch(request)).then((response) => response.arrayBuffer()).catch(() => undefined));
      }
      else if (stored) ctx.waitUntil(stored);
      hit.headers.set(CACHE_FRONT_HEADER, local ? "HIT" : "SHARED");
      return hit;
    }
  }
  return env.ORIGIN.fetch(request);
}

const worker = {
  fetch(request: Request, env: Env, ctx: Context): Promise<Response> {
    return serveCacheFront(request, env, ctx, (caches as unknown as { default: Cache }).default);
  },
};

export default worker;
