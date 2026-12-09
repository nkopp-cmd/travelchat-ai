// @vitest-environment node
// SpotRoom Durable Object contract (Cloudflare cost rules): no alarm, no storage, read-only sockets, a socket cap.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(path.resolve(__dirname, "../cloudflare/spot-room/worker.ts"), "utf8");
const config = readFileSync(path.resolve(__dirname, "../cloudflare/spot-room/wrangler.jsonc"), "utf8");

class FakeSocket {
    sent: string[] = [];
    closed: [number, string] | null = null;
    send(text: string) { if (this.closed) throw new Error("closed"); this.sent.push(text); }
    close(code: number, reason: string) { this.closed = [code, reason]; }
}

function makeRoom(SpotRoom: new (ctx: unknown, env: unknown) => { fetch(r: Request): Promise<Response>; webSocketMessage(s: unknown): Promise<void> }, sockets: FakeSocket[]) {
    const ctx = { getWebSockets: () => sockets, acceptWebSocket: (s: FakeSocket) => sockets.push(s) };
    return new SpotRoom(ctx, {});
}

describe("SpotRoom durable object", () => {
    it("never schedules alarms or touches storage", () => {
        expect(source).not.toMatch(/setAlarm|alarm\s*\(|\.storage\b|setTimeout|setInterval/);
        expect(config).not.toMatch(/"triggers"|"routes"/);
        expect(config).toMatch(/"workers_dev": false/);
    });

    it("broadcasts to every open socket and skips dead ones", async () => {
        const { SpotRoom } = await import("@/cloudflare/spot-room/worker");
        const live = new FakeSocket();
        const dead = new FakeSocket();
        dead.closed = [1000, "x"];
        const room = makeRoom(SpotRoom as never, [live, dead]);
        const response = await room.fetch(new Request("https://spot-room/broadcast", { method: "POST", body: "{\"type\":\"message\"}" }));
        expect(await response.json()).toEqual({ sent: 1 });
        expect(live.sent).toEqual(["{\"type\":\"message\"}"]);
        const big = await room.fetch(new Request("https://spot-room/broadcast", { method: "POST", body: "x".repeat(9000) }));
        expect(big.status).toBe(400);
    });

    it("closes a socket that sends anything and refuses a full room", async () => {
        const { SpotRoom, MAX_SOCKETS } = await import("@/cloudflare/spot-room/worker");
        const socket = new FakeSocket();
        const room = makeRoom(SpotRoom as never, Array.from({ length: MAX_SOCKETS }, () => new FakeSocket()));
        await room.webSocketMessage(socket);
        expect(socket.closed?.[0]).toBe(1008);
        const full = await room.fetch(new Request("https://spot-room/connect", { headers: { Upgrade: "websocket" } }));
        expect(full.status).toBe(503);
        expect((await room.fetch(new Request("https://spot-room/other"))).status).toBe(404);
    });
});
