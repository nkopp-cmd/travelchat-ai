// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { D1Sqlite } from "../helpers/d1-sqlite";

const m = vi.hoisted(() => ({
  create: vi.fn(), refund: vi.fn(), turnstile: vi.fn(), admin: vi.fn(), mail: vi.fn(), limit: vi.fn(),
  stripe: { on: true },
}));
vi.mock("@/lib/stripe", () => ({
  get stripe() { return m.stripe.on ? { checkout: { sessions: { create: m.create } }, refunds: { create: m.refund } } : null; },
}));
vi.mock("@/lib/turnstile", () => ({ verifyTurnstile: m.turnstile, clientIp: () => "203.0.113.9" }));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: () => m.limit, strictPlatformLimit: vi.fn(async () => "ok") }));
vi.mock("@/lib/admin-auth", () => ({ verifyAdminAuth: m.admin }));
vi.mock("@/lib/concierge/mail", () => ({
  sendConciergeMail: m.mail,
  conciergeStatusUrl: (t: string) => `https://www.localley.io/seoul/reservations/status?t=${t}`,
}));
vi.mock("@/lib/newsletter/mail", () => ({ newsletterSiteOrigin: () => "https://www.localley.io" }));

import { POST as requestPost } from "@/app/api/concierge/request/route";
import { POST as sweepPost } from "@/app/api/concierge/sweep/route";
import { POST as adminPost } from "@/app/api/concierge/admin/route";
import { handleConciergeCheckout, isConciergeSession } from "@/lib/concierge/webhook";
import { seoulDate } from "@/lib/concierge/request";
import { attachSession, createRequest, markPaid } from "@/lib/concierge/store";

const M0053 = readFileSync(path.resolve(__dirname, "../../migrations/app-preview/0053_reservation_requests.sql"), "utf8");
const CTX = Symbol.for("__cloudflare-context__");
let d1: D1Sqlite;
const nowS = () => Math.floor(Date.now() / 1000);
const visit = () => seoulDate(nowS() + 5 * 86_400);
const rows = () => d1.sqlite.prepare("SELECT * FROM reservation_requests").all() as Array<Record<string, unknown>>;

function formRequest(url: string, fields: Record<string, string>, headers: Record<string, string> = {}) {
  const body = new URLSearchParams(fields).toString();
  return new NextRequest(url, { method: "POST", body, headers: { "content-type": "application/x-www-form-urlencoded", ...headers } });
}
const goodForm = () => ({ venue: "Mingles", date: visit(), time: "dinner (19-21)", party: "2", email: "Guest@Example.com", note: "window seat", website: "", "cf-turnstile-response": "tok" });
const post = (fields: Record<string, string>) => requestPost(formRequest("https://www.localley.io/api/concierge/request", fields));

async function paidRow(paidAt: number) {
  const input = { venue: "Mingles", visitDate: visit(), timeWindow: "dinner (19-21)" as const, partySize: 2, note: null, email: "g@example.com" };
  const { id, token } = await createRequest(d1 as never, input, paidAt - 60);
  await attachSession(d1 as never, id, `cs_${id}`);
  await markPaid(d1 as never, { id, sessionId: `cs_${id}`, paymentIntent: `pi_${id}`, now: paidAt });
  return { id, token };
}

beforeEach(() => {
  vi.clearAllMocks();
  d1 = new D1Sqlite();
  d1.sqlite.exec(M0053);
  (globalThis as Record<symbol, unknown>)[CTX] = { env: { APP_DB: d1 } };
  m.stripe.on = true;
  m.limit.mockResolvedValue(null);
  m.turnstile.mockResolvedValue("ok");
  m.create.mockImplementation(async (params: { metadata: { request_id: string } }) => ({ id: `cs_${params.metadata.request_id}`, url: "https://checkout.stripe.com/c/pay/cs_test" }));
  m.refund.mockResolvedValue({ id: "re_1" });
  m.mail.mockResolvedValue(undefined);
  m.admin.mockResolvedValue({ authorized: true, userId: "admin" });
});
afterEach(() => { delete (globalThis as Record<symbol, unknown>)[CTX]; });

describe("POST /api/concierge/request", () => {
  it("creates one pending row and sends a 303 to Stripe Checkout for USD 15", async () => {
    const res = await post(goodForm());
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("https://checkout.stripe.com/c/pay/cs_test");
    const [row] = rows();
    expect(row).toMatchObject({ status: "pending_payment", email: "guest@example.com", venue: "Mingles", party_size: 2 });
    expect(row.stripe_session_id).toBe(`cs_${row.id}`);
    const [params, opts] = m.create.mock.calls[0];
    expect(params.line_items[0].price_data).toMatchObject({ currency: "usd", unit_amount: 1500 });
    expect(params.adaptive_pricing).toEqual({ enabled: false });
    expect(params.metadata).toEqual({ kind: "concierge", request_id: row.id });
    expect(params.cancel_url).toBe("https://www.localley.io/seoul/reservations/notice/canceled");
    expect(opts).toEqual({ idempotencyKey: `concierge-checkout-${row.id}` });
  });
  it("answers a filled honeypot with the neutral notice and stores nothing", async () => {
    const res = await post({ ...goodForm(), website: "https://spam.example" });
    expect(res.headers.get("location")).toMatch(/\/seoul\/reservations\/notice\/retry$/);
    expect(rows()).toHaveLength(0); expect(m.create).not.toHaveBeenCalled(); expect(m.turnstile).not.toHaveBeenCalled();
  });
  it.each([["venue", "x"], ["date", "2020-01-01"], ["time", "breakfast"], ["party", "0"], ["email", "nope"]])("sends a bad %s to its notice", async (field, value) => {
    const res = await post({ ...goodForm(), [field]: value });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toMatch(new RegExp(`/seoul/reservations/notice/check-${field}$`));
    expect(rows()).toHaveLength(0);
  });
  it("gives a same-day queue venue its free answer: no row, no checkout", async () => {
    const res = await post({ ...goodForm(), venue: "Geumdwaeji Sikdang" });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toMatch(/\/seoul\/book\/[a-z0-9-]+#no-booking-needed$/);
    expect(rows()).toHaveLength(0); expect(m.create).not.toHaveBeenCalled();
  });
  it.each(["missing", "failed"])("refuses a %s Turnstile token", async (verdict) => {
    m.turnstile.mockResolvedValue(verdict);
    expect((await post(goodForm())).headers.get("location")).toMatch(/notice\/retry$/);
    expect(rows()).toHaveLength(0);
  });
  it("shows the unavailable notice without a database", async () => {
    delete (globalThis as Record<symbol, unknown>)[CTX];
    expect((await post(goodForm())).headers.get("location")).toMatch(/notice\/unavailable$/);
  });
  it("shows the unavailable notice when Stripe fails, and the row stays unpaid", async () => {
    m.create.mockRejectedValue(new Error("stripe down"));
    expect((await post(goodForm())).headers.get("location")).toMatch(/notice\/unavailable$/);
    expect(rows().map(r => r.status)).toEqual(["pending_payment"]);
  });
  it("answers the rate limit with the retry notice", async () => {
    m.limit.mockResolvedValue(new Response(null, { status: 429 }));
    expect((await post(goodForm())).headers.get("location")).toMatch(/notice\/retry$/);
    expect(rows()).toHaveLength(0);
  });
});

describe("POST /api/concierge/sweep", () => {
  const sweep = () => sweepPost(new NextRequest("https://www.localley.io/api/concierge/sweep", { method: "POST" }));
  it("refunds only rows paid 48 h+ ago and never confirmed", async () => {
    const old = await paidRow(nowS() - 49 * 3600);
    await paidRow(nowS() - 3600);
    const res = await sweep();
    expect(await res.json()).toEqual({ due: 1, refunded: 1, failed: 0 });
    expect(m.refund).toHaveBeenCalledTimes(1);
    expect(m.refund.mock.calls[0][1]).toEqual({ idempotencyKey: `concierge-refund-${old.id}` });
    expect(m.mail).toHaveBeenCalledWith("refunded", expect.objectContaining({ id: old.id }));
    expect(await (await sweep()).json()).toEqual({ due: 0, refunded: 0, failed: 0 });
  });
  it("answers 503 without a database", async () => {
    delete (globalThis as Record<symbol, unknown>)[CTX];
    expect((await sweep()).status).toBe(503);
  });
});

describe("POST /api/concierge/admin", () => {
  const admin = (fields: Record<string, string>, headers: Record<string, string> = {}) =>
    adminPost(formRequest("https://www.localley.io/api/concierge/admin", fields, { host: "www.localley.io", ...headers }));
  it("answers 404 to a non-admin and changes nothing", async () => {
    const { id } = await paidRow(nowS() - 60);
    m.admin.mockResolvedValue({ authorized: false });
    expect((await admin({ id, action: "refund" })).status).toBe(404);
    expect(rows()[0].status).toBe("paid"); expect(m.refund).not.toHaveBeenCalled();
  });
  it("answers 404 to a cross-origin post before the session check", async () => {
    const { id } = await paidRow(nowS() - 60);
    expect((await admin({ id, action: "refund" }, { origin: "https://evil.example" })).status).toBe(404);
    expect(m.admin).not.toHaveBeenCalled(); expect(rows()[0].status).toBe("paid");
  });
  it("confirms a paid row once with a clean note and mails the guest", async () => {
    const { id } = await paidRow(nowS() - 60);
    const res = await admin({ id, action: "confirm", note: "Table for 2 at 19:30 <b>name Kim</b>" }, { origin: "https://www.localley.io" });
    expect(res.headers.get("location")).toMatch(/done=confirmed$/);
    const [row] = rows();
    expect(row.status).toBe("confirmed"); expect(String(row.confirm_note)).not.toMatch(/[<>]/);
    expect(m.mail).toHaveBeenCalledWith("confirmed", expect.objectContaining({ id }));
    expect((await admin({ id, action: "confirm", note: "again" })).headers.get("location")).toMatch(/done=not-paid$/);
  });
  it("asks for a note before it confirms", async () => {
    const { id } = await paidRow(nowS() - 60);
    expect((await admin({ id, action: "confirm", note: " " })).headers.get("location")).toMatch(/done=note-needed$/);
    expect(rows()[0].status).toBe("paid");
  });
  it("refunds a paid row now, and a confirmed row never", async () => {
    const a = await paidRow(nowS() - 60);
    expect((await admin({ id: a.id, action: "refund" })).headers.get("location")).toMatch(/done=refunded$/);
    const b = await paidRow(nowS() - 60);
    await admin({ id: b.id, action: "confirm", note: "booked" });
    expect((await admin({ id: b.id, action: "refund" })).headers.get("location")).toMatch(/done=skipped$/);
    expect(m.refund).toHaveBeenCalledTimes(1);
  });
  it("rejects a bad id", async () => {
    expect((await admin({ id: "1; DROP TABLE", action: "refund" })).headers.get("location")).toMatch(/done=bad-id$/);
  });
});

describe("webhook concierge branch", () => {
  const session = (id: string, extra: Record<string, unknown> = {}) => ({
    id: `cs_${id}`, mode: "payment", payment_status: "paid", amount_total: 1500, currency: "usd",
    payment_intent: `pi_${id}`, metadata: { kind: "concierge", request_id: id }, ...extra,
  }) as never;
  async function pending() {
    const input = { venue: "Mingles", visitDate: visit(), timeWindow: "dinner (19-21)" as const, partySize: 2, note: null, email: "g@example.com" };
    const { id } = await createRequest(d1 as never, input, nowS() - 60);
    await attachSession(d1 as never, id, `cs_${id}`);
    return id;
  }
  it("routes only concierge sessions", () => {
    expect(isConciergeSession({ metadata: { kind: "concierge" } } as never)).toBe(true);
    expect(isConciergeSession({ metadata: { clerk_user_id: "a" } } as never)).toBe(false);
  });
  it("marks the row paid once and mails once on Stripe retries", async () => {
    const id = await pending();
    expect(await handleConciergeCheckout(session(id))).toEqual({ paid: true });
    expect(await handleConciergeCheckout(session(id))).toEqual({ paid: false });
    expect(rows()[0]).toMatchObject({ status: "paid", payment_intent: `pi_${id}` });
    expect(m.mail).toHaveBeenCalledTimes(1);
  });
  it.each([
    ["unpaid", { payment_status: "unpaid" }], ["a wrong amount", { amount_total: 100 }],
    ["a wrong currency", { currency: "eur" }], ["an adaptive-pricing KRW total", { currency: "krw", amount_total: 20000 }], ["subscription mode", { mode: "subscription" }],
  ])("ignores %s", async (_label, extra) => {
    const id = await pending();
    expect(await handleConciergeCheckout(session(id, extra))).toEqual({ paid: false });
    expect(rows()[0].status).toBe("pending_payment");
  });
  it("throws without a database so Stripe retries", async () => {
    const id = await pending();
    delete (globalThis as Record<symbol, unknown>)[CTX];
    await expect(handleConciergeCheckout(session(id))).rejects.toThrow();
  });
});

describe("concierge-tick sweepFailures", () => {
  it("counts failed refunds only from a 200 sweep JSON", async () => {
    const { sweepFailures } = await import("../../scripts/concierge-tick.mjs");
    expect(sweepFailures(200, '{"due":2,"refunded":1,"failed":1}')).toBe(1);
    expect(sweepFailures(200, '{"due":0,"refunded":0,"failed":0}')).toBe(0);
    expect(sweepFailures(429, '{"failed":3}')).toBe(0);
    expect(sweepFailures(200, "not json")).toBe(0);
  });
});
