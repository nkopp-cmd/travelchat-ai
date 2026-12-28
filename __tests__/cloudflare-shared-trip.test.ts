import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import cacheFront from "@/cloudflare/opennext/cache-front";
import { APP_VERSION_HEADER, isSharedTripRequest, ROW_LIMIT_MS, tripStateHash, withAppVersion } from "@/cloudflare/opennext/shared-trip";
import { SESSION_COOKIE_NAMES } from "@/lib/auth/session-cookie";

const URL_A = "https://www.localley.io/shared/5xydnlry";
type Row = Record<string, unknown>;
const ROW: Row = { id: "t1", title: "Two days in Seoul", share_code: "5xydnlry", shared: 1, activities: "[]", story_slides: null, like_count: 0, view_count: 3, ai_backgrounds: null };

function location() {
  const store = new Map<string, Response>();
  return {
    store,
    match: vi.fn(async (request: Request) => store.get(request.url)?.clone()),
    put: vi.fn(async (request: Request, response: Response) => { store.set(request.url, response); }),
  };
}

function world(row: Row | null = { ...ROW }) {
  const kv = new Map<string, ArrayBuffer>();
  const state = { row, appVersion: "v1", headers: {} as Record<string, string>, status: 200, end: "</html>" };
  const first = vi.fn(async () => state.row);
  const app = vi.fn(async () => new Response(`<!DOCTYPE html><html>${state.row?.title ?? "gone"}${state.end}`, {
    status: state.status,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store", vary: "rsc, next-router-prefetch", [APP_VERSION_HEADER]: state.appVersion, ...state.headers },
  }));
  const env = {
    ORIGIN: { fetch: app }, ORIGIN_VERSION: "v1", SHARED_PAGES: "on",
    APP_DB: { prepare: vi.fn(() => ({ bind: vi.fn(() => ({ first })) })) },
    SHARED_PAGE_COPIES: {
      get: vi.fn(async (key: string) => kv.get(key) ?? null),
      getWithMetadata: vi.fn(async () => ({ value: null, metadata: null })),
      put: vi.fn(async (key: string, value: ArrayBuffer) => { kv.set(key, value); }),
      delete: vi.fn(async () => undefined),
    },
  };
  return { state, first, app, env, kv };
}

async function visit(target: ReturnType<typeof world>, cache: ReturnType<typeof location>, url = URL_A, headers: Record<string, string> = {}) {
  vi.stubGlobal("caches", { default: cache });
  const pending: Promise<unknown>[] = [];
  const response = await cacheFront.fetch(new Request(url, { headers }), target.env as unknown as Parameters<typeof cacheFront.fetch>[1], { waitUntil: (p) => { pending.push(p); } });
  const text = await response.text();
  await Promise.all(pending);
  return { text, response, front: response.headers.get("x-localley-cache-front") };
}

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("shared trip pages from the cache front", () => {
  it("renders once, then answers from this location without the app", async () => {
    const w = world();
    const cache = location();
    expect((await visit(w, cache)).front).toBe("MISS");
    const second = await visit(w, cache, `${URL_A}?fbclid=abc`);
    expect(second.front).toBe("HIT");
    expect(second.text).toContain("Two days in Seoul");
    expect(second.response.headers.get("cache-control")).toBe("private, no-store");
    expect(second.response.headers.has(APP_VERSION_HEADER)).toBe(false);
    expect(w.app).toHaveBeenCalledTimes(1);
    expect(w.first).toHaveBeenCalledTimes(2);
  });

  it("gives another location the KV copy, and writes KV once", async () => {
    const w = world();
    await visit(w, location());
    const far = location();
    expect((await visit(w, far)).front).toBe("SHARED");
    expect((await visit(w, far)).front).toBe("HIT");
    expect(w.app).toHaveBeenCalledTimes(1);
    expect(w.env.SHARED_PAGE_COPIES.put).toHaveBeenCalledTimes(1);
  });

  it("an edit shows at once, a like or a view does not cause a render", async () => {
    const w = world();
    const cache = location();
    await visit(w, cache);
    w.state.row = { ...ROW, like_count: 9, view_count: 99 };
    expect((await visit(w, cache)).front).toBe("HIT");
    w.state.row = { ...ROW, title: "Three days in Seoul" };
    const edited = await visit(w, cache);
    expect(edited.front).toBe("MISS");
    expect(edited.text).toContain("Three days in Seoul");
  });

  it("a trip that is no longer shared is never answered from a copy", async () => {
    const w = world();
    const cache = location();
    await visit(w, cache);
    w.state.row = null;
    w.state.status = 404;
    const gone = await visit(w, cache);
    expect(gone.response.status).toBe(404);
    expect(gone.text).not.toContain("Two days in Seoul");
  });

  it("reads only shared rows, with the code as a bound value", async () => {
    const w = world();
    await visit(w, location());
    expect(w.env.APP_DB.prepare).toHaveBeenCalledWith("SELECT * FROM itineraries WHERE share_code = ? AND shared = 1");
  });

  it("a failed or silent row read goes to the app and stores nothing", async () => {
    const failed = world();
    failed.first.mockRejectedValue(new Error("D1 down"));
    const cache = location();
    expect((await visit(failed, cache)).text).toContain("Two days in Seoul");
    expect(cache.put).not.toHaveBeenCalled();

    vi.useFakeTimers();
    const silent = world();
    silent.first.mockReturnValue(new Promise(() => undefined));
    const answer = visit(silent, cache);
    await vi.advanceTimersByTimeAsync(ROW_LIMIT_MS);
    expect((await answer).text).toContain("Two days in Seoul");
    expect(cache.put).not.toHaveBeenCalled();
  });

  it.each([
    ["the page of another app version (during a release)", { appVersion: "v0" }],
    ["a page that sets a cookie", { headers: { "set-cookie": "a=1" } }],
    ["a cut page", { end: "" }],
    ["a page with a server error inside", { end: '<template data-dgst="123"></template></html>' }],
    ["a server error", { status: 500 }],
  ])("does not store %s", async (_name, change) => {
    const w = world();
    Object.assign(w.state, change);
    const cache = location();
    expect((await visit(w, cache)).response.headers.has(APP_VERSION_HEADER)).toBe(false);
    expect(cache.put).not.toHaveBeenCalled();
    expect(w.env.SHARED_PAGE_COPIES.put).not.toHaveBeenCalled();
  });

  it("other requests go to the app without a row read", async () => {
    const session = { cookie: `${SESSION_COOKIE_NAMES[0]}=token` };
    for (const [url, headers] of [
      [`${URL_A}?data_candidate=d1`, {}], [`${URL_A}/`, {}], ["https://www.localley.io/shared/UPPER123", {}], ["https://localley.io/shared/5xydnlry", {}],
      [URL_A, session], [URL_A, { rsc: "1" }], [URL_A, { "next-router-prefetch": "1" }], [URL_A, { authorization: "Bearer x" }],
    ] as [string, Record<string, string>][]) {
      expect(isSharedTripRequest(new Request(url, { headers }))).toBe(false);
      const w = world();
      await visit(w, location(), url, headers);
      expect(w.first).not.toHaveBeenCalled();
      expect(w.app).toHaveBeenCalledTimes(1);
    }
    expect(isSharedTripRequest(new Request(URL_A, { method: "HEAD" }))).toBe(false);
  });

  it("the state changes when the story slides expire", async () => {
    const row = { ...ROW, story_slides: JSON.stringify({ expires_at: "2027-01-01T00:00:00Z", slides: {} }) };
    const before = await tripStateHash(row, Date.parse("2026-12-31T00:00:00Z"));
    expect(await tripStateHash(row, Date.parse("2026-12-31T12:00:00Z"))).toBe(before);
    expect(await tripStateHash(row, Date.parse("2027-01-02T00:00:00Z"))).not.toBe(before);
  });

  it("only shared trip pages carry the app version", () => {
    expect(withAppVersion(new Request(URL_A), new Response("x"), "v1").headers.get(APP_VERSION_HEADER)).toBe("v1");
    expect(withAppVersion(new Request("https://www.localley.io/spots"), new Response("x"), "v1").headers.has(APP_VERSION_HEADER)).toBe(false);
  });

  it("the front reads the same database as the app and owns the route", () => {
    const app = readFileSync("wrangler.jsonc", "utf8").split('"production": {')[1];
    const front = readFileSync("cloudflare/opennext/cache-front.wrangler.jsonc", "utf8");
    const id = /"database_name": "localley-app",\s*"database_id": "([0-9a-f-]{36})"/;
    expect(id.exec(front)?.[1]).toBeTruthy();
    expect(id.exec(front)?.[1]).toBe(id.exec(app)?.[1]);
    expect(front).toContain('"www.localley.io/shared/*"');
  });
});
