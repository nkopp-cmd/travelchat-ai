// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { D1Sqlite } from "../helpers/d1-sqlite";
import { d1Client } from "@/lib/app-data/d1-postgrest";
import { getFreshUserTier } from "@/lib/usage-tracking";
import { waitForPaidTier } from "@/lib/trips/paid-return";
import { GET } from "@/app/api/subscription/status/route";

const fake = vi.hoisted(() => ({ retrieve: vi.fn(), mail: vi.fn(), db: null as unknown }));
vi.mock("@/lib/auth/server", () => ({
  auth: async () => ({ userId: "buyer" }), currentUser: async () => ({ id: "buyer", emailAddresses: [] }),
}));
vi.mock("@/lib/supabase", () => ({ createSupabaseAdmin: () => fake.db }));
vi.mock("@/lib/supabase-server", () => ({ createSupabaseServerClient: () => fake.db }));
vi.mock("@/lib/cache", () => ({ invalidateUserCache: vi.fn() }));
vi.mock("@/lib/spot-event-store", () => ({ recordCheckoutPaid: vi.fn() }));
vi.mock("@/lib/subscription-mail", async original => ({
  ...await original<object>(), sendSubscriptionMail: fake.mail,
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "stripe-signature": "fixture" }) }));
vi.mock("@/lib/stripe", () => ({
  stripe: { subscriptions: { retrieve: fake.retrieve } },
  constructWebhookEvent: async (body: string) => JSON.parse(body),
  getTierFromPriceId: (id: string) => id === "price_premium" ? "premium" : id === "price_pro" ? "pro" : "free",
}));

const customer = "cus_buyer";
const metadata = { clerk_user_id: "buyer" };
const plan = (id = "sub_B", status = "active") => ({
  id, customer, metadata, status, cancel_at_period_end: false,
  items: { data: [{ price: { id: id === "sub_A" ? "price_pro" : "price_premium", recurring: { interval: "month" } },
    current_period_start: 1770000000, current_period_end: 1772400000 }] },
});
const session = { id: "cs_B", mode: "subscription", payment_status: "paid", customer, subscription: "sub_B", metadata };
const invoice = { customer, parent: { subscription_details: { subscription: "sub_B" } } };
let db: D1Sqlite;
let post: typeof import("@/app/api/subscription/webhook/route").POST;
const send = (type: string, object: unknown, id = "evt_" + type) => post(new NextRequest("https://example.test/api/subscription/webhook", {
  method: "POST", body: JSON.stringify({ id, type, data: { object } }),
}));
const status = async () => (await GET(new NextRequest("https://example.test/api/subscription/status"))).json();
const row = () => db.sqlite.prepare("SELECT stripeSubscriptionId, tier, status, currentPeriodEnd FROM legacy_subscriptions").get();
const paidReturn = () => waitForPaidTier(async () => (await status()).tier, { sleep: async () => {} });

beforeEach(async () => {
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", "fixture");
  db = new D1Sqlite();
  const dir = path.resolve(__dirname, "../../migrations/app-preview");
  for (const name of readdirSync(dir).filter(n => n.endsWith(".sql")).sort()) db.sqlite.exec(readFileSync(path.join(dir, name), "utf8"));
  const client = d1Client(db, { role: "service" });
  fake.db = client;
  expect((await client.from("subscriptions").insert({ clerk_user_id: "buyer", stripe_customer_id: customer,
    tier: "free", status: "active" })).error).toBeNull();
  fake.retrieve.mockReset().mockResolvedValue(plan());
  fake.mail.mockReset().mockResolvedValue({ sent: true });
  post = (await import("@/app/api/subscription/webhook/route")).POST;
});
afterEach(() => { db.sqlite.close(); vi.unstubAllEnvs(); });

describe("payment events and actual access", () => {
  it("L2 keeps a replacement after the ended trial's checkout and deletion replay", async () => {
    fake.retrieve.mockResolvedValue(plan("sub_A", "trialing"));
    expect((await send("customer.subscription.created", plan("sub_A"))).status).toBe(200);
    const ended = plan("sub_A", "canceled");
    expect((await send("customer.subscription.deleted", ended)).status).toBe(200);
    fake.retrieve.mockResolvedValue(plan());
    expect((await send("customer.subscription.created", plan())).status).toBe(200);
    expect(row()).toMatchObject({ stripeSubscriptionId: "sub_B", tier: "premium" });
    fake.retrieve.mockResolvedValue(ended);
    expect((await send("checkout.session.completed", { ...session, subscription: "sub_A", payment_status: "no_payment_required" })).status).toBe(200);
    expect((await send("customer.subscription.deleted", ended)).status).toBe(200);
    expect(row()).toMatchObject({ stripeSubscriptionId: "sub_B", tier: "premium", status: "active" });
    expect(await getFreshUserTier("buyer")).toBe("premium");
    expect((await status()).limits.aiImagesPerMonth).toBe(200);
  });

  it.each([["checkout.session.completed", session], ["invoice.paid", invoice], ["invoice.payment_succeeded", invoice]] as const)(
    "L3 unlocks on %s before subscription.created and sends one confirmation", async (type, object) => {
      expect((await send(type, object)).status).toBe(200);
      expect(await paidReturn()).toBe("paid");
      expect(await getFreshUserTier("buyer")).toBe("premium");
      expect(row()).toMatchObject({ stripeSubscriptionId: "sub_B", tier: "premium", currentPeriodEnd: new Date(1772400000000).toISOString() });
      expect((await send("customer.subscription.created", plan())).status).toBe(200);
      expect((await send(type, object)).status).toBe(200);
      expect(fake.mail).toHaveBeenCalledTimes(1);
    });

  it.each([
    ["checkout.session.completed", session, { id: "sub_wrong" }],
    ["checkout.session.completed", session, { metadata: { clerk_user_id: "other" } }],
    ["invoice.paid", invoice, { customer: "cus_wrong" }],
    ["invoice.paid", invoice, { id: "sub_wrong" }],
    ["invoice.paid", { ...invoice, customer: "cus_wrong" }, { customer: "cus_wrong" }],
  ] as const)("L3 rejects a mismatched %s binding", async (type, object, mismatch) => {
    fake.retrieve.mockResolvedValue({ ...plan(), ...mismatch });
    expect((await send(type, object)).status).toBe(500);
    expect(row()).toMatchObject({ stripeSubscriptionId: null, tier: "free" });
    expect(fake.mail).not.toHaveBeenCalled();
  });

  it("L2 preserves B if A is canceled and replaced while its checkout write is in flight", async () => {
    fake.retrieve.mockResolvedValue(plan("sub_A"));
    expect((await send("customer.subscription.created", plan("sub_A"))).status).toBe(200);
    const write = db.batch.bind(db);
    const paused = vi.spyOn(db, "batch").mockImplementationOnce(async statements => {
      expect((await send("customer.subscription.deleted", plan("sub_A", "canceled"))).status).toBe(200);
      fake.retrieve.mockResolvedValue(plan());
      expect((await send("customer.subscription.created", plan())).status).toBe(200);
      return write(statements);
    });
    await send("checkout.session.completed", { ...session, subscription: "sub_A" });
    expect(paused).toHaveBeenCalled();
    expect(row()).toMatchObject({ stripeSubscriptionId: "sub_B", tier: "premium" });
  });

  it("L2 ignores a different still-active subscription while the replacement is current", async () => {
    expect((await send("customer.subscription.created", plan())).status).toBe(200);
    fake.retrieve.mockResolvedValue(plan("sub_A"));
    expect((await send("checkout.session.completed", { ...session, subscription: "sub_A" })).status).toBe(200);
    expect((await send("invoice.paid", { customer, subscription: "sub_A" })).status).toBe(200);
    expect(row()).toMatchObject({ stripeSubscriptionId: "sub_B", tier: "premium" });
  });

  it("L3 ignores an unpaid checkout even with an active provider row", async () => {
    expect((await send("checkout.session.completed", { ...session, payment_status: "unpaid" })).status).toBe(200);
    expect(row()).toMatchObject({ stripeSubscriptionId: null, tier: "free" });
  });

  it("L4 waits during past_due, keeps billing recovery, then restores access", async () => {
    expect((await send("customer.subscription.created", plan())).status).toBe(200);
    fake.retrieve.mockResolvedValue(plan("sub_B", "past_due"));
    expect((await send("invoice.payment_failed", invoice)).status).toBe(200);
    expect(await getFreshUserTier("buyer")).toBe("free");
    expect(await paidReturn()).toBe("pending");
    expect(await status()).toMatchObject({ tier: "free", billedTier: "premium", status: "past_due", isActive: false,
      hasBillingPortal: true, limits: { aiImagesPerMonth: 0 } });
    expect(row()).toMatchObject({ tier: "premium", status: "past_due" });
    fake.retrieve.mockResolvedValue(plan());
    expect((await send("invoice.paid", invoice)).status).toBe(200);
    expect(await paidReturn()).toBe("paid");
    expect(await getFreshUserTier("buyer")).toBe("premium");
  });
});

describe("overlapping Stripe deliveries", () => {
  const premium = plan();
  const pro = plan();
  pro.items.data[0].price.id = "price_pro";
  const canceled = plan("sub_B", "canceled");
  const failed = plan("sub_B", "past_due");
  const update = "customer.subscription.updated";

  async function checkAccess(tier: string, credits: number) {
    expect(row()).toMatchObject({ stripeSubscriptionId: "sub_B", tier, status: tier === "free" ? "canceled" : "active" });
    expect(await getFreshUserTier("buyer")).toBe(tier);
    expect(await status()).toMatchObject({ tier, limits: { aiImagesPerMonth: credits } });
    expect(await paidReturn()).toBe(tier === "free" ? "pending" : "paid");
  }

  beforeEach(() => {
    // All deliveries can share a timestamp, even when the status and price do not change.
    vi.useFakeTimers({ toFake: ["Date"] });
  });
  afterEach(() => { vi.useRealTimers(); });

  for (const pause of ["provider", "write"]) {
    it.each([
      ["deletion", update, premium, premium, "customer.subscription.deleted", canceled, canceled, "free", 0],
      ["recovery", "invoice.payment_failed", invoice, failed, "invoice.paid", invoice, premium, "premium", 200],
      ["downgrade", update, premium, premium, update, pro, pro, "pro", 50],
      ["paid invoice", "invoice.paid", invoice, premium, update, pro, pro, "pro", 50],
      ["checkout", "checkout.session.completed", session, premium, update, pro, pro, "pro", 50],
    ] as const)(`preserves %s across a late ${pause} and duplicate deliveries`, async (
      _case, oldType, oldObject, captured, newType, newObject, current, tier, credits,
    ) => {
      expect((await send("customer.subscription.created", premium)).status).toBe(200);
      let resume!: () => void;
      let paused!: () => void;
      const gate = new Promise<void>(resolve => { resume = resolve; });
      const started = new Promise<void>(resolve => { paused = resolve; });
      fake.retrieve.mockResolvedValue(captured);
      if (pause === "provider") {
        fake.retrieve.mockImplementationOnce(async () => { paused(); await gate; return captured; });
      } else {
        const batch = db.batch.bind(db);
        vi.spyOn(db, "batch").mockImplementationOnce(async statements => { paused(); await gate; return batch(statements); });
      }
      const late = send(oldType, oldObject, "evt_old");
      await started;
      fake.retrieve.mockResolvedValue(current);
      const twice = async () => {
        for (let i = 0; i < 2; i++) expect((await send(newType, newObject, "evt_new")).status).toBe(200);
        await checkAccess(tier, credits);
      };
      try { await twice(); } finally { resume(); }
      expect((await late).status).toBe(200);
      await checkAccess(tier, credits);
      await twice();
    });
  }

  it.each([
    ["customer.subscription.deleted", canceled, canceled, false],
    ["invoice.payment_failed", invoice, failed, false],
    ["customer.subscription.deleted", canceled, canceled, true],
    ["invoice.payment_failed", invoice, failed, true],
  ] as const)("keeps Free when %s arrives before the first subscription save (case %#)", async (type, object, current, replacement) => {
    if (replacement) {
      expect((await send("customer.subscription.deleted", plan("sub_A", "canceled"))).status).toBe(200);
      expect(row()).toMatchObject({ stripeSubscriptionId: "sub_A", status: "canceled" });
    }
    fake.retrieve.mockImplementationOnce(async () => {
      fake.retrieve.mockResolvedValue(current);
      for (let i = 0; i < 2; i++) expect((await send(type, object)).status).toBe(200);
      return premium;
    });
    expect((await send("customer.subscription.created", premium)).status).toBe(200);
    expect(await getFreshUserTier("buyer")).toBe("free");
    expect((await status()).limits.aiImagesPerMonth).toBe(0);
    expect(await paidReturn()).toBe("pending");
    expect(fake.mail).not.toHaveBeenCalled();
  });

  it("does not revive a deleted ID even if the provider returns active again", async () => {
    await send(update, premium);
    await send("customer.subscription.deleted", canceled);
    for (const [type, object] of [[update, premium], ["invoice.payment_failed", invoice]] as const) {
      expect((await send(type, object)).status).toBe(200);
      await checkAccess("free", 0);
    }
  });

  it("accepts two simultaneous deliveries with one upgrade confirmation", async () => {
    const responses = await Promise.all([send(update, premium), send(update, premium)]);
    expect(responses.map(r => r.status)).toEqual([200, 200]);
    await checkAccess("premium", 200);
    expect(fake.mail).toHaveBeenCalledTimes(1);
  });

  it("reconciles from fresh data after a crash between retrieval and the local save", async () => {
    vi.spyOn(db, "batch").mockRejectedValueOnce(new Error("worker interrupted"));
    expect((await send(update, premium)).status).toBe(500);
    expect(fake.retrieve).toHaveBeenCalledWith("sub_B");
    expect(row()).toMatchObject({ stripeSubscriptionId: null, tier: "free" });
    expect(fake.mail).not.toHaveBeenCalled();
    fake.retrieve.mockResolvedValue(pro);
    for (let i = 0; i < 2; i++) expect((await send(update, premium)).status).toBe(200);
    await checkAccess("pro", 50);
    expect(fake.mail).toHaveBeenCalledTimes(1);
  });
});
