// @vitest-environment node
// Push PE2: a guide earning becomes at most one Stripe transfer. Cents = round(gross x 100) > 0, the idempotency key
// is stable for the same earning and amount, and differs for another earning or another amount.
import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock("@/lib/stripe", () => ({ stripe: { transfers: { create: mocks.create } } }));
import { earningTransfer } from "@/lib/payout-transfer";
import { createTransfer } from "@/lib/stripe-connect";

const id = fc.uuid();
const gross = fc.integer({ min: -100_000, max: 10_000_000 }).map((c) => c / 100);

describe("earningTransfer", () => {
  it("pays round(gross x 100) cents, never zero or negative, never a bad value", () => {
    fc.assert(fc.property(id, gross, (i, g) => {
      const t = earningTransfer({ id: i, gross_amount: g });
      const cents = Math.round(g * 100);
      if (cents <= 0) {
        expect(t).toBeNull();
      } else {
        expect(t?.amountCents).toBe(cents);
        expect(Number.isInteger(t?.amountCents)).toBe(true);
        expect(Math.abs((t!.amountCents / 100) - g)).toBeLessThanOrEqual(0.005 + 1e-9);
      }
    }));
    for (const bad of [Number.NaN, Infinity, null, "x"]) expect(earningTransfer({ id: "e1", gross_amount: bad as never })).toBeNull();
    expect(earningTransfer({ id: "", gross_amount: 5 })).toBeNull();
  });

  it("gives the same key for the same earning and amount and a new key otherwise", () => {
    fc.assert(fc.property(id, id, gross, gross, (a, b, g, h) => {
      const x = earningTransfer({ id: a, gross_amount: g }), y = earningTransfer({ id: a, gross_amount: g });
      expect(x).toEqual(y);
      const other = earningTransfer({ id: b, gross_amount: h });
      if (x && other && (a !== b || x.amountCents !== other.amountCents)) expect(other.idempotencyKey).not.toBe(x.idempotencyKey);
    }));
  });
});

describe("createTransfer", () => {
  it("sends the idempotency key to Stripe", async () => {
    mocks.create.mockResolvedValue({ id: "tr_1", amount: 1234 });
    const t = earningTransfer({ id: "e1", gross_amount: 12.34 })!;
    await expect(createTransfer("acct_1", t.amountCents, "d", { earning_id: "e1" }, t.idempotencyKey)).resolves.toEqual({ id: "tr_1", amount: 1234 });
    expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ amount: 1234, destination: "acct_1" }), { idempotencyKey: "localley-guide-earning-e1-1234" });
  });
});
