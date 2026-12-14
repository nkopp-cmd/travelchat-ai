// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";
import fc from "fast-check";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { D1Sqlite } from "../helpers/d1-sqlite";
import type { InvoiceDb } from "@/lib/billing/invoices";
import { RECONCILE_MAX_INVOICES, RECONCILE_WINDOW_DAYS, reconcilePaidInvoices, type ReconcileDeps } from "@/lib/billing/reconcile";
import { CRON_ROUTES, runScheduledRoute } from "@/cloudflare/opennext/cron-routes";

const M0054 = readFileSync(path.resolve(__dirname, "../../migrations/app-preview/0054_billing_invoices.sql"), "utf8");
const NOW = 1_800_000_000;
type Inv = Awaited<ReturnType<ReconcileDeps["listPaidInvoices"]>>["data"][number];
const inv = (n: number, over: Record<string, unknown> = {}) => ({
  id: `in_${n}`, status: "paid", amount_paid: 900, currency: "usd", livemode: true, customer: `cus_${n % 3}`,
  status_transitions: { paid_at: NOW - 3600 }, created: NOW - 3600,
  parent: { subscription_details: { subscription: `sub_${n}`, metadata: { clerk_user_id: `user_${n}` } } }, ...over,
}) as unknown as Inv;

let d1: D1Sqlite;
beforeEach(() => { d1 = new D1Sqlite(); d1.sqlite.exec(M0054); });
const count = () => (d1.sqlite.prepare("SELECT COUNT(*) AS n FROM billing_invoices").get() as { n: number }).n;
const deps = (list: Inv[], over: Partial<ReconcileDeps> = {}): ReconcileDeps => ({
  listPaidInvoices: vi.fn(async () => ({ data: list, has_more: false })),
  ownerForCustomer: vi.fn(async (c: string) => `owner_${c}`),
  db: d1 as unknown as InvoiceDb, nowSec: NOW, ...over,
});

describe("reconcilePaidInvoices (Push OD6)", () => {
  it("backfills missing rows and is idempotent with the webhook and with itself", async () => {
    d1.sqlite.prepare(`INSERT INTO billing_invoices (id, owner_id, subscription_id, amount_paid, currency, livemode, paid_at, recorded_at)
      VALUES ('in_1','user_1','sub_1',900,'usd',1,?,?)`).run(NOW - 3600, NOW - 3600);
    const list = [inv(1), inv(2), inv(3)];
    const first = await reconcilePaidInvoices(deps(list));
    expect(first).toEqual({ listed: 3, written: 3, skipped: 0, failed: 0, hasMore: false });
    expect(count()).toBe(3);
    await reconcilePaidInvoices(deps(list));
    expect(count()).toBe(3);
  });

  it("asks Stripe once, for the last 35 days and at most 100 invoices", async () => {
    const d = deps([]);
    await reconcilePaidInvoices(d);
    expect(d.listPaidInvoices).toHaveBeenCalledTimes(1);
    expect(d.listPaidInvoices).toHaveBeenCalledWith(NOW - RECONCILE_WINDOW_DAYS * 86_400, RECONCILE_MAX_INVOICES);
  });

  it("never handles more than the cap even if the list returns more", async () => {
    const list = Array.from({ length: 250 }, (_, i) => inv(i));
    const result = await reconcilePaidInvoices(deps(list));
    expect(result.listed).toBe(RECONCILE_MAX_INVOICES);
    expect(count()).toBe(RECONCILE_MAX_INVOICES);
    expect(result.hasMore).toBe(true);
  });

  it("reports Stripe's has_more so a full page is visible in the log", async () => {
    const d = deps([inv(1)], { listPaidInvoices: vi.fn(async () => ({ data: [inv(1)], has_more: true })) });
    expect((await reconcilePaidInvoices(d)).hasMore).toBe(true);
  });

  it("covers a late card-retry payment: the window is at least 35 days", () => {
    expect(RECONCILE_WINDOW_DAYS).toBeGreaterThanOrEqual(35);
  });

  it("falls back to one owner lookup per customer and skips what it cannot bind", async () => {
    const noMeta = (n: number) => inv(n, { parent: { subscription_details: { subscription: `sub_${n}` } } });
    const d = deps([noMeta(3), noMeta(6), noMeta(1), inv(9, { parent: null }), inv(10, { status: "open" })],
      { ownerForCustomer: vi.fn(async (c: string) => (c === "cus_1" ? null : `owner_${c}`)) });
    const result = await reconcilePaidInvoices(d);
    expect(result).toEqual({ listed: 5, written: 2, skipped: 3, failed: 0, hasMore: false });
    expect(d.ownerForCustomer).toHaveBeenCalledTimes(2); // cus_0 once (in_3, in_6), cus_1 once
  });

  it("counts a failed owner lookup as failed (route answers 500), never throws", async () => {
    const d = deps([inv(4, { parent: { subscription_details: { subscription: "sub_4" } } })],
      { ownerForCustomer: async () => { throw new Error("down"); } });
    await expect(reconcilePaidInvoices(d)).resolves.toEqual({ listed: 1, written: 0, skipped: 0, failed: 1, hasMore: false });
  });

  it("counts a missing DB as failed (logged, no throw)", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await reconcilePaidInvoices(deps([inv(1)], { db: null }));
    expect(result.failed).toBe(1);
    error.mockRestore();
  });

  it("property: one run calls Stripe once, writes <= cap rows, and a second run adds nothing", async () => {
    await fc.assert(fc.asyncProperty(fc.integer({ min: 0, max: 300 }), async (n) => {
      d1 = new D1Sqlite(); d1.sqlite.exec(M0054);
      const list = Array.from({ length: n }, (_, i) => inv(i));
      const d = deps(list);
      const r = await reconcilePaidInvoices(d);
      expect(d.listPaidInvoices).toHaveBeenCalledTimes(1);
      expect(r.written).toBeLessThanOrEqual(RECONCILE_MAX_INVOICES);
      const after = count();
      await reconcilePaidInvoices(deps(list));
      expect(count()).toBe(after);
    }), { numRuns: 25 });
  });
});

describe("daily cron wiring (Push OD6)", () => {
  it("adds no new Cron Trigger: the reconcile rides the existing 03:00 run once", async () => {
    expect(Object.keys(CRON_ROUTES)).toHaveLength(4);
    const self = { fetch: vi.fn(async () => new Response("{}", { status: 200 })) };
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    await runScheduledRoute({ cron: "0 3 * * *", scheduledTime: 0 }, { CRON_SECRET: "s", WORKER_SELF_REFERENCE: self });
    const urls = self.fetch.mock.calls.map((c) => String((c as unknown[])[0]));
    expect(urls.filter((u) => u.endsWith("/api/cron/billing-reconcile"))).toHaveLength(1);
    await runScheduledRoute({ cron: "0 4 * * *", scheduledTime: 0 }, { CRON_SECRET: "s", WORKER_SELF_REFERENCE: self });
    expect(self.fetch.mock.calls.map((c) => String((c as unknown[])[0])).filter((u) => u.includes("billing-reconcile"))).toHaveLength(1);
    log.mockRestore();
  });

  it("the route is public to middleware only as a CRON_SECRET route", () => {
    const mw = readFileSync(path.resolve(__dirname, "../../middleware.ts"), "utf8");
    expect(mw).toContain("'/api/cron/billing-reconcile',  // Cron; route enforces CRON_SECRET");
    const route = readFileSync(path.resolve(__dirname, "../../app/api/cron/billing-reconcile/route.ts"), "utf8");
    expect(route).toContain("isCronRequestAuthorized(req)");
  });
});
