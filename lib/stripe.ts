import Stripe from "stripe";
import { claimCheckout } from "./billing/checkout-attempt";
import { SubscriptionTier } from "./subscription";
import type { CheckoutSource } from "@/lib/checkout-source";

// Server-side Stripe client
const stripeSecretKey = process.env.STRIPE_SECRET_KEY;

if (!stripeSecretKey) {
    console.warn("STRIPE_SECRET_KEY is not set. Payment functionality will be disabled.");
}

export const stripe = stripeSecretKey
    ? new Stripe(stripeSecretKey, {
          typescript: true,
          maxNetworkRetries: 0,
          // The default Node HTTP client hangs on Cloudflare Workers (error 1101);
          // the fetch client works on Workers and on Node alike.
          httpClient: Stripe.createFetchHttpClient(),
      })
    : null;

// Price IDs from Stripe Dashboard
// You'll need to create these products/prices in Stripe and add the IDs here
export const STRIPE_PRICE_IDS = {
    pro: {
        monthly: process.env.STRIPE_PRO_MONTHLY_PRICE_ID || "",
        yearly: process.env.STRIPE_PRO_YEARLY_PRICE_ID || "",
    },
    premium: {
        monthly: process.env.STRIPE_PREMIUM_MONTHLY_PRICE_ID || "",
        yearly: process.env.STRIPE_PREMIUM_YEARLY_PRICE_ID || "",
    },
};

// Map Stripe price IDs to tiers. An empty input or an empty (unset) configured id never matches:
// without this guard "" === "" turned a subscription with no price into Premium when an env was missing.
export function getTierFromPriceId(priceId: string): SubscriptionTier {
    if (!priceId) return "free";
    const matches = (...ids: string[]) => ids.some((id) => id !== "" && id === priceId);
    if (matches(STRIPE_PRICE_IDS.premium.monthly, STRIPE_PRICE_IDS.premium.yearly)) {
        return "premium";
    }
    if (matches(STRIPE_PRICE_IDS.pro.monthly, STRIPE_PRICE_IDS.pro.yearly)) {
        return "pro";
    }
    return "free";
}

// Get price ID for a tier and billing cycle
export function getPriceId(
    tier: "pro" | "premium",
    billingCycle: "monthly" | "yearly"
): string {
    return STRIPE_PRICE_IDS[tier][billingCycle];
}

// Check if Stripe is configured
export function isStripeConfigured(): boolean {
    return !!stripeSecretKey;
}

// Create or retrieve a Stripe customer for a user
export async function getOrCreateStripeCustomer(
    clerkUserId: string,
    email: string,
    name?: string,
    existingCustomerId?: string
): Promise<string | null> {
    if (!stripe) return null;

    // A stored app association is stronger than an email search. Never claim another owner.
    if (existingCustomerId) {
        const customer = await stripe.customers.retrieve(existingCustomerId);
        if (customer.deleted || (customer.metadata.clerk_user_id
            && customer.metadata.clerk_user_id !== clerkUserId)) throw new Error("Billing customer owner mismatch");
        return customer.id;
    }
    const existing = await stripe.customers.list({ limit: 100, email });
    const owned = existing.data.filter(customer => customer.metadata.clerk_user_id === clerkUserId);
    if (existing.has_more || owned.length > 1) throw new Error("Billing customer lookup is ambiguous");
    if (owned.length === 1) return owned[0].id;
    const customer = await stripe.customers.create({
        email, name, metadata: { clerk_user_id: clerkUserId },
    }, { idempotencyKey: `localley-customer-v1-${clerkUserId}` });

    return customer.id;
}

export class StripePlanAlreadyExistsError extends Error {}

// Create a checkout session for subscription
export async function createCheckoutSession({
    customerId,
    priceId,
    clerkUserId,
    successUrl,
    cancelUrl,
    trialDays,
    funnelSource,
}: {
    customerId: string;
    priceId: string;
    clerkUserId: string;
    successUrl: string;
    cancelUrl: string;
    trialDays?: number;
    funnelSource?: CheckoutSource;
}): Promise<Stripe.Checkout.Session | null> {
    if (!stripe) return null;

    const client = stripe;
    async function checkSubscriptions() {
        const subscriptions = await client.subscriptions.list({ customer: customerId, status: "all", limit: 100 });
        if (subscriptions.has_more || subscriptions.data.some(subscription =>
            !["canceled", "incomplete_expired"].includes(subscription.status))) {
            throw new StripePlanAlreadyExistsError("Use billing settings to manage your current Stripe plan.");
        }
        return subscriptions.data;
    }

    const selection = JSON.stringify([clerkUserId, priceId, successUrl, cancelUrl, trialDays, funnelSource]);
    const attempt = await claimCheckout(customerId, selection);
    if (!attempt) throw new StripePlanAlreadyExistsError("Checkout is already starting. Please try again shortly.");
    let sessionId: string | undefined;
    let refused = false;
    try {
        await checkSubscriptions();
        const sessions = client.checkout.sessions;
        const open = await sessions.list({ customer: customerId, status: "open", limit: 100 });
        if (open.has_more) throw new Error("Incomplete open checkout list");
        // A lost create response may have left a payable session with only our request ID.
        let prior = open.data.find(s => s.id === attempt.session_id || s.client_reference_id === attempt.request_id);
        if (!prior && attempt.session_id) prior = await sessions.retrieve(attempt.session_id);
        // An ambiguous retry can have different parameters. Only a saved session ID proves
        // which selection actually succeeded. Close any unconfirmed page before starting over.
        const reuse = prior?.status === "open" && prior.id === attempt.session_id && attempt.selection === selection;
        for (const session of open.data) {
            if (session.mode && session.mode !== "subscription") continue;
            if (session.id !== prior?.id) await sessions.expire(session.id);
        }
        if (prior?.status === "open" && !reuse) await sessions.expire(prior.id);

        // A buyer may have completed the previous checkout while we were closing old pages.
        const subscriptions = await checkSubscriptions();
        if (reuse && prior) {
            sessionId = prior.id;
            return prior;
        }
        const requestId = await attempt.prepareRequest(!!prior);
        const sessionConfig: Stripe.Checkout.SessionCreateParams = {
            customer: customerId,
            client_reference_id: requestId,
            mode: "subscription",
            payment_method_types: ["card"],
            line_items: [
                {
                    price: priceId,
                    quantity: 1,
                },
            ],
            success_url: successUrl,
            cancel_url: cancelUrl,
            metadata: {
                clerk_user_id: clerkUserId,
                // Push BX1: analytics only (checkout_paid per source); never read for access.
                ...(funnelSource ? { funnel_source: funnelSource } : {}),
            },
            subscription_data: {
                metadata: {
                    clerk_user_id: clerkUserId,
                },
            },
            allow_promotion_codes: true,
        };

        // Add trial if specified. A trial is a one-time offer (Push DW4): a customer with a canceled Stripe subscription
        // already had a plan, even when our row lost its stripe_subscription_id. incomplete_expired never started.
        const hadPlan = subscriptions.some(subscription => subscription.status === "canceled");
        if (trialDays && trialDays > 0 && !hadPlan) {
            sessionConfig.subscription_data = {
                ...sessionConfig.subscription_data,
                trial_period_days: trialDays,
            };
        }

        const session = await sessions.create(sessionConfig, { idempotencyKey: requestId }).catch((error: unknown) => {
            // Stripe answered: this request is over and its URL reached nobody. If a page exists anyway, the next
            // try closes it. Keep the ID after a lost answer, while it is still in use (409) and when throttled (429).
            const status = (error as { statusCode?: unknown } | null)?.statusCode;
            refused = typeof status === "number" && status !== 409 && status !== 429;
            throw error;
        });
        sessionId = session.id;
        return session;
    } finally {
        await attempt.release(sessionId, refused);
    }
}

// Create a billing portal session
export async function createBillingPortalSession(
    customerId: string,
    returnUrl: string
): Promise<Stripe.BillingPortal.Session | null> {
    if (!stripe) return null;

    return await stripe.billingPortal.sessions.create({
        customer: customerId,
        return_url: returnUrl,
    });
}

// Get subscription details
export async function getSubscription(
    subscriptionId: string
): Promise<Stripe.Subscription | null> {
    if (!stripe) return null;

    try {
        return await stripe.subscriptions.retrieve(subscriptionId);
    } catch {
        return null;
    }
}

// Cancel subscription at period end
export async function cancelSubscription(
    subscriptionId: string
): Promise<Stripe.Subscription | null> {
    if (!stripe) return null;

    return await stripe.subscriptions.update(subscriptionId, {
        cancel_at_period_end: true,
    });
}

// Resume a canceled subscription
export async function resumeSubscription(
    subscriptionId: string
): Promise<Stripe.Subscription | null> {
    if (!stripe) return null;

    return await stripe.subscriptions.update(subscriptionId, {
        cancel_at_period_end: false,
    });
}

// Verify webhook signature
export async function constructWebhookEvent(
    payload: string | Buffer,
    signature: string,
    webhookSecret: string
): Promise<Stripe.Event | null> {
    if (!stripe) return null;

    try {
        return await stripe.webhooks.constructEventAsync(payload, signature, webhookSecret, undefined, Stripe.createSubtleCryptoProvider());
    } catch {
        console.error("Webhook signature verification failed");
        return null;
    }
}

// Types for subscription status
export interface SubscriptionStatus {
    isActive: boolean;
    tier: SubscriptionTier;
    status: string;
    currentPeriodEnd: Date | null;
    cancelAtPeriodEnd: boolean;
    trialEnd: Date | null;
}

// Parse subscription status from Stripe subscription
export function parseSubscriptionStatus(
    subscription: Stripe.Subscription | null
): SubscriptionStatus {
    if (!subscription) {
        return {
            isActive: false,
            tier: "free",
            status: "none",
            currentPeriodEnd: null,
            cancelAtPeriodEnd: false,
            trialEnd: null,
        };
    }

    const priceId = subscription.items.data[0]?.price.id || "";
    const tier = getTierFromPriceId(priceId);

    // Cast to access properties that may vary by API version
    const sub = subscription as Stripe.Subscription & {
        current_period_end?: number;
        trial_end?: number | null;
    };

    return {
        isActive: ["active", "trialing"].includes(subscription.status),
        tier,
        status: subscription.status,
        currentPeriodEnd: sub.current_period_end ? new Date(sub.current_period_end * 1000) : null,
        cancelAtPeriodEnd: subscription.cancel_at_period_end,
        trialEnd: sub.trial_end
            ? new Date(sub.trial_end * 1000)
            : null,
    };
}
