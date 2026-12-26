// @vitest-environment node
import { createHmac } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createAuthTestDatabase, type D1Sqlite } from "../helpers/d1-sqlite";

const state = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => state.headers }));
const sync = vi.hoisted(() => ({ created: vi.fn(async () => {}), updated: vi.fn(async () => {}) }));
vi.mock("@/lib/auth/user-sync", () => ({ syncAppUserCreated: sync.created, syncAppUserUpdated: sync.updated }));

import { auth, currentUser, getAuth, getPublicSession, getSession, requireUser, toAppUser } from "@/lib/auth/server";
// @ts-expect-error plain ESM script without types
import { toInsertSql } from "@/scripts/auth/clerk-to-better-auth.mjs";

const BASE = "http://localhost:3000";
const symbol = Symbol.for("__cloudflare-context__");
const g = globalThis as unknown as Record<symbol, unknown>;
let db: D1Sqlite;
let ip = 0;

function setDatabase(next: D1Sqlite | undefined) {
  g[symbol] = next ? { env: { AUTH_DB: next } } : undefined;
}

function cookiesFrom(response: Response): string {
  return response.headers.getSetCookie()
    .map((c) => c.split(";")[0])
    .filter((c) => !c.endsWith("="))
    .join("; ");
}

async function call(path: string, init: { method?: string; body?: unknown; cookie?: string } = {}) {
  const headers = new Headers({ origin: BASE, "x-forwarded-for": `10.0.0.${++ip}` });
  if (init.body) headers.set("content-type", "application/json");
  if (init.cookie) headers.set("cookie", init.cookie);
  return getAuth().handler(new Request(`${BASE}/api/auth${path}`, {
    method: init.method ?? (init.body ? "POST" : "GET"),
    headers,
    body: init.body ? JSON.stringify(init.body) : undefined,
    redirect: "manual",
  }));
}

function outbox(email: string) {
  return db.sqlite.prepare('select kind, url from auth_mail_outbox where email = ? order by id desc').all(email) as Array<{ kind: string; url: string }>;
}

function withCookie(cookie: string) {
  return new Headers({ cookie });
}

beforeEach(() => {
  process.env.BETTER_AUTH_SECRET = "unit-test-secret-9f8e7d6c5b4a3210fedcba98";
  process.env.BETTER_AUTH_URL = BASE;
  process.env.AUTH_MAIL_MODE = "outbox";
  db = createAuthTestDatabase();
  setDatabase(db);
  state.headers = new Headers();
  sync.created.mockClear();
});

afterAll(() => {
  setDatabase(undefined);
  delete process.env.BETTER_AUTH_SECRET;
  delete process.env.BETTER_AUTH_URL;
  delete process.env.AUTH_MAIL_MODE;
});

describe("server auth adapter", () => {
  it("returns a signed-out state and a 401 guard without a session", async () => {
    expect(await auth()).toEqual({ userId: null, sessionId: null });
    expect(await currentUser()).toBeNull();
    const gate = await requireUser();
    expect(gate.userId).toBeNull();
    expect(gate.response?.status).toBe(401);
    expect(await gate.response?.json()).toEqual({ error: "Unauthorized" });
  });

  // Counts waits for D1, not statements: a batch is one network trip, and calls in one Promise.all share one.
  function countTrips() {
    let trips = 0, open = 0;
    const trip = async <T,>(run: () => Promise<T>) => {
      if (open++ === 0) trips++;
      try { await new Promise((resolve) => setTimeout(resolve, 5)); return await run(); } finally { open--; }
    };
    const wrap = (statement: ReturnType<D1Sqlite["prepare"]>): object => ({
      statement, bind: (...params: unknown[]) => wrap(statement.bind(...params)),
      all: () => trip(() => statement.all()), run: () => trip(() => statement.run()), first: () => trip(() => statement.first()),
    });
    setDatabase({
      prepare: (sql: string) => wrap(db.prepare(sql)), exec: (sql: string) => db.exec(sql),
      batch: (list: Array<{ statement: ReturnType<D1Sqlite["prepare"]> }>) => trip(() => db.batch(list.map(({ statement }) => statement))),
    } as never);
    return () => trips;
  }

  it("asks D1 nothing for a signed-out visitor, and only for the session with a cookie", async () => {
    const signedOut = countTrips();
    expect((await auth()).userId).toBeNull();
    expect((await auth(withCookie("theme=dark; ll_account=1; better-auth.session_data=x"))).userId).toBeNull();
    expect(signedOut()).toBe(0);

    setDatabase(db);
    const email = "trips@preview.localley.test";
    await call("/sign-up/email", { body: { email, password: "correct-horse-1", name: "Trip Count" } });
    const landed = await getAuth().handler(new Request(outbox(email).find((m) => m.kind === "verify-email")!.url, { redirect: "manual" }));
    const tokenOnly = cookiesFrom(landed).split("; ").filter((c) => c.startsWith("better-auth.session_token=")).join("; ");
    const signedIn = countTrips(); // A new binding is a new isolate: nothing is warm.
    expect((await auth(withCookie(tokenOnly))).userId).toMatch(/.+/);
    expect(signedIn()).toBeLessThanOrEqual(2);
    // A forged cookie still gets no session.
    expect((await auth(withCookie("better-auth.session_token=stolen.AAAA"))).userId).toBeNull();
  });

  it("fails closed when a table is missing, without the start-up comparison", async () => {
    const cookie = withCookie("better-auth.session_token=x.y");
    db.sqlite.exec('DROP TABLE "session"');
    expect((await auth(cookie)).userId).toBeNull();
    expect((await call("/sign-in/email", { body: { email: "a@preview.localley.test", password: "correct-horse-1" } })).ok).toBe(false);
  });

  it("fails closed when the AUTH_DB binding is missing", async () => {
    setDatabase(undefined);
    expect(await getSession(withCookie("better-auth.session_token=x.y"))).toBeNull();
    expect((await requireUser()).response?.status).toBe(401);
  });

  it("signs up, verifies email, reads the session, and signs out", async () => {
    const email = "new.user@preview.localley.test";
    const signUp = await call("/sign-up/email", { body: { email, password: "correct-horse-1", name: "Ada Lovelace", firstName: "Ada", lastName: "Lovelace" } });
    expect(signUp.status).toBe(200);
    expect(cookiesFrom(signUp)).toBe(""); // no session before the email is confirmed
    expect(sync.created).toHaveBeenCalledTimes(1);

    const blocked = await call("/sign-in/email", { body: { email, password: "correct-horse-1" } });
    expect(blocked.status).toBe(403);

    const verify = outbox(email).find((m) => m.kind === "verify-email");
    expect(verify).toBeTruthy();
    // sendOnSignIn mail: Better Auth builds it from the sign-in callbackURL; the hook routes it via /verified.
    expect(new URL(verify!.url).searchParams.get("callbackURL")).toMatch(/^\/verified\?to=%2F/);
    const verified = await getAuth().handler(new Request(verify!.url, { redirect: "manual" }));
    expect([200, 302]).toContain(verified.status);
    const cookie = cookiesFrom(verified);
    expect(cookie).toContain("better-auth.session_token=");

    const state1 = await auth(withCookie(cookie));
    expect(state1.userId).toMatch(/.+/);
    const user = await currentUser(withCookie(cookie));
    expect(user).toMatchObject({ id: state1.userId, firstName: "Ada", lastName: "Lovelace", fullName: "Ada Lovelace", emailVerified: true });
    expect(user?.primaryEmailAddress?.emailAddress).toBe(email);
    expect((await requireUser(withCookie(cookie))).userId).toBe(state1.userId);

    // The client session seed gets only public user fields, never the session row or its token.
    state.headers = withCookie(cookie);
    const seed = await getPublicSession();
    expect(seed).toEqual({ user: { id: state1.userId, name: "Ada Lovelace", email, emailVerified: true, image: null, firstName: "Ada", lastName: "Lovelace", bio: null }, session: {} });
    expect(JSON.stringify(seed)).not.toContain(cookie.split("better-auth.session_token=")[1].split(";")[0].split(".")[0]);
    state.headers = new Headers();

    const out = await call("/sign-out", { method: "POST", body: {}, cookie });
    expect(out.status).toBe(200);
    // The browser drops both cookies (sign-out expires them) ...
    expect(out.headers.getSetCookie().some((c) => c.startsWith("better-auth.session_token=;"))).toBe(true);
    // ... and the session row is gone, so the bare token no longer works either.
    const tokenOnly = cookie.split("; ").filter((c) => c.startsWith("better-auth.session_token=")).join("; ");
    expect((await auth(withCookie(tokenOnly))).userId).toBeNull();
  });

  it("blocks the pre-registration takeover: magic link removes an unproven password", async () => {
    const email = "victim@preview.localley.test";
    // Attacker registers the victim's address with a password and never verifies it.
    expect((await call("/sign-up/email", { body: { email, password: "attacker-pass-1", name: "Mallory" } })).status).toBe(200);
    // The real owner signs in with a magic link (proves the inbox).
    await call("/sign-in/magic-link", { body: { email, callbackURL: "/dashboard" } });
    const link = outbox(email).find((m) => m.kind === "magic-link")!;
    const landed = await getAuth().handler(new Request(link.url, { redirect: "manual" }));
    expect((await auth(withCookie(cookiesFrom(landed)))).userId).toMatch(/.+/);
    // The attacker's password no longer works.
    expect((await call("/sign-in/email", { body: { email, password: "attacker-pass-1" } })).status).toBe(401);
    expect(db.sqlite.prepare("select count(*) n from account where providerId = 'credential'").get()).toEqual(expect.objectContaining({ n: 0 }));
  });

  it("rejects a forged session cookie", async () => {
    expect((await auth(withCookie("better-auth.session_token=forged.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="))).userId).toBeNull();
  });
});

// getSession() answers "signed out" without asking Better Auth only when there is no session cookie. Every other cookie,
// good or bad, must still be judged by Better Auth: these cases compare both answers.
describe.each([
  ["production (https)", "https://www.localley.io", "__Secure-better-auth.session_token"],
  ["local (http)", BASE, "better-auth.session_token"],
])("the no-cookie shortcut never signs a visitor out: %s", (_name, base, cookieName) => {
  const DAY = 86_400_000;
  const signed = (token: string, secret = process.env.BETTER_AUTH_SECRET!) =>
    encodeURIComponent(`${token}.${createHmac("sha256", secret).update(token).digest("base64")}`);

  beforeEach(() => {
    process.env.BETTER_AUTH_URL = base;
    const now = new Date().toISOString();
    db.sqlite.prepare('insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, ?, ?, 1, ?, ?)')
      .run("user-1", "Ada", "ada@preview.localley.test", now, now);
    const add = db.sqlite.prepare('insert into "session" (id, token, userId, expiresAt, createdAt, updatedAt) values (?, ?, ?, ?, ?, ?)');
    add.run("s-live", "live-token", "user-1", new Date(Date.now() + 30 * DAY).toISOString(), now, now);
    add.run("s-renew", "renew-token", "user-1", new Date(Date.now() + 2 * DAY).toISOString(), now, now);
    add.run("s-old", "old-token", "user-1", new Date(Date.now() - DAY).toISOString(), now, now);
  });

  it.each<[string, (name: string) => string | null, string | null, boolean]>([
    // name, cookie header, user, Better Auth is asked
    ["valid", (n) => `${n}=${signed("live-token")}`, "user-1", true],
    ["valid between other cookies", (n) => `theme=dark; flag; ${n}=${signed("live-token")} ;ll_account=1`, "user-1", true],
    ["valid without a space after the semicolon", (n) => `theme=dark;${n}=${signed("live-token")}`, "user-1", true],
    ["valid with a broken session snapshot", (n) => `${n}=${signed("live-token")}; ${n.replace("session_token", "session_data")}=junk`, "user-1", true],
    ["valid and due for renewal", (n) => `${n}=${signed("renew-token")}`, "user-1", true],
    ["expired", (n) => `${n}=${signed("old-token")}`, null, true],
    ["signed, but the session was deleted", (n) => `${n}=${signed("gone-token")}`, null, true],
    ["signed with another secret", (n) => `${n}=${signed("live-token", "another-secret-another-secret-1234")}`, null, true],
    ["cut off", (n) => `${n}=${signed("live-token").slice(0, 30)}`, null, true],
    ["bad encoding", (n) => `${n}=%E0%A4%A`, null, true],
    ["empty", (n) => `${n}=`, null, false],
    ["only other cookies", () => "theme=dark; ll_account=1", null, false],
    ["no cookie header", () => null, null, false],
  ])("%s", async (_case, cookie, userId, asked) => {
    const value = cookie(cookieName);
    const headers = new Headers({ host: new URL(base).host, ...(value === null ? {} : { cookie: value }) });
    const direct = await getAuth().api.getSession({ headers });
    expect(direct?.user.id ?? null).toBe(userId);

    const better = vi.spyOn(getAuth().api, "getSession");
    try {
      expect((await auth(headers)).userId).toBe(userId);
      expect(better).toHaveBeenCalledTimes(asked ? 1 : 0);
    } finally { better.mockRestore(); }
  });
});

describe("migrated Clerk users keep their id", () => {
  const migrated = {
    id: "user_38VRtestMigrated01", email: "migrated@preview.localley.test", emailVerified: true,
    name: "Mig Rated", firstName: "Mig", lastName: "Rated", image: null, bio: null,
    createdAt: "2026-01-20T10:00:00.000Z", updatedAt: "2026-07-24T10:00:00.000Z",
  };

  beforeEach(() => { db.sqlite.exec(toInsertSql([migrated])); });

  it("signs in with a magic link as the old Clerk id", async () => {
    const send = await call("/sign-in/magic-link", { body: { email: migrated.email, callbackURL: "/dashboard" } });
    expect(send.status).toBe(200);
    const link = outbox(migrated.email).find((m) => m.kind === "magic-link")!;
    const landed = await getAuth().handler(new Request(link.url, { redirect: "manual" }));
    const cookie = cookiesFrom(landed);
    expect((await auth(withCookie(cookie))).userId).toBe(migrated.id);
    const user = await currentUser(withCookie(cookie));
    expect(user?.createdAt).toBe(Date.parse(migrated.createdAt));
    expect(sync.created).not.toHaveBeenCalled(); // existing user, no new app row
  });

  it("sets a first password through forgot-password and signs in as the old id", async () => {
    const noPassword = await call("/sign-in/email", { body: { email: migrated.email, password: "anything-123" } });
    expect(noPassword.status).toBe(401);
    await call("/request-password-reset", { body: { email: migrated.email, redirectTo: "/reset-password" } });
    const link = outbox(migrated.email).find((m) => m.kind === "reset-password")!;
    const token = new URL(link.url).pathname.split("/").pop()!;
    const reset = await call("/reset-password", { body: { token, newPassword: "brand-new-pass-1" } });
    expect(reset.status).toBe(200);
    const signIn = await call("/sign-in/email", { body: { email: migrated.email, password: "brand-new-pass-1" } });
    expect(signIn.status).toBe(200);
    expect((await auth(withCookie(cookiesFrom(signIn)))).userId).toBe(migrated.id);
  });

  it("is idempotent on id and refuses an email already taken by another user", async () => {
    expect(() => db.sqlite.exec(toInsertSql([migrated]))).not.toThrow();
    expect(() => db.sqlite.exec(toInsertSql([{ ...migrated, id: "user_other" }]))).toThrow(/UNIQUE/);
  });
});

describe("toAppUser", () => {
  it("maps a Better Auth user to the Clerk-shaped subset", () => {
    const user = toAppUser({
      id: "u1", name: "Solo", email: "s@x.test", emailVerified: true, image: null,
      createdAt: new Date("2026-02-01T00:00:00Z"), updatedAt: new Date(), bio: "Hi",
    } as never);
    expect(user).toMatchObject({ id: "u1", firstName: "Solo", lastName: null, imageUrl: "", username: null, unsafeMetadata: { bio: "Hi" } });
    expect(user.emailAddresses[0].emailAddress).toBe("s@x.test");
  });
});
