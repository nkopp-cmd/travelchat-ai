// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { D1Sqlite } from "@/__tests__/helpers/d1-sqlite";

type User = { id: string; firstName: string | null; lastName: string | null };
const mocks = vi.hoisted(() => ({ db: null as unknown, user: null as User | null }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/app-data/backend", () => ({ appDataDb: () => mocks.db }));
vi.mock("@/lib/auth/server", () => ({ currentUser: async () => mocks.user }));

import { GET, POST } from "@/app/api/spots/[id]/room/route";
import { ROOM_LIMIT, ROOM_PAGE, authorName, cleanBody, listRoom, postRoomMessage, type RoomDb } from "@/lib/spots/room";
import { spotRoomSocket } from "@/cloudflare/opennext/spot-room-route";

const dir = path.resolve(__dirname, "../../migrations/app-preview");
const M0038 = readFileSync(path.join(dir, "0038_supabase_exit_more_tables.sql"), "utf8");
const SPOT_REVIEWS = M0038.slice(M0038.indexOf("CREATE TABLE spot_reviews ("), M0038.indexOf("CREATE INDEX idx_spot_reviews_user"));
const M0052 = readFileSync(path.join(dir, "0052_spot_live_community.sql"), "utf8");
const A = "11111111-1111-4111-8111-111111111111";
const NOW = new Date("2026-12-09T10:00:00.000Z");
const CONTEXT = Symbol.for("__cloudflare-context__");

let d1: D1Sqlite;
const db = () => d1 as unknown as RoomDb;
let seq = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`;

function fresh(withSchema = true) {
    d1 = new D1Sqlite();
    if (withSchema) {
        d1.sqlite.exec("CREATE TABLE spots (id TEXT PRIMARY KEY);");
        d1.sqlite.exec(SPOT_REVIEWS);
        d1.sqlite.exec(M0052);
    }
    mocks.db = d1;
}

const params = (id: string) => ({ params: Promise.resolve({ id }) });
const url = (id: string) => `https://www.localley.io/api/spots/${id}/room`;
const post = (id: string, body: unknown, origin: string | null = "https://www.localley.io") => new NextRequest(url(id), {
    method: "POST", body: JSON.stringify(body),
    headers: { "content-type": "application/json", ...(origin ? { origin } : {}) },
});

beforeEach(() => { fresh(); mocks.user = null; });
afterEach(() => { delete (globalThis as Record<symbol, unknown>)[CONTEXT]; });

describe("room store", () => {
    it("cleans bodies and names", () => {
        expect(cleanBody("  hi‮ there \u0007 ")).toBe("hi there");
        expect(cleanBody("a\n\n\n\nb")).toBe("a\n\nb");
        expect(cleanBody("   ")).toBeNull();
        expect(cleanBody("x".repeat(1001))).toBeNull();
        expect(cleanBody(5)).toBeNull();
        expect(authorName("Mina", "kim")).toBe("Mina K.");
        expect(authorName(null, "Kim")).toBe("Traveller");
    });

    it("lists the newest page oldest-first and hides hidden rows", async () => {
        for (let i = 0; i < ROOM_PAGE + 3; i++) {
            await postRoomMessage(db(), { spotId: A, userId: `u${i}`, author: "Ann", body: `m${i}`, now: new Date(NOW.getTime() + i * 1000), id: uuid() });
        }
        d1.sqlite.exec(`UPDATE spot_messages SET hidden = 1 WHERE body = 'm${ROOM_PAGE + 2}'`);
        const list = await listRoom(db(), A);
        if (list.status !== "ok") throw new Error("unavailable");
        expect(list.messages).toHaveLength(ROOM_PAGE);
        expect(list.messages[0].body).toBe("m2");
        expect(list.messages.at(-1)?.body).toBe(`m${ROOM_PAGE + 1}`);
        expect(JSON.stringify(list)).not.toMatch(/user_id|u12/);
    });

    it("allows ROOM_LIMIT posts per 10 minutes per account", async () => {
        for (let i = 0; i < ROOM_LIMIT; i++) {
            expect((await postRoomMessage(db(), { spotId: A, userId: "u1", author: "Ann", body: "hi", now: new Date(NOW.getTime() + i), id: uuid() })).status).toBe("ok");
        }
        expect((await postRoomMessage(db(), { spotId: A, userId: "u1", author: "Ann", body: "hi", now: new Date(NOW.getTime() + 60_000), id: uuid() })).status).toBe("limited");
        expect((await postRoomMessage(db(), { spotId: A, userId: "u2", author: "Bo", body: "hi", now: new Date(NOW.getTime() + 60_000), id: uuid() })).status).toBe("ok");
        expect((await postRoomMessage(db(), { spotId: A, userId: "u1", author: "Ann", body: "hi", now: new Date(NOW.getTime() + 11 * 60_000), id: uuid() })).status).toBe("ok");
    });
});

describe("room route", () => {
    it("rejects bad ids, cross-site posts and anonymous posts", async () => {
        expect((await GET(new NextRequest(url("nope")), params("nope"))).status).toBe(400);
        mocks.user = { id: "u1", firstName: "Ann", lastName: null };
        expect((await POST(post(A, { body: "hi" }, "https://evil.example"), params(A))).status).toBe(403);
        expect((await POST(post(A, { body: "hi" }, null), params(A))).status).toBe(403);
        mocks.user = null;
        expect((await POST(post(A, { body: "hi" }), params(A))).status).toBe(401);
    });

    it("posts, broadcasts once and lists anonymously with no-store", async () => {
        const sent: { url: string; body: string }[] = [];
        (globalThis as Record<symbol, unknown>)[CONTEXT] = { env: { SPOT_ROOM: {
            idFromName: (name: string) => name,
            get: () => ({ fetch: async (u: string, init: RequestInit) => { sent.push({ url: u, body: String(init.body) }); return new Response("{}"); } }),
        } } };
        mocks.user = { id: "u1", firstName: "Ann", lastName: "Lee" };
        const created = await POST(post(A, { body: "  Queue is short now " }), params(A));
        expect(created.status).toBe(201);
        expect(sent).toHaveLength(1);
        expect(sent[0].url).toBe("https://spot-room/broadcast");
        expect(JSON.parse(sent[0].body)).toMatchObject({ type: "message", message: { author: "Ann L.", body: "Queue is short now" } });
        mocks.user = null;
        const list = await GET(new NextRequest(url(A)), params(A));
        expect(list.headers.get("cache-control")).toBe("no-store");
        expect(await list.json()).toMatchObject({ status: "ok", messages: [{ author: "Ann L.", body: "Queue is short now" }] });
    });

    it("still stores the post when the push fails, and 400s an empty body", async () => {
        (globalThis as Record<symbol, unknown>)[CONTEXT] = { env: { SPOT_ROOM: {
            idFromName: (name: string) => name, get: () => ({ fetch: async () => { throw new Error("down"); } }),
        } } };
        const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
        mocks.user = { id: "u1", firstName: "Ann", lastName: null };
        expect((await POST(post(A, { body: "  " }), params(A))).status).toBe(400);
        expect((await POST(post(A, { body: "ok" }), params(A))).status).toBe(201);
        expect(spy).toHaveBeenCalled();
        spy.mockRestore();
    });

    it("answers unavailable before 0052", async () => {
        fresh(false);
        expect(await (await GET(new NextRequest(url(A)), params(A))).json()).toEqual({ status: "unavailable" });
    });
});

describe("room Turnstile (push N3)", () => {
    afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
    it("refuses a post without a valid X-Turnstile-Token once the secret exists", async () => {
        vi.stubEnv("TURNSTILE_SECRET_KEY", "s3cret");
        const fetcher = vi.fn(async () => new Response(JSON.stringify({ success: true, action: "spot-chat", hostname: "www.localley.io" })));
        vi.stubGlobal("fetch", fetcher);
        mocks.user = { id: "u1", firstName: "Ann", lastName: null };
        expect((await POST(post(A, { body: "hi" }), params(A))).status).toBe(403);
        expect(fetcher).not.toHaveBeenCalled();
        const withToken = post(A, { body: "hi" });
        withToken.headers.set("x-turnstile-token", "good");
        expect((await POST(withToken, params(A))).status).toBe(201);
        fetcher.mockResolvedValueOnce(new Response(JSON.stringify({ success: true, action: "newsletter-signup", hostname: "www.localley.io" })));
        const wrongAction = post(A, { body: "hi again" });
        wrongAction.headers.set("x-turnstile-token", "reused");
        expect((await POST(wrongAction, params(A))).status).toBe(403);
    });
});

describe("websocket entry", () => {
    const ws = (origin: string | null, path = `/ws/spot-room/${A}`) => new Request(`https://www.localley.io${path}`, {
        headers: { Upgrade: "websocket", ...(origin ? { Origin: origin } : {}), "cf-connecting-ip": "1.2.3.4" },
    });
    const room = () => {
        const calls: string[] = [];
        return { calls, ns: { idFromName: (n: string) => { calls.push(n); return n; }, get: () => ({ fetch: async () => new Response("up") }) } };
    };

    it("ignores other paths and refuses non-upgrades, foreign origins and a missing binding", async () => {
        expect(await spotRoomSocket(new Request("https://www.localley.io/spots"), {})).toBeNull();
        expect((await spotRoomSocket(new Request(`https://www.localley.io/ws/spot-room/${A}`), {}))?.status).toBe(426);
        expect((await spotRoomSocket(ws("https://evil.example"), { SPOT_ROOM: room().ns }))?.status).toBe(403);
        expect((await spotRoomSocket(ws(null), { SPOT_ROOM: room().ns }))?.status).toBe(403);
        expect((await spotRoomSocket(ws("https://www.localley.io"), {}))?.status).toBe(503);
    });

    it("routes one spot to one named room and applies the per-IP limit", async () => {
        const r = room();
        const ok = await spotRoomSocket(ws("https://localley.io"), { SPOT_ROOM: r.ns, AUTH_ALLOWED_HOSTS: "www.localley.io,localley.io" });
        expect(await ok?.text()).toBe("up");
        expect(r.calls).toEqual([A]);
        const limited = await spotRoomSocket(ws("https://www.localley.io"), { SPOT_ROOM: r.ns, RATE_LIMIT_20: { limit: async () => ({ success: false }) } });
        expect(limited?.status).toBe(429);
    });
});
