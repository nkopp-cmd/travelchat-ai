// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { D1Sqlite } from "../helpers/d1-sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ list: vi.fn(), create: vi.fn(), sessions: vi.fn(), expire: vi.fn() }));
vi.mock("stripe", () => { const S = vi.fn(function () { return { subscriptions: { list: m.list }, checkout: { sessions: { create: m.create, list: m.sessions, expire: m.expire } } }; }); return { default: Object.assign(S, { createFetchHttpClient: () => ({}) }) }; });
let create: typeof import("@/lib/stripe").createCheckoutSession;
const params = { customerId: "cus_owned", clerkUserId: "a", priceId: "price_owned", successUrl: "https://www.localley.io/settings", cancelUrl: "https://www.localley.io/pricing" };
beforeEach(async () => { vi.resetAllMocks(); vi.resetModules(); vi.stubEnv("STRIPE_SECRET_KEY", "sk_live_offline"); create = (await import("@/lib/stripe")).createCheckoutSession; m.list.mockResolvedValue({ data: [], has_more: false }); m.create.mockResolvedValue({ id: "cs_owned" }); m.sessions.mockResolvedValue({ data: [], has_more: false }); });
afterEach(() => vi.unstubAllEnvs());
const context = Symbol.for("__cloudflare-context__");
beforeEach(() => {
  const db = new D1Sqlite();
  const dir = path.resolve(__dirname, "../../migrations/app-preview");
  for (const name of readdirSync(dir).filter(n => n.endsWith(".sql")).sort()) db.sqlite.exec(readFileSync(path.join(dir, name), "utf8"));
  (globalThis as Record<symbol, unknown>)[context] = { env: { APP_DB: db } };
  return () => { delete (globalThis as Record<symbol, unknown>)[context]; db.sqlite.close(); };
});

it("L1 allows only one payable annual Premium session across concurrent tabs", async () => {
  const payable = new Map<string, { id: string }>();
  m.create.mockImplementation(async (_, options) => {
    const key = options?.idempotencyKey ?? crypto.randomUUID();
    if (!payable.has(key)) payable.set(key, { id: "cs_" + payable.size });
    return payable.get(key);
  });
  const start = () => create({ ...params, priceId: "price_premiumAnnual" });
  const tabs = await Promise.allSettled([start(), start()]);
  expect(payable.size).toBe(1);
  expect(tabs.some(t => t.status === "fulfilled" && t.value?.id === "cs_0")).toBe(true);
  for (const tab of tabs) {
    if (tab.status === "rejected") expect(tab.reason.message).toMatch(/already starting/);
    else expect(tab.value?.id).toBe("cs_0");
  }
  expect(m.create.mock.calls[0][1].idempotencyKey).toBeTruthy();
});

it("L1 closes the orphan after a crash between provider creation and the session save", async () => {
  const { env: { APP_DB: db } } = (globalThis as Record<symbol, { env: { APP_DB: D1Sqlite } }>)[context];
  m.create.mockImplementationOnce(async ({ client_reference_id }) => {
    const orphan = { id: "cs_orphan", mode: "subscription", status: "open", client_reference_id };
    m.sessions.mockResolvedValue({ data: [orphan], has_more: false });
    vi.spyOn(db, "prepare").mockImplementationOnce(() => { throw new Error("worker interrupted"); });
    return orphan;
  });
  await expect(create(params)).rejects.toThrow("worker interrupted");
  await expect(create(params)).rejects.toThrow(/already starting/);
  expect(m.create).toHaveBeenCalledTimes(1);
  db.sqlite.exec("UPDATE subscription_checkouts SET locked_until = 0");
  expect((await create(params))?.id).toBe("cs_owned");
  expect(m.expire).toHaveBeenCalledWith("cs_orphan");
  expect(m.expire.mock.invocationCallOrder[0]).toBeLessThan(m.create.mock.invocationCallOrder[1]);
  expect(db.sqlite.prepare("SELECT session_id FROM subscription_checkouts").get()).toEqual({ session_id: "cs_owned" });
});

it("L1 retries an uncertain creation with the same provider request ID", async () => {
  m.create.mockRejectedValueOnce(new Error("lost response"));
  await expect(create(params)).rejects.toThrow("lost response");
  await create(params);
  const keys = m.create.mock.calls.map(([, opts]) => opts.idempotencyKey);
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).toBe(keys[0]);
});

it("L1 never relabels a lost annual session as monthly after a retry", async () => {
  m.create.mockRejectedValueOnce(new Error("lost response")).mockRejectedValueOnce(new Error("different parameters"));
  await expect(create({ ...params, priceId: "price_yearly" })).rejects.toThrow();
  const first = m.create.mock.calls[0][0];
  await expect(create(params)).rejects.toThrow();
  m.sessions.mockResolvedValue({ data: [{ id: "cs_yearly", mode: "subscription", status: "open",
    client_reference_id: first.client_reference_id }], has_more: false });
  m.create.mockResolvedValueOnce({ id: "cs_monthly" });
  expect((await create(params))?.id).toBe("cs_monthly");
  expect(m.expire).toHaveBeenCalledWith("cs_yearly");
});

/** Stripe API v1: the first answered result of a key is replayed, and a key refuses other parameters. */
function statefulStripe() {
  type Page = { id: string; mode: string; status: string; client_reference_id: string };
  const pages: Page[] = [];
  const keys = new Map<string, { body: string; page?: Page; error?: Error }>();
  const fail = (statusCode?: number) => Object.assign(new Error("stripe " + (statusCode ?? "lost")), { statusCode });
  let next: { page: boolean; status?: number; saved?: boolean } | null = null;
  m.sessions.mockImplementation(async () => ({ data: pages.filter(p => p.status === "open"), has_more: false }));
  m.expire.mockImplementation(async (id: string) => { pages.find(p => p.id === id)!.status = "expired"; });
  m.create.mockImplementation(async (config, { idempotencyKey }) => {
    const body = JSON.stringify(config);
    const seen = keys.get(idempotencyKey);
    if (seen && seen.body !== body) throw fail(400);
    if (seen?.error) throw seen.error;
    if (seen?.page) return seen.page;
    const plan = next; next = null;
    const page = { id: "cs_" + pages.length, mode: "subscription", status: "open", client_reference_id: config.client_reference_id };
    if (!plan || plan.page) pages.push(page);
    const error = plan ? fail(plan.status) : undefined;
    if (plan?.saved !== false) keys.set(idempotencyKey, plan?.status ? { body, error } : { body, page });
    if (error) throw error;
    return page;
  });
  return { pages, keys, open: () => pages.filter(p => p.status === "open").map(p => p.id), failNext: (value: typeof next) => { next = value; } };
}
const premium = { ...params, priceId: "price_premium" };

it.each([["the same plan", params, 500], ["another plan", premium, 500], ["another plan", premium, 402], ["another plan", premium, 503]] as const)(
  "L1 opens %s on the next try after an answered error (case %#)", async (_, retry, status) => {
    const stripe = statefulStripe();
    stripe.failNext({ page: false, status });
    await expect(create(params)).rejects.toThrow("stripe " + status);
    const page = await create(retry);
    expect(stripe.open()).toEqual([page?.id]);
  });

it("L1 closes a page that Stripe created in spite of its 500", async () => {
  const stripe = statefulStripe();
  stripe.failNext({ page: true, status: 500 });
  await expect(create(params)).rejects.toThrow("stripe 500");
  expect(stripe.open()).toEqual(["cs_0"]);
  expect((await create(premium))?.id).toBe("cs_1");
  expect(stripe.open()).toEqual(["cs_1"]);
});

it.each([undefined, 409, 429])("L1 keeps the request ID after an unfinished answer (%s)", async status => {
  const stripe = statefulStripe();
  stripe.failNext({ page: false, status, saved: false });
  await expect(create(params)).rejects.toThrow();
  await create(params);
  const [first, second] = m.create.mock.calls.map(([, options]) => options.idempotencyKey);
  expect(second).toBe(first);
  expect(stripe.open()).toHaveLength(1);
});

it("L1 two tabs after an answered error still open one payable page", async () => {
  const stripe = statefulStripe();
  stripe.failNext({ page: false, status: 500 });
  await Promise.allSettled([create(params), create(premium)]);
  const tabs = await Promise.allSettled([create(params), create(premium)]);
  expect(tabs.filter(t => t.status === "fulfilled")).toHaveLength(1);
  expect(stripe.open()).toHaveLength(1);
});

it("L1 a slow worker cannot hand out its page after a successor took over", async () => {
  const { env: { APP_DB: db } } = (globalThis as Record<symbol, { env: { APP_DB: D1Sqlite } }>)[context];
  const stripe = statefulStripe();
  const answer = m.create.getMockImplementation()!;
  let successor: Awaited<ReturnType<typeof create>> = null;
  m.create.mockImplementationOnce(async (...args) => {
    // The slow worker lost its lock. The next try gets an answered error, the one after that a page.
    db.sqlite.exec("UPDATE subscription_checkouts SET locked_until = 0");
    stripe.failNext({ page: false, status: 503, saved: false });
    await expect(create(params)).rejects.toThrow("stripe 503");
    successor = await create(premium);
    return answer(...args);
  });
  await expect(create(params)).rejects.toThrow("Checkout reservation lost");
  expect(successor).toMatchObject({ status: "open" });
  // The orphan reached nobody. The next click closes it.
  const last = await create(premium);
  expect(stripe.open()).toEqual([last?.id]);
});

it("L1 reuses an open selection and closes it before changing the price", async () => {
  await create(params);
  m.sessions.mockResolvedValue({ data: [{ id: "cs_owned", mode: "subscription", status: "open" }], has_more: false });
  expect((await create(params))?.id).toBe("cs_owned");
  expect(m.expire).not.toHaveBeenCalled();
  expect(m.create).toHaveBeenCalledTimes(1);
  await create({ ...params, priceId: "price_other" });
  expect(m.expire).toHaveBeenCalledWith("cs_owned");
  expect(m.expire.mock.invocationCallOrder[0]).toBeLessThan(m.list.mock.invocationCallOrder.at(-1)!);
  expect(m.create.mock.calls[1][1].idempotencyKey).not.toBe(m.create.mock.calls[0][1].idempotencyKey);
});

it("L1 refuses a partial list of open sessions", async () => {
  m.sessions.mockResolvedValue({ data: [], has_more: true });
  await expect(create(params)).rejects.toThrow(/incomplete/i);
  expect(m.create).not.toHaveBeenCalled();
});

it("L1 refuses checkout when the old page completes before the final subscription read", async () => {
  m.sessions.mockImplementation(async () => {
    m.list.mockResolvedValue({ data: [{ status: "active" }], has_more: false });
    return { data: [], has_more: false };
  });
  await expect(create(params)).rejects.toThrow(/billing settings/);
  expect(m.create).not.toHaveBeenCalled();
});

describe("live checkout provider subscription guard", () => {
  it.each(["active", "trialing", "past_due", "incomplete", "paused", "unpaid"])("does not create another session for %s", async status => {
    m.list.mockResolvedValue({ data: [{ status }], has_more: false }); await expect(create(params)).rejects.toThrow(/billing settings/); expect(m.create).not.toHaveBeenCalled();
  });
  it("refuses an incomplete subscription listing", async () => {
    m.list.mockResolvedValue({ data: [], has_more: true }); await expect(create(params)).rejects.toThrow(/billing settings/); expect(m.create).not.toHaveBeenCalled();
  });
  it("opens checkout only when all prior subscriptions are terminal", async () => {
    m.list.mockResolvedValue({ data: [{ status: "canceled" }, { status: "incomplete_expired" }], has_more: false }); await create(params);
    expect(m.list).toHaveBeenCalledWith({ customer: "cus_owned", status: "all", limit: 100 });
    expect(m.create.mock.calls[0][0]).toMatchObject({ customer: "cus_owned", mode: "subscription", line_items: [{ price: "price_owned", quantity: 1 }], metadata: { clerk_user_id: "a" } });
  });
  it("keeps the funnel source only on the session metadata (Push BX1)", async () => {
    await create({ ...params, funnelSource: "preview" });
    expect(m.create.mock.calls[0][0].metadata).toEqual({ clerk_user_id: "a", funnel_source: "preview" });
    expect(m.create.mock.calls[0][0].subscription_data.metadata).toEqual({ clerk_user_id: "a" });
  });
  it("adds no funnel_source key without a source", async () => {
    await create(params);
    expect(m.create.mock.calls[0][0].metadata).toEqual({ clerk_user_id: "a" });
  });
  it("expires the customer's older open sessions before it opens a new one (Push DW5)", async () => {
    m.sessions.mockResolvedValue({ data: [{ id: "cs_old1" }, { id: "cs_old2" }], has_more: false });
    m.expire.mockResolvedValue({});
    await create(params);
    expect(m.sessions).toHaveBeenCalledWith({ customer: "cus_owned", status: "open", limit: 100 });
    expect(m.expire.mock.calls.map(c => c[0])).toEqual(["cs_old1", "cs_old2"]);
    expect(m.expire.mock.invocationCallOrder[1]).toBeLessThan(m.create.mock.invocationCallOrder[0]);
  });
  it("opens no new session when an older one cannot be expired", async () => {
    m.sessions.mockResolvedValue({ data: [{ id: "cs_old" }], has_more: false });
    m.expire.mockRejectedValue(new Error("stripe down"));
    await expect(create(params)).rejects.toThrow("stripe down");
    expect(m.create).not.toHaveBeenCalled();
  });
  it("does not list sessions for a customer with a live plan", async () => {
    m.list.mockResolvedValue({ data: [{ status: "active" }], has_more: false });
    await expect(create(params)).rejects.toThrow(/billing settings/);
    expect(m.sessions).not.toHaveBeenCalled();
  });
});
