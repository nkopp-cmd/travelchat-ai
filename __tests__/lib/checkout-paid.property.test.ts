// @vitest-environment node
// Push QJ3: the paying number (checkout_paid) must not grow from Stripe webhook retries.
// Invariants, for any delivery sequence (duplicates, reorder, retries on later days):
//   1. funnel checkout_paid total == number of distinct sessions whose payment_status counts as paid;
//   2. one receipt row per counted session, none for an "unpaid" session;
//   3. every delivery after the first one of a session answers "duplicate".
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createAuthTestDatabase } from "../helpers/d1-sqlite";
import { checkoutSessionCountsAsPaid } from "@/lib/checkout-paid";
import { recordCheckoutPaid, type SpotEventDatabase } from "@/lib/spot-event-store";

const STATUSES = ["paid", "no_payment_required", "unpaid"] as const;
const session = fc.record({
    id: fc.stringMatching(/^cs_(test|live)_[A-Za-z0-9]{1,24}$/),
    payment_status: fc.constantFrom(...STATUSES),
});
const sessions = fc.uniqueArray(session, { minLength: 1, maxLength: 8, selector: (s) => s.id });
const plan = sessions.chain((list) => fc.record({
    list: fc.constant(list),
    // each delivery: which session, and how many days after 2026-12-01 Stripe sent it
    deliveries: fc.array(fc.record({ index: fc.nat(list.length - 1), dayOffset: fc.nat(3) }), { minLength: 1, maxLength: 30 }),
}));

describe("checkout_paid counts once per paid session", () => {
    it("unpaid never counts; paid and trial (no_payment_required) count", () => {
        expect(checkoutSessionCountsAsPaid({ payment_status: "unpaid" })).toBe(false);
        expect(checkoutSessionCountsAsPaid({ payment_status: "paid" })).toBe(true);
        expect(checkoutSessionCountsAsPaid({ payment_status: "no_payment_required" })).toBe(true);
    });

    it("any webhook delivery sequence counts each paid session exactly once", async () => {
        await fc.assert(
            fc.asyncProperty(plan, async ({ list, deliveries }) => {
                const db = createAuthTestDatabase();
                const store = db as unknown as SpotEventDatabase;
                const seen = new Set<string>();
                for (const { index, dayOffset } of deliveries) {
                    const s = list[index];
                    if (!checkoutSessionCountsAsPaid(s)) continue; // the route skips it
                    const result = await recordCheckoutPaid(s.id, "pricing", store, new Date(Date.UTC(2026, 11, 1 + dayOffset, 8)));
                    expect(result).toBe(seen.has(s.id) ? "duplicate" : "stored");
                    seen.add(s.id);
                }
                const delivered = new Set(deliveries.map((d) => list[d.index]));
                const expected = [...delivered].filter((s) => s.payment_status !== "unpaid").map((s) => s.id).sort();
                const total = db.sqlite.prepare("SELECT COALESCE(SUM(count), 0) AS n FROM funnel_events_daily WHERE step = 'checkout_paid'").get() as { n: number };
                const receipts = db.sqlite.prepare("SELECT session_id FROM stripe_funnel_receipts ORDER BY session_id").all() as { session_id: string }[];
                expect(total.n).toBe(expected.length);
                expect(receipts.map((r) => r.session_id)).toEqual(expected);
            }),
            { numRuns: 60 },
        );
    });
});
