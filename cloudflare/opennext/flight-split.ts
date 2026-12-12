/**
 * Push NX3: move a spot page's inline RSC flight data out of the HTML.
 *
 * PSI mobile (2026-12-12): the spot hero request starts only after the whole HTML has downloaded (35.6 KB gzip,
 * ~10 ms per KB on slow 4G), and 13.8 KB gzip of that HTML is `self.__next_f.push(...)` flight data that nothing
 * reads until the deferred chunks start (scripts/cf-defer-scripts.mjs, after the hero paints). The flight goes to a
 * content-addressed file in the same edge cache; the loader runs it before the chunks.
 *
 * Only for HTML the deferred loader already rewrote. The file is stored before the HTML is sent and lives as long as
 * the HTML entry can (TTL + stale window + margin). If it is missing anyway, the loader reloads the page once with
 * FLIGHT_INLINE_COOKIE and the Worker sends the plain page (edge-html-cache.ts isEdgeCacheable).
 */
export const FLIGHT_PATH = /^\/_localley\/flight\/([0-9a-f]{32})\.js$/;
const FLIGHT_SCRIPT = /<script>((?:\(self\.__next_f=self\.__next_f\|\|\[\]\)|self\.__next_f)\.push\([\s\S]*?\))<\/script>/g;
const LOADER_MARK = "self.__llF;";

interface FlightCache {
  match(request: Request): Promise<Response | undefined>;
  put(request: Request, response: Response): Promise<void>;
}

export interface SplitFlight {
  html: string;
  path: string;
  script: string;
}

async function hashOf(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest).slice(0, 16)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** The HTML without its flight scripts plus the flight as one script; null when there is nothing safe to move. */
export async function splitFlight(html: string): Promise<SplitFlight | null> {
  if (!html.includes(LOADER_MARK)) return null;
  const bodies = [...html.matchAll(FLIGHT_SCRIPT)].map((m) => m[1]);
  if (!bodies.length || !bodies[0].startsWith("(self.__next_f=")) return null;
  const script = `${bodies.join(";\n")};\n`;
  const path = `/_localley/flight/${await hashOf(script)}.js`;
  let first = true;
  const out = html.replace(FLIGHT_SCRIPT, () => {
    if (!first) return "";
    first = false;
    return `<script>self.__llF=${JSON.stringify(path)}</script>`;
  });
  if (out.includes("<script>self.__next_f.push(") || out.includes("<script>(self.__next_f=")) return null;
  return { html: out, path, script };
}

const flightKey = (origin: string, path: string) => new Request(`${origin}${path}`);

/**
 * Spot HTML with its flight moved to the edge cache. Any failure (no loader, cache put error) returns the
 * original HTML, which still works on its own.
 */
export async function withSplitFlight(response: Response, cache: FlightCache, origin: string, lifetimeSeconds: number): Promise<Response> {
  if (!(response.headers.get("content-type") ?? "").startsWith("text/html")) return response;
  const html = await response.text();
  const headers = new Headers(response.headers);
  headers.delete("content-length");
  const plain = () => new Response(html, { status: response.status, statusText: response.statusText, headers });
  const split = await splitFlight(html).catch(() => null);
  if (!split) return plain();
  try {
    // Awaited: the browser asks for the file a few hundred ms later, often on this colo.
    await cache.put(flightKey(origin, split.path), new Response(split.script, {
      headers: { "content-type": "application/javascript; charset=utf-8", "cache-control": `public, s-maxage=${lifetimeSeconds}` },
    }));
  } catch {
    return plain();
  }
  return new Response(split.html, { status: response.status, statusText: response.statusText, headers });
}

/** GET /_localley/flight/<hash>.js from the edge cache; 404 when gone (the loader then reloads with inline flight). */
export async function serveFlight(request: Request, cache: Pick<FlightCache, "match">): Promise<Response | null> {
  const url = new URL(request.url);
  if (!FLIGHT_PATH.test(url.pathname)) return null;
  const hit = request.method === "GET" ? await cache.match(flightKey(url.origin, url.pathname)).catch(() => undefined) : undefined;
  if (!hit) return new Response("not found", { status: 404, headers: { "cache-control": "no-store", "content-type": "text/plain" } });
  return new Response(hit.body, {
    status: 200,
    // Content-addressed: the same path always holds the same bytes.
    headers: { "content-type": "application/javascript; charset=utf-8", "cache-control": "public, max-age=31536000, immutable" },
  });
}
