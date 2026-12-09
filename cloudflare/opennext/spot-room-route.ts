/**
 * WebSocket entry for spot rooms (item 4): GET /ws/spot-room/<spot uuid> with Upgrade: websocket goes straight to
 * that spot's SpotRoom Durable Object (Worker localley-spot-room), before Next. Sockets are read-only; posting is
 * POST /api/spots/<id>/room. Guards: same-site Origin only, a per-IP limit on new connections, and a 503 when the
 * binding is absent (preview), so the page falls back to its one GET.
 */
export interface DurableObjectStubLike { fetch(input: string, init?: RequestInit): Promise<Response> }
export interface SpotRoomNamespace {
  idFromName(name: string): unknown;
  get(id: unknown): DurableObjectStubLike;
}
interface RateLimitBinding { limit(options: { key: string }): Promise<{ success: boolean }> }
export interface SpotRoomEnv {
  SPOT_ROOM?: SpotRoomNamespace;
  RATE_LIMIT_20?: RateLimitBinding;
  AUTH_ALLOWED_HOSTS?: string;
}

const PATH = /^\/ws\/spot-room\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i;

function allowedOrigin(request: Request, env: SpotRoomEnv): boolean {
  const origin = request.headers.get("Origin");
  if (!origin) return false;
  let host: string;
  try { host = new URL(origin).host; } catch { return false; }
  const allowed = new Set([new URL(request.url).host, ...(env.AUTH_ALLOWED_HOSTS ?? "").split(",").map((h) => h.trim()).filter(Boolean)]);
  return allowed.has(host);
}

export async function spotRoomSocket(request: Request, env: SpotRoomEnv): Promise<Response | null> {
  const match = PATH.exec(new URL(request.url).pathname);
  if (!match) return null;
  if (request.method !== "GET" || request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
    return new Response("Expected WebSocket", { status: 426 });
  }
  if (!allowedOrigin(request, env)) return new Response("Forbidden", { status: 403 });
  if (!env.SPOT_ROOM) return new Response("Live room unavailable", { status: 503 });
  if (env.RATE_LIMIT_20) {
    const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
    try {
      if (!(await env.RATE_LIMIT_20.limit({ key: `spot-room-ws:${ip}` })).success) return new Response("Too many", { status: 429 });
    } catch { /* limiter outage: the room cap still applies */ }
  }
  const spotId = match[1].toLowerCase();
  const stub = env.SPOT_ROOM.get(env.SPOT_ROOM.idFromName(spotId));
  return stub.fetch("https://spot-room/connect", { headers: { Upgrade: "websocket" } });
}
