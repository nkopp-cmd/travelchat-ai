// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";
import fc from "fast-check";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { D1Sqlite } from "../helpers/d1-sqlite";

vi.mock("@/lib/concierge/mail", () => ({ sendConciergeMail: vi.fn(async () => undefined), conciergeStatusUrl: (t: string) => `https://www.localley.io/seoul/reservations/status?t=${t}` }));

import { refundDue, type ConciergeInput } from "@/lib/concierge/request";
import {
  attachSession, confirmRequest, createRequest, dueForRefund, findByToken, isStatusToken, listRecent, markPaid, markRefunded,
  type ConciergeDb,
} from "@/lib/concierge/store";
import { refundAndMail } from "@/lib/concierge/refund";
import { sendConciergeMail } from "@/lib/concierge/mail";

const M0053 = readFileSync(path.resolve(__dirname, "../../migrations/app-preview/0053_reservation_requests.sql"), "utf8");
const INPUT: ConciergeInput = { venue: "Mingles", visitDate: "2026-12-20", timeWindow: "dinner (19-21)", partySize: 2, note: null, email: "guest@example.com" };
const T0 = 1_800_000_000;
let d1: D1Sqlite;
let db: ConciergeDb;

beforeEach(() => {
  d1 = new D1Sqlite();
  d1.sqlite.exec(M0053);
  db = d1 as unknown as ConciergeDb;
  vi.mocked(sendConciergeMail).mockClear();
});

async function paidRow(paidAt = T0) {
  const { id, token } = await createRequest(db, INPUT, paidAt - 60);
  await attachSession(db, id, `cs_${id}`);
  const row = await markPaid(db, { id, sessionId: `cs_${id}`, paymentIntent: `pi_${id}`, now: paidAt });
  return { id, token, row };
}

describe("migration 0053", () => {
  it("is additive and rejects bad rows", () => {
    expect(M0053.replace(/--[^\n]*/g, "")).not.toMatch(/\b(DROP|ALTER|DELETE|UPDATE)\b/i);
    const bad = "INSERT INTO reservation_requests (id, status_token, email, venue, visit_date, time_window, party_size, status, amount_cents, currency, created_at) VALUES ('00000000-0000-4000-8000-000000000000', '0000000000000000000000000000000000000000000000000000000000000000', 'a@b.co', 'Mi', '2026-12-20', 'lunch (11-14)', ?, ?, 1500, 'usd', 1)";
    expect(() => d1.sqlite.prepare(bad).run(0, "paid")).toThrow();
    expect(() => d1.sqlite.prepare(bad).run(2, "resold")).toThrow();
  });
});

describe("concierge store", () => {
  it("creates a pending row with a 64-hex status token", async () => {
    const { id, token } = await createRequest(db, INPUT, T0);
    expect(isStatusToken(token)).toBe(true);
    const row = await findByToken(db, token);
    expect(row).toMatchObject({ id, status: "pending_payment", amount_cents: 1500, currency: "usd", email: "guest@example.com" });
    expect(await listRecent(db)).toEqual([]); // pending rows stay off the admin list
  });

  it("markPaid counts once (webhook retries) and refuses a different session id", async () => {
    const { id } = await createRequest(db, INPUT, T0);
    await attachSession(db, id, "cs_real");
    expect(await markPaid(db, { id, sessionId: "cs_other", paymentIntent: "pi_x", now: T0 })).toBeNull();
    expect(await markPaid(db, { id, sessionId: "cs_real", paymentIntent: "pi_1", now: T0 })).toMatchObject({ status: "paid", paid_at: T0 });
    expect(await markPaid(db, { id, sessionId: "cs_real", paymentIntent: "pi_1", now: T0 + 5 })).toBeNull();
  });

  it("markPaid works when the session attach write failed", async () => {
    const { id } = await createRequest(db, INPUT, T0);
    expect(await markPaid(db, { id, sessionId: "cs_late", paymentIntent: "pi_1", now: T0 })).toMatchObject({ stripe_session_id: "cs_late" });
  });

  it("confirm and refund race: exactly one wins", async () => {
    const { id } = await paidRow();
    expect(await confirmRequest(db, id, "19:00, table for 2", T0 + 100)).toMatchObject({ status: "confirmed" });
    expect(await markRefunded(db, id, T0 + 200)).toBeNull();
    const b = await paidRow();
    expect(await markRefunded(db, b.id, T0 + 100)).toMatchObject({ status: "refunded" });
    expect(await confirmRequest(db, b.id, "late", T0 + 200)).toBeNull();
  });

  it("property: dueForRefund returns exactly the rows refundDue accepts", async () => {
    await fc.assert(fc.asyncProperty(
      fc.array(fc.record({ status: fc.constantFrom("pending_payment", "paid", "confirmed", "refunded"), age: fc.integer({ min: 0, max: 400_000 }) }), { maxLength: 8 }),
      async (rows) => {
        d1.sqlite.exec("DELETE FROM reservation_requests");
        const now = T0 + 500_000;
        for (const [i, r] of rows.entries()) {
          d1.sqlite.prepare(`INSERT INTO reservation_requests (id, status_token, email, venue, visit_date, time_window, party_size, status, amount_cents, currency, created_at, paid_at, confirmed_at)
            VALUES (?, ?, 'a@b.co', 'Mingles', '2026-12-20', 'lunch (11-14)', 2, ?, 1500, 'usd', ?, ?, ?)`)
            .run(`${String(i).padStart(8, "0")}-0000-4000-8000-000000000000`, String(i).padStart(64, "0"), r.status, now - r.age - 10, r.status === "pending_payment" ? null : now - r.age, r.status === "confirmed" ? now : null);
        }
        const due = (await dueForRefund(db, now, 100)).map((r) => r.id).sort();
        const all = d1.sqlite.prepare("SELECT * FROM reservation_requests").all() as { id: string; status: string; paid_at: number | null; confirmed_at: number | null }[];
        expect(due).toEqual(all.filter((r) => refundDue(r, now)).map((r) => r.id).sort());
      }), { numRuns: 60 });
  });
});

describe("refundAndMail", () => {
  const stripeOk = () => ({ checkout: {} as never, refunds: { create: vi.fn(async () => ({ id: "re_1" })) } });

  it("refunds a paid row once, with an idempotency key, and mails the guest", async () => {
    const { id } = await paidRow();
    const stripe = stripeOk();
    expect(await refundAndMail(db, stripe as never, { id }, T0 + REFUND)).toBe("refunded");
    expect(await refundAndMail(db, stripe as never, { id }, T0 + REFUND + 1)).toBe("skipped");
    expect(stripe.refunds.create).toHaveBeenCalledTimes(1);
    expect(stripe.refunds.create).toHaveBeenCalledWith(expect.objectContaining({ payment_intent: `pi_${id}` }), { idempotencyKey: `concierge-refund-${id}` });
    expect(sendConciergeMail).toHaveBeenCalledWith("refunded", expect.objectContaining({ id }));
  });

  it("releases the claim when Stripe fails, so the next sweep retries", async () => {
    const { id, token } = await paidRow();
    const stripe = { checkout: {} as never, refunds: { create: vi.fn(async () => { throw new Error("stripe down"); }) } };
    expect(await refundAndMail(db, stripe as never, { id }, T0 + REFUND)).toBe("failed");
    expect(await findByToken(db, token)).toMatchObject({ status: "paid", refunded_at: null });
    expect(sendConciergeMail).not.toHaveBeenCalled();
  });

  it("treats charge_already_refunded as done (refunded by hand in the dashboard)", async () => {
    const { id, token } = await paidRow();
    const err = Object.assign(new Error("already refunded"), { code: "charge_already_refunded" });
    const stripe = { checkout: {} as never, refunds: { create: vi.fn(async () => { throw err; }) } };
    expect(await refundAndMail(db, stripe as never, { id }, T0 + REFUND)).toBe("refunded");
    expect(await findByToken(db, token)).toMatchObject({ status: "refunded" });
    expect(sendConciergeMail).toHaveBeenCalledWith("refunded", expect.objectContaining({ id }));
  });

  it("never refunds a confirmed row", async () => {
    const { id } = await paidRow();
    await confirmRequest(db, id, "ok", T0 + 10);
    const stripe = stripeOk();
    expect(await refundAndMail(db, stripe as never, { id }, T0 + REFUND)).toBe("skipped");
    expect(stripe.refunds.create).not.toHaveBeenCalled();
  });
});

const REFUND = 48 * 3600;
