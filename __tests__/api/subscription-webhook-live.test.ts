import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import fc from "fast-check";
const m = vi.hoisted(() => ({ verify: vi.fn(), insert: vi.fn(), update: vi.fn(), write: vi.fn(), retrieve: vi.fn(), tier: vi.fn(), eq: vi.fn(), owner: vi.fn(), source: vi.fn(), previous: vi.fn(), mail: vi.fn(), funnel: vi.fn() }));
vi.mock("@/lib/stripe", () => ({ stripe: { subscriptions: { retrieve: m.retrieve } }, constructWebhookEvent: m.verify, getTierFromPriceId: m.tier }));
vi.mock("@/lib/subscription-mail", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/subscription-mail")>()), sendSubscriptionMail: m.mail,
}));
vi.mock("@/lib/spot-event-store", () => ({ recordCheckoutPaid: m.funnel }));
vi.mock("@/lib/cache", () => ({ invalidateUserCache: vi.fn() }));
vi.mock("@/lib/supabase", () => ({ createSupabaseAdmin: m.source }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "stripe-signature": "signature" }) }));
let post: typeof import("@/app/api/subscription/webhook/route").POST;
const event = (type: string, object: unknown) => ({ id: "evt_offline", type, livemode: true, data: { object } });
const sub = { id: "sub_owned", customer: "cus_owned", metadata: { clerk_user_id: "a" }, status: "active", cancel_at_period_end: false, items: { data: [{ price: { id: "price_pro", recurring: { interval: "month" } }, current_period_start: 1770000000, current_period_end: 1772400000 }] } };
const bound = { stripe_customer_id: "cus_owned", stripe_subscription_id: "sub_owned", tier: "pro", status: "active" };
const request = () => new NextRequest("https://www.localley.io/api/subscription/webhook", { method: "POST", body: "raw-signed-body" });
beforeEach(async () => {
  vi.resetAllMocks(); vi.resetModules(); vi.stubEnv("STRIPE_WEBHOOK_SECRET", "whsec_offline");
  const q = { select: () => q, single: m.write, is: () => q, eq: (key: string, value: string) => { m.eq(key, value); return q; }, then: (resolve: (value: unknown) => unknown) => Promise.resolve(m.write()).then(resolve) };
  const selected: Record<string, unknown> = { eq: (key: string, value: string) => { m.eq(key, value); return selected; }, limit: m.owner, maybeSingle: m.previous };
  m.source.mockReturnValue({ from: () => ({ select: () => selected, insert: m.insert, update: (data: unknown) => { m.update(data); return q; } }) });
  m.owner.mockResolvedValue({ data: [{ clerk_user_id: "a" }], error: null }); m.insert.mockResolvedValue({ error: null }); m.write.mockReturnValue({ error: null }); m.retrieve.mockResolvedValue(sub); m.tier.mockReturnValue("pro");
  m.previous.mockResolvedValue({ data: null, error: null }); m.mail.mockResolvedValue({ sent: true, emailId: "msg" });
  post = (await import("@/app/api/subscription/webhook/route")).POST;
});
afterEach(() => vi.unstubAllEnvs());
describe("live subscription webhook compatibility", () => {
  // Push BW3: paying_30d's partner number. One paid step per completed checkout, none for renewals or plan updates.
  it("records exactly one checkout_paid (source stripe) for a completed checkout", async () => {
    m.verify.mockResolvedValue(event("checkout.session.completed", { id: "cs_live_1", metadata: { clerk_user_id: "a" }, customer: "cus_owned", subscription: "sub_owned" }));
    expect((await post(request())).status).toBe(200);
    expect(m.funnel.mock.calls).toEqual([["cs_live_1", "stripe"]]);
  });
  it.each([["pricing", "pricing"], ["preview", "preview"], ["other", "other"], ["home", "stripe"], [undefined, "stripe"]])("Push BX1: metadata funnel_source %s records checkout_paid source %s", async (stored, source) => {
    m.verify.mockResolvedValue(event("checkout.session.completed", { id: "cs_live_1", metadata: { clerk_user_id: "a", ...(stored ? { funnel_source: stored } : {}) }, customer: "cus_owned", subscription: "sub_owned" }));
    expect((await post(request())).status).toBe(200);
    expect(m.funnel.mock.calls).toEqual([["cs_live_1", source]]);
  });
  it.each(["customer.subscription.created", "customer.subscription.updated", "customer.subscription.deleted", "invoice.paid", "invoice.payment_succeeded", "invoice.payment_failed"])("records no funnel step for %s", async type => {
    m.previous.mockResolvedValue({ data: bound, error: null });
    m.verify.mockResolvedValue(event(type, type.startsWith("invoice") ? { customer: "cus_owned", subscription: "sub_owned" } : sub));
    expect((await post(request())).status).toBe(200); expect(m.funnel).not.toHaveBeenCalled();
  });
  it("records no paid step when the signature fails", async () => {
    m.verify.mockResolvedValue(null); expect((await post(request())).status).toBe(400); expect(m.funnel).not.toHaveBeenCalled();
  });
  it("awaits signature verification before touching Source", async () => {
    m.verify.mockResolvedValue(null); expect((await post(request())).status).toBe(400); expect(m.source).not.toHaveBeenCalled();
  });
  it("uses current item-level period fields", async () => {
    m.verify.mockResolvedValue(event("customer.subscription.updated", sub)); expect((await post(request())).status).toBe(200);
    expect(m.insert.mock.calls[0][0]).toMatchObject({ tier: "pro", current_period_start: new Date(1770000000000).toISOString(), current_period_end: new Date(1772400000000).toISOString() });
  });
  it("keeps legacy period fields when present", async () => {
    m.retrieve.mockResolvedValue({ ...sub, current_period_start: 100, current_period_end: 200 });
    m.verify.mockResolvedValue(event("customer.subscription.created", { ...sub, current_period_start: 100, current_period_end: 200 }));
    expect((await post(request())).status).toBe(200); expect(m.insert.mock.calls[0][0].current_period_end).toBe(new Date(200000).toISOString());
  });
  it.each(["invoice.paid", "invoice.payment_succeeded", "invoice.payment_failed"])("handles current invoice parent references for %s", async type => {
    m.previous.mockResolvedValue({ data: bound, error: null });
    m.verify.mockResolvedValue(event(type, { customer: "cus_owned", parent: { subscription_details: { subscription: "sub_owned" } } }));
    expect((await post(request())).status).toBe(200); expect(m.retrieve).toHaveBeenCalledWith("sub_owned");
    expect(m.eq).toHaveBeenCalledWith("clerk_user_id", "a");
    if (type === "invoice.payment_failed") expect(m.eq).toHaveBeenCalledWith("stripe_subscription_id", "sub_owned");
    else expect(m.update.mock.calls[0][0]).toMatchObject({ stripe_subscription_id: "sub_owned", stripe_customer_id: "cus_owned" });
  });
  it("reconciles an old failed invoice to current active status", async () => {
    m.previous.mockResolvedValue({ data: bound, error: null });
    m.verify.mockResolvedValue(event("invoice.payment_failed", { customer: "cus_owned", subscription: "sub_owned" }));
    expect((await post(request())).status).toBe(200); expect(m.update.mock.calls[0][0].status).toBe("active");
  });
  it("uses canonical subscription state instead of an old paid snapshot", async () => {
    m.previous.mockResolvedValue({ data: bound, error: null });
    m.retrieve.mockResolvedValue({ ...sub, status: "canceled" });
    m.verify.mockResolvedValue(event("customer.subscription.updated", sub));
    expect((await post(request())).status).toBe(200); expect(m.insert).not.toHaveBeenCalled();
    expect(m.update.mock.calls[0][0].status).toBe("canceled");
  });
  it("recovers absent metadata through one exact stored customer association", async () => {
    m.retrieve.mockResolvedValue({ ...sub, metadata: {} });
    m.verify.mockResolvedValue(event("customer.subscription.updated", { ...sub, metadata: {} }));
    expect((await post(request())).status).toBe(200);
    expect(m.eq).toHaveBeenCalledWith("stripe_customer_id", "cus_owned");
    expect(m.owner).toHaveBeenCalledWith(2); expect(m.insert.mock.calls[0][0].clerk_user_id).toBe("a");
  });
  it("refuses ambiguous customer associations without an email lookup or entitlement write", async () => {
    m.retrieve.mockResolvedValue({ ...sub, metadata: {} }); m.owner.mockResolvedValue({ data: [{ clerk_user_id: "a" }, { clerk_user_id: "b" }], error: null });
    m.verify.mockResolvedValue(event("customer.subscription.updated", sub));
    expect((await post(request())).status).toBe(500); expect(m.insert).not.toHaveBeenCalled();
  });
  it("leaves an unknown customer unclaimed", async () => {
    m.retrieve.mockResolvedValue({ ...sub, metadata: {} }); m.owner.mockResolvedValue({ data: [], error: null });
    m.verify.mockResolvedValue(event("customer.subscription.updated", sub));
    expect((await post(request())).status).toBe(200); expect(m.insert).not.toHaveBeenCalled();
  });
  it.each(["incomplete", "incomplete_expired", "paused"])("maps non-serving Stripe status %s to a supported inactive state", async status => {
    m.retrieve.mockResolvedValue({ ...sub, status }); m.verify.mockResolvedValue(event("customer.subscription.updated", sub));
    expect((await post(request())).status).toBe(200); expect(m.insert.mock.calls[0][0].status).toBe("canceled");
  });
  it("does not promote payment status from a checkout completion alone", async () => {
    m.verify.mockResolvedValue(event("checkout.session.completed", { id: "cs_live_1", metadata: { clerk_user_id: "a" }, customer: "cus_owned", subscription: "sub_owned" }));
    expect((await post(request())).status).toBe(200); expect(m.insert).not.toHaveBeenCalled(); expect(m.update).not.toHaveBeenCalled();
  });
  it("restricts a deletion to its exact subscription", async () => {
    m.previous.mockResolvedValue({ data: bound, error: null });
    m.verify.mockResolvedValue(event("customer.subscription.deleted", sub)); expect((await post(request())).status).toBe(200);
    expect(m.insert).not.toHaveBeenCalled(); expect(m.eq).toHaveBeenCalledWith("stripe_subscription_id", "sub_owned");
  });
  it.each(["checkout.session.completed", "customer.subscription.updated", "customer.subscription.deleted", "invoice.payment_succeeded", "invoice.payment_failed"])("returns500 on a %s database failure", async type => {
    m.previous.mockResolvedValue({ data: bound, error: null });
    m.insert.mockResolvedValue({ error: { message: "offline" } }); m.write.mockReturnValue({ error: { message: "offline" } });
    const object = type.startsWith("invoice") ? { customer: "cus_owned", subscription: "sub_owned" } : type.startsWith("checkout") ? { payment_status: "paid", metadata: { clerk_user_id: "a" }, customer: "cus_owned", subscription: "sub_owned" } : sub;
    m.verify.mockResolvedValue(event(type, object)); expect((await post(request())).status).toBe(500);
  });
  it("limits a repeated write conflict to one fresh lookup and requests redelivery", async () => {
    m.previous.mockResolvedValue({ data: bound, error: null });
    m.write.mockReturnValue({ error: { code: "PGRST116" } });
    m.verify.mockResolvedValue(event("customer.subscription.updated", sub));
    expect((await post(request())).status).toBe(500);
    expect(m.retrieve).toHaveBeenCalledTimes(2);
    expect(m.write).toHaveBeenCalledTimes(2);
    expect(m.mail).not.toHaveBeenCalled();
  });
  it("refuses an unknown price before changing entitlements", async () => {
    m.tier.mockReturnValue("free"); m.verify.mockResolvedValue(event("customer.subscription.updated", sub));
    expect((await post(request())).status).toBe(500); expect(m.insert).not.toHaveBeenCalled();
  });
  it("sends one upgrade confirmation when a plan starts, none on renewals or retries", async () => {
    m.verify.mockResolvedValue(event("customer.subscription.updated", sub));
    expect((await post(request())).status).toBe(200);
    expect(m.mail).toHaveBeenCalledWith("a", "upgrade", "pro");
    m.mail.mockClear(); m.previous.mockResolvedValue({ data: bound, error: null });
    expect((await post(request())).status).toBe(200);
    expect(m.mail).not.toHaveBeenCalled();
    m.previous.mockResolvedValue({ data: bound, error: null }); m.tier.mockReturnValue("premium");
    expect((await post(request())).status).toBe(200);
    expect(m.mail).toHaveBeenCalledWith("a", "upgrade", "premium");
  });
  it("sends one cancellation confirmation; a failed mail never fails the webhook", async () => {
    m.previous.mockResolvedValue({ data: bound, error: null }); m.mail.mockRejectedValue(new Error("E_SEND"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    m.verify.mockResolvedValue(event("customer.subscription.deleted", sub));
    expect((await post(request())).status).toBe(200);
    expect(m.mail).toHaveBeenCalledWith("a", "cancelled", undefined);
    m.mail.mockClear(); m.previous.mockResolvedValue({ data: { ...bound, tier: "free", status: "canceled" }, error: null });
    expect((await post(request())).status).toBe(200);
    expect(m.mail).not.toHaveBeenCalled();
  });
  it("leaves the failed-payment email to Stripe", async () => {
    m.previous.mockResolvedValue({ data: bound, error: null });
    m.retrieve.mockResolvedValue({ ...sub, status: "past_due" });
    m.verify.mockResolvedValue(event("invoice.payment_failed", { customer: "cus_owned", subscription: "sub_owned" }));
    expect((await post(request())).status).toBe(200);
    expect(m.mail).not.toHaveBeenCalled();
  });
  // Multiple deliveries must use the current subscription. Failures and inactive plans can only
  // mirror status on the matching row. A verified paid event can now also synchronize price and period.
  it("property: repeated invoice events mirror the canonical subscription, in any order", async () => {
    await fc.assert(fc.asyncProperty(
      fc.array(fc.constantFrom("invoice.paid", "invoice.payment_succeeded", "invoice.payment_failed"), { minLength: 1, maxLength: 6 }),
      fc.constantFrom("active", "trialing", "past_due", "canceled", "unpaid", "incomplete_expired"),
      async (types, canonical) => {
        m.update.mockClear(); m.insert.mockClear(); m.mail.mockClear(); m.funnel.mockClear(); m.eq.mockClear();
        m.previous.mockResolvedValue({ data: { tier: "pro", status: "active", stripe_customer_id: "cus_owned", stripe_subscription_id: "sub_owned" }, error: null });
        m.retrieve.mockResolvedValue({ ...sub, status: canonical });
        const expected = ["active", "trialing", "past_due"].includes(canonical) ? canonical : "canceled";
        for (const type of types) {
          m.verify.mockResolvedValue(event(type, { id: "in_same", customer: "cus_owned", subscription: "sub_owned" }));
          expect((await post(request())).status).toBe(200);
        }
        const paid = ["active", "trialing"].includes(canonical) ? types.filter(t => t !== "invoice.payment_failed").length : 0;
        expect(m.update).toHaveBeenCalledTimes(types.length);
        expect(m.insert).not.toHaveBeenCalled();
        const fullWrites = m.update.mock.calls.filter(([data]) => "tier" in data);
        expect(fullWrites).toHaveLength(paid);
        for (const [data] of m.update.mock.calls) {
          expect(data.status).toBe(expected);
          if ("tier" in data) expect(data).toMatchObject({
            stripe_subscription_id: "sub_owned", stripe_customer_id: "cus_owned", tier: "pro",
          });
          else expect(Object.keys(data).sort()).toEqual(["status", "updated_at"]);
        }
        expect(m.eq).toHaveBeenCalledWith("stripe_subscription_id", "sub_owned");
        expect(m.mail).not.toHaveBeenCalled(); expect(m.funnel).not.toHaveBeenCalled();
      },
    ), { numRuns: 60 });
  });
});
