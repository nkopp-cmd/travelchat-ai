// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { D1Sqlite } from "@/__tests__/helpers/d1-sqlite";

const mocks = vi.hoisted(() => ({ db: null as unknown, userId: null as string | null }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/app-data/backend", () => ({ appDataDb: () => mocks.db }));
vi.mock("@/lib/auth/server", () => ({ auth: async () => ({ userId: mocks.userId }) }));

import { GET, POST } from "@/app/api/spots/[id]/here-now/route";
import { CHECKIN_TTL_S, checkIn, hereNowCount, purgeExpiredCheckins, type CheckinDb } from "@/lib/spots/here-now";

const dir = path.resolve(__dirname, "../../migrations/app-preview");
const M0038 = readFileSync(path.join(dir, "0038_supabase_exit_more_tables.sql"), "utf8");
const SPOT_REVIEWS = M0038.slice(M0038.indexOf("CREATE TABLE spot_reviews ("), M0038.indexOf("CREATE INDEX idx_spot_reviews_user"));
const M0052 = readFileSync(path.join(dir, "0052_spot_live_community.sql"), "utf8");
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const NOW = 1_800_000_000;

let d1: D1Sqlite;
const db = () => d1 as unknown as CheckinDb;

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
const url = (id: string) => `https://www.localley.io/api/spots/${id}/here-now`;

beforeEach(() => { fresh(); mocks.userId = null; });

describe("here-now store", () => {
  it("counts only live check-ins and never returns who", async () => {
    await checkIn(db(), A, "u1", NOW);
    await checkIn(db(), A, "u2", NOW - CHECKIN_TTL_S + 10);
    await checkIn(db(), A, "u3", NOW - CHECKIN_TTL_S - 1); // expired
    const anon = await hereNowCount(db(), A, null, NOW);
    expect(anon).toEqual({ status: "ok", count: 2, mine: false });
    expect(JSON.stringify(anon)).not.toMatch(/u1|u2/);
    expect(await hereNowCount(db(), A, "u2", NOW)).toEqual({ status: "ok", count: 2, mine: true });
  });

  it("keeps one active check-in per user, and a repeat does not add to the count", async () => {
    await checkIn(db(), A, "u1", NOW);
    await checkIn(db(), A, "u1", NOW + 5);
    expect(await hereNowCount(db(), A, null, NOW + 5)).toMatchObject({ count: 1 });
    await checkIn(db(), B, "u1", NOW + 10);
    expect(await hereNowCount(db(), A, null, NOW + 10)).toMatchObject({ count: 0 });
    expect(await hereNowCount(db(), B, "u1", NOW + 10)).toMatchObject({ count: 1, mine: true });
  });

  it("the daily purge deletes only expired rows", async () => {
    await checkIn(db(), A, "u1", NOW - CHECKIN_TTL_S - 100);
    await checkIn(db(), B, "u2", NOW);
    expect(await purgeExpiredCheckins(db(), NOW)).toBe(1);
    expect(d1.sqlite.prepare("SELECT count(*) AS n FROM spot_checkins").get()).toEqual({ n: 1 });
  });

  it("the purge is a no-op before migration 0052", async () => {
    fresh(false);
    expect(await purgeExpiredCheckins(db(), NOW)).toBeNull();
  });
});

describe("here-now route", () => {
  it("rejects a bad spot id", async () => {
    expect((await GET(new NextRequest(url("x")), params("x"))).status).toBe(400);
    expect((await POST(new NextRequest(url("x"), { method: "POST" }), params("x"))).status).toBe(400);
  });

  it("needs a session to check in, and the same origin", async () => {
    expect((await POST(new NextRequest(url(A), { method: "POST" }), params(A))).status).toBe(401);
    mocks.userId = "u1";
    const cross = new NextRequest(url(A), { method: "POST", headers: { origin: "https://evil.example" } });
    expect((await POST(cross, params(A))).status).toBe(403);
    const ok = await POST(new NextRequest(url(A), { method: "POST", headers: { origin: "https://www.localley.io" } }), params(A));
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toBe("no-store");
    expect(await ok.json()).toEqual({ status: "ok", count: 1, mine: true });
  });

  it("anonymous GET gets only the count", async () => {
    mocks.userId = "u1";
    await POST(new NextRequest(url(A), { method: "POST" }), params(A));
    mocks.userId = null;
    const res = await GET(new NextRequest(url(A)), params(A));
    expect(await res.json()).toEqual({ status: "ok", count: 1, mine: false });
  });

  it("stays hidden (unavailable) before migration 0052 or without a database", async () => {
    fresh(false);
    expect(await (await GET(new NextRequest(url(A)), params(A))).json()).toEqual({ status: "unavailable" });
    mocks.db = null;
    expect(await (await GET(new NextRequest(url(A)), params(A))).json()).toEqual({ status: "unavailable" });
  });
});
