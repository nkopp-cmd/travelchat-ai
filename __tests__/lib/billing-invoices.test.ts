// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";
import fc from "fast-check";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { D1Sqlite } from "../helpers/d1-sqlite";
import { paidInvoiceRow, recordPaidInvoice, type InvoiceDb } from "@/lib/billing/invoices";

const M0054 = readFileSync(path.resolve(__dirname, "../../migrations/app-preview/0054_billing_invoices.sql"), "utf8");
const invoice = (over: Record<string, unknown> = {}) => ({
  id: "in_od4", status: "paid", amount_paid: 900, currency: "USD", livemode: true,
  status_transitions: { paid_at: 1_800_000_000 }, created: 1_799_999_000, ...over,
}) as Parameters<typeof paidInvoiceRow>[0];

let d1: D1Sqlite;
beforeEach(() => { d1 = new D1Sqlite(); d1.sqlite.exec(M0054); });
const rows = () => d1.sqlite.prepare("SELECT * FROM billing_invoices ORDER BY id").all() as Record<string, unknown>[];

describe("migration 0054 (Push OD4)", () => {
  it("is additive only and names its rollback", () => {
    expect(M0054.replace(/--[^\n]*/g, "")).not.toMatch(/\b(DROP|ALTER|DELETE|UPDATE)\b/i);
    expect(M0054).toContain("Rollback: DROP TABLE billing_invoices");
    expect(() => d1.sqlite.exec(M0054)).not.toThrow(); // IF NOT EXISTS: a second apply is a no-op
  });
});

describe("paidInvoiceRow", () => {
  it("maps a paid invoice to the stored row (currency lower case, paid_at from status_transitions)", () => {
    expect(paidInvoiceRow(invoice(), "user_od4", "sub_od4")).toEqual({
      id: "in_od4", ownerId: "user_od4", subscriptionId: "sub_od4", amountPaid: 900, currency: "usd", livemode: 1, paidAt: 1_800_000_000,
    });
    expect(paidInvoiceRow(invoice({ status_transitions: { paid_at: null } }), "u", null)?.paidAt).toBe(1_799_999_000);
  });
  it.each([
    ["an open invoice", { status: "open" }], ["a non-invoice id", { id: "cs_x" }], ["a negative amount", { amount_paid: -1 }],
    ["a fractional amount", { amount_paid: 1.5 }], ["a bad currency", { currency: "dollars" }],
  ])("refuses %s", (_name, over) => expect(paidInvoiceRow(invoice(over), "user_od4", null)).toBeNull());
  it("refuses an empty owner", () => expect(paidInvoiceRow(invoice(), "", null)).toBeNull());
});

describe("recordPaidInvoice", () => {
  it("keeps one row for invoice.paid + invoice.payment_succeeded + retries", async () => {
    const db = d1 as unknown as InvoiceDb;
    const row = paidInvoiceRow(invoice(), "user_od4", "sub_od4");
    for (let i = 0; i < 3; i++) expect(await recordPaidInvoice(db, row, 1_800_000_100 + i)).toBe(true);
    expect(rows()).toEqual([{ id: "in_od4", owner_id: "user_od4", subscription_id: "sub_od4", amount_paid: 900, currency: "usd", livemode: 1, paid_at: 1_800_000_000, recorded_at: 1_800_000_100 }]);
  });
  it("never throws: no database, a missing table or a refused row only log", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const row = paidInvoiceRow(invoice(), "user_od4", null);
    const failed: InvoiceDb = { prepare: () => ({ bind() { return this; }, run: async () => ({ success: false }) }) };
    expect(await recordPaidInvoice(failed, row)).toBe(false);
    expect(await recordPaidInvoice(null, row)).toBe(false);
    expect(await recordPaidInvoice(new D1Sqlite() as unknown as InvoiceDb, row)).toBe(false);
    expect(await recordPaidInvoice(d1 as unknown as InvoiceDb, null)).toBe(false);
    expect(log.mock.calls.flat().join(" ")).not.toMatch(/user_od4|@/);
    log.mockRestore();
  });
  it("property: stored revenue equals the sum of distinct paid invoices, never negative", async () => {
    await fc.assert(fc.asyncProperty(fc.array(fc.record({
      n: fc.integer({ min: 1, max: 8 }), amount: fc.integer({ min: -50, max: 50_000 }), status: fc.constantFrom("paid", "open", "void"),
    }), { maxLength: 25 }), async (events) => {
      const local = new D1Sqlite(); local.sqlite.exec(M0054);
      const expected = new Map<string, number>();
      for (const e of events) {
        const id = `in_${e.n}`;
        const ok = await recordPaidInvoice(local as unknown as InvoiceDb, paidInvoiceRow(invoice({ id, amount_paid: e.amount, status: e.status }), "u", null), 1);
        if (e.status === "paid" && e.amount >= 0 && !expected.has(id)) expected.set(id, e.amount);
        expect(ok).toBe(e.status === "paid" && e.amount >= 0);
      }
      const sum = (local.sqlite.prepare("SELECT COALESCE(SUM(amount_paid), 0) AS s FROM billing_invoices").get() as { s: number }).s;
      expect(sum).toBe([...expected.values()].reduce((a, b) => a + b, 0));
      expect(sum).toBeGreaterThanOrEqual(0);
    }), { numRuns: 150 });
  });
});
