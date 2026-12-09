/**
 * localley-spot-room: one Durable Object per spot room (shared/plans/localley-spot-live-community.md item 4).
 *
 * The object is a broadcast hub only. Messages live in D1 (spot_messages); the app Worker writes them and then
 * calls POST /broadcast here. Browsers connect read-only through the app Worker (/ws/spot-room/<spot uuid>).
 *
 * Cost rules (CyberLink "Cloudflare cost safety"):
 * - WebSocket Hibernation (ctx.acceptWebSocket): an idle room costs no duration.
 * - NO alarms, NO storage, NO self-scheduling, NO retries. Every invocation is caused by one outside request.
 * - A client message closes that socket (clients never send), so a client cannot make the object loop or bill.
 * - At most MAX_SOCKETS sockets per room; more upgrades get 503.
 * This Worker has no route and no workers.dev URL: only the app Worker reaches it, through its binding.
 */
// Minimal workerd types: the app tsconfig has no workers-types, and this file must type-check there.
interface HibernationState {
  getWebSockets(): WebSocket[];
  acceptWebSocket(socket: WebSocket): void;
}
declare const WebSocketPair: { new (): { 0: WebSocket; 1: WebSocket } };

export const MAX_SOCKETS = 200;
const MAX_BROADCAST_BYTES = 8_192;

export class SpotRoom {
  constructor(private readonly ctx: HibernationState) {}

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/connect") {
      if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return new Response("Expected WebSocket", { status: 426 });
      if (this.ctx.getWebSockets().length >= MAX_SOCKETS) return new Response("Room full", { status: 503 });
      const pair = new WebSocketPair();
      this.ctx.acceptWebSocket(pair[1]);
      return new Response(null, { status: 101, webSocket: pair[0] } as ResponseInit);
    }
    if (url.pathname === "/broadcast" && request.method === "POST") {
      const text = await request.text();
      if (!text || text.length > MAX_BROADCAST_BYTES) return new Response("Bad message", { status: 400 });
      let sent = 0;
      for (const socket of this.ctx.getWebSockets()) {
        try { socket.send(text); sent += 1; } catch { /* closed socket: the runtime removes it */ }
      }
      return Response.json({ sent });
    }
    return new Response("Not found", { status: 404 });
  }

  async webSocketMessage(socket: WebSocket): Promise<void> {
    // Read-only room: posting goes through POST /api/spots/<id>/room (session, limit, D1).
    try { socket.close(1008, "read only"); } catch { /* already closed */ }
  }

  async webSocketClose(socket: WebSocket, code: number): Promise<void> {
    try { socket.close(code === 1005 || code === 1006 ? 1000 : code, "bye"); } catch { /* already closed */ }
  }

  async webSocketError(socket: WebSocket): Promise<void> {
    try { socket.close(1011, "error"); } catch { /* already closed */ }
  }
}

const entry = {
  async fetch(): Promise<Response> {
    return new Response("Not found", { status: 404 });
  },
};

export default entry;
