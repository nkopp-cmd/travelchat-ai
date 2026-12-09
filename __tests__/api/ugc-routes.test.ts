// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { D1Sqlite } from "@/__tests__/helpers/d1-sqlite";

const mocks = vi.hoisted(() => ({ db: null as unknown, userId: null as string | null, objects: new Map<string, string>() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/app-data/backend", () => ({ appDataDb: () => mocks.db }));
vi.mock("@/lib/auth/server", () => ({ auth: async () => ({ userId: mocks.userId }) }));
vi.mock("@/lib/ugc/photos", () => ({
  ugcBucket: () => ({ get: async (key: string) => (mocks.objects.has(key) ? { body: new Response(mocks.objects.get(key)).body } : null) }),
}));

import { GET } from "@/app/api/ugc/media/[...key]/route";
import { POST } from "@/app/api/ugc/report/route";

const dir = path.resolve(__dirname, "../../migrations/app-preview");
const M0038 = readFileSync(path.join(dir, "0038_supabase_exit_more_tables.sql"), "utf8");
const SPOT_REVIEWS = M0038.slice(M0038.indexOf("CREATE TABLE spot_reviews ("), M0038.indexOf("CREATE INDEX idx_spot_reviews_user"));
const M0052 = readFileSync(path.join(dir, "0052_spot_live_community.sql"), "utf8");
const SPOT = "11111111-1111-4111-8111-111111111111";
const MSG = "22222222-2222-4222-8222-222222222222";
const FILE = "44444444-4444-4444-8444-444444444444";
const KEY = `rooms/${MSG}/${FILE}.webp`;
const ORIGIN = "https://www.localley.io";

let d1: D1Sqlite;
beforeEach(() => {
  d1 = new D1Sqlite();
  d1.sqlite.exec("CREATE TABLE spots (id TEXT PRIMARY KEY);");
  d1.sqlite.exec(SPOT_REVIEWS);
  d1.sqlite.exec(M0052);
  d1.sqlite.exec(`INSERT INTO spot_messages (id, spot_id, user_id, author_name, body) VALUES ('${MSG}', '${SPOT}', 'author', 'A', 'Hi');
    INSERT INTO spot_message_images (message_id, position, r2_key, w, h) VALUES ('${MSG}', 0, '${KEY}', 8, 6);`);
  mocks.db = d1;
  mocks.userId = null;
  mocks.objects = new Map([[KEY, "large"], [KEY.replace(".webp", ".s.webp"), "small"]]);
});

const media = (key: string) => GET(new NextRequest(`${ORIGIN}/api/ugc/media/${key}`), { params: Promise.resolve({ key: key.split("/") }) });
const report = (body: unknown, origin: string | null = ORIGIN) =>
  POST(new NextRequest(`${ORIGIN}/api/ugc/report`, { method: "POST", body: JSON.stringify(body), headers: origin ? { origin } : {} }));

describe("GET /api/ugc/media", () => {
  it("serves both sizes of a visible photo publicly with a short cache", async () => {
    const large = await media(KEY);
    expect(large.status).toBe(200);
    expect(await large.text()).toBe("large");
    expect(large.headers.get("cache-control")).toBe("public, max-age=600");
    expect(await (await media(KEY.replace(".webp", ".s.webp"))).text()).toBe("small");
  });
  it("404s hidden photos, hidden messages and bad keys", async () => {
    d1.sqlite.exec(`UPDATE spot_messages SET hidden = 1 WHERE id = '${MSG}'`);
    expect((await media(KEY)).status).toBe(404);
    expect((await media(`tips/${MSG}/${FILE}.webp`)).status).toBe(404);
  });
});

describe("POST /api/ugc/report", () => {
  const body = { targetType: "message", targetId: MSG, reason: "spam" };
  it("needs the same origin and a session", async () => {
    expect((await report(body, "https://evil.example")).status).toBe(403);
    expect((await report(body)).status).toBe(401);
  });
  it("validates, refuses own posts and hides after two reports", async () => {
    mocks.userId = "r1";
    expect((await report({ ...body, reason: "boring" })).status).toBe(400);
    expect((await report(body)).status).toBe(200);
    mocks.userId = "author";
    expect((await report(body)).status).toBe(400);
    mocks.userId = "r2";
    expect((await report(body)).status).toBe(200);
    expect((await media(KEY)).status).toBe(404);
  });
});
