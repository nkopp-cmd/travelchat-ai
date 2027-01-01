import { recordCheckoutPaid } from "@/lib/spot-event-store";
import { handleConciergeCheckout, isConciergeSession } from "@/lib/concierge/webhook";
import { hasSubscriptionAccess } from "@/lib/subscription";
import { checkoutSessionCountsAsPaid } from "@/lib/checkout-paid";
import { checkoutPaidSource } from "@/lib/checkout-source";
import { invoiceDb, paidInvoiceRow, recordPaidInvoice } from "@/lib/billing/invoices";
import { NextRequest, NextResponse } from "next/server";
import { headers } from "next/headers";
import Stripe from "stripe";
import { createSupabaseAdmin } from "@/lib/supabase";
import { stripe, getTierFromPriceId, constructWebhookEvent } from "@/lib/stripe";
import { sendSubscriptionMail, subscriptionMailEvent, type SubscriptionMailEvent } from "@/lib/subscription-mail";
import { invalidateUserCache } from "@/lib/cache";
import { isPreviewStripeWebhookCandidate, PreviewStripeEventRejected, PreviewStripeSecretMissing,
    recordPreviewStripeEvent, verifyPreviewStripeEvent, readPreviewStripeBody } from "@/lib/app-data/preview-stripe-events";

// Disable body parsing for webhook
export const runtime = "nodejs";

const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

export async function POST(req: NextRequest) {
    if (isPreviewStripeWebhookCandidate(req)) {
        try {
            const signature = req.headers.get("stripe-signature");
            if (!signature) return NextResponse.json({ error: "Missing signature" }, { status: 400 });
            const body = await readPreviewStripeBody(req);
            if(body===null)return NextResponse.json({error:"Invalid bounded webhook body"},{status:400});
            const event = verifyPreviewStripeEvent(body, signature);
            if (!event) return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
            const result = await recordPreviewStripeEvent(event, body);
            return NextResponse.json({ received: true, ...result }, {
                headers: { "Cache-Control": "no-store", "X-Localley-Data-Source": "d1-preview" },
            });
        } catch (error) {
            if (error instanceof PreviewStripeSecretMissing) {
                return NextResponse.json({ error: "Preview webhook not configured" }, { status: 503 });
            }
            if (error instanceof PreviewStripeEventRejected) {
                return NextResponse.json({ error: error.message }, { status: 400 });
            }
            console.error("[STRIPE_PREVIEW] Event ledger write failed", error);
            return NextResponse.json({ error: "Preview webhook write failed" }, { status: 500 });
        }
    }
    if (!stripe || !webhookSecret) {
        console.error("Stripe or webhook secret not configured");
        return NextResponse.json(
            { error: "Webhook not configured" },
            { status: 503 }
        );
    }

    try {
        // Get the raw body
        const body = await req.text();
        const headersList = await headers();
        const signature = headersList.get("stripe-signature");

        if (!signature) {
            return NextResponse.json(
                { error: "Missing signature" },
                { status: 400 }
            );
        }

        // Verify webhook signature
        const event = await constructWebhookEvent(body, signature, webhookSecret);

        if (!event) {
            return NextResponse.json(
                { error: "Invalid signature" },
                { status: 400 }
            );
        }

        const supabase = createSupabaseAdmin();

        // Handle different event types
        switch (event.type) {
            case "checkout.session.completed": {
                const session = event.data.object as Stripe.Checkout.Session;
                // CN1: the USD 15 table booking is a one-off payment, never a plan. It must not reach the
                // subscription code (no customer, no subscription id).
                if (isConciergeSession(session)) {
                    await handleConciergeCheckout(session);
                    if (checkoutSessionCountsAsPaid(session)) await recordCheckoutPaid(session.id, "stripe");
                    break;
                }
                await handleCheckoutComplete(supabase, session);
                // Trusted paid step (server only). Never throws; counted once per checkout session (Push N2),
                // so a Stripe retry does not count twice.
                // Push BX1: source = the page the checkout started on (session metadata), else "stripe".
                // Push QJ3: a pending delayed payment ("unpaid") is not a payment yet.
                if (checkoutSessionCountsAsPaid(session)) {
                    await recordCheckoutPaid(session.id, checkoutPaidSource(session.metadata?.funnel_source));
                }
                break;
            }

            case "customer.subscription.created":
            case "customer.subscription.updated":
            case "customer.subscription.deleted": {
                const envelope = event.data.object as Stripe.Subscription;
                await reconcileSubscription(supabase, envelope.id, envelope,
                    event.type === "customer.subscription.deleted" ? "deleted" : "subscription");
                break;
            }

            case "invoice.payment_succeeded":
            case "invoice.paid":
            case "invoice.payment_failed": {
                const invoice = event.data.object as InvoiceWithSubscription;
                const id = refId(invoice.subscription ?? invoice.parent?.subscription_details?.subscription);
                if (!id) break;
                const failed = event.type === "invoice.payment_failed";
                const owner = await reconcileSubscription(supabase, id, { customer: invoice.customer }, failed ? "failed" : "paid");
                // Keep granted access, but request redelivery until the invoice ID is durable.
                const row = !failed && owner ? paidInvoiceRow(invoice, owner, id) : null;
                if (row && !await recordPaidInvoice(invoiceDb(), row)) throw new Error("Invoice recording failed");
                break;
            }

            default:
                console.log(`Unhandled event type: ${event.type}`);
        }

        return NextResponse.json({ received: true }, { headers: { "Cache-Control": "no-store", "X-Localley-Billing-Contract": "2026-10-14" } });
    } catch (error) {
        console.error("Webhook error:", error);
        return NextResponse.json(
            { error: "Webhook handler failed" },
            { status: 500 }
        );
    }
}

type Binding = { metadata?: Record<string, string> | null; customer: string | { id: string } | null };

/** Recover older app subscriptions through an exact trusted customer binding only. */
async function subscriptionOwner(
    supabase: ReturnType<typeof createSupabaseAdmin>,
    record: Binding
): Promise<string | null> {
    const explicit = record.metadata?.clerk_user_id;
    if (explicit) return explicit;
    const customerId = typeof record.customer === "string" ? record.customer : record.customer?.id;
    if (!customerId) return null;
    const { data, error } = await supabase.from("subscriptions").select("clerk_user_id")
        .eq("stripe_customer_id", customerId).limit(2);
    if (error || !Array.isArray(data) || data.length > 1) throw new Error("Billing owner binding unavailable");
    const owner = data[0]?.clerk_user_id;
    if (owner !== undefined && (typeof owner !== "string" || !owner || owner.length > 256))
        throw new Error("Invalid billing owner binding");
    return owner ?? null;
}

function refId(ref: string | { id: string } | null | undefined) {
    return typeof ref === "string" ? ref : ref?.id;
}

async function verifiedSubscription(id: string, customer: string | undefined) {
    const subscription = await stripe?.subscriptions.retrieve(id);
    if (!subscription || subscription.id !== id || !customer || refId(subscription.customer) !== customer) {
        throw new Error("Payment subscription identity mismatch");
    }
    return subscription;
}

async function handleCheckoutComplete(
    supabase: ReturnType<typeof createSupabaseAdmin>,
    session: Stripe.Checkout.Session
) {
    const owner = session.metadata?.clerk_user_id;
    const id = refId(session.subscription);
    if (!owner || !id || !["paid", "no_payment_required"].includes(session.payment_status)) return;

    // A completed checkout is not itself proof of a current plan. Never copy its ID onto the row.
    await reconcileSubscription(supabase, id, session, "checkout");
}

// Extended Stripe types for properties that may vary by API version
type SubscriptionWithPeriods = Stripe.Subscription & {
    current_period_start?: number;
    current_period_end?: number;
    trial_start?: number | null;
    trial_end?: number | null;
};

type InvoiceWithSubscription = Stripe.Invoice & {
    subscription?: string | Stripe.Subscription | null;
};

/** The application schema and entitlement reader support these four states. */
function appBillingStatus(status: string): "active" | "trialing" | "past_due" | "canceled" {
    return status === "active" || status === "trialing" || status === "past_due" ? status : "canceled";
}

// Read the version before asking Stripe. A competing delivery can finish during either
// the provider call or the D1 write. Retry once from scratch, then let Stripe redeliver.
async function reconcileSubscription(
    supabase: ReturnType<typeof createSupabaseAdmin>,
    id: string,
    binding: Binding,
    source: "subscription" | "deleted" | "checkout" | "paid" | "failed",
) {
    const customer = refId(binding.customer);
    for (let attempt = 0; attempt < 2; attempt++) {
        const owner = await subscriptionOwner(supabase, binding);
        const { data: previous, error } = owner ? await supabase.from("subscriptions")
            .select("tier, status, stripe_customer_id, stripe_subscription_id, updated_at")
            .eq("clerk_user_id", owner).maybeSingle() : { data: null, error: null };
        if (error) throw new Error("Subscription lookup failed");

        // A signed deletion is terminal. All other events need a fresh provider snapshot.
        const subscription = source === "deleted" ? null : await verifiedSubscription(id, customer);
        const verifiedOwner = subscription ? await subscriptionOwner(supabase, subscription) : owner;
        if (!verifiedOwner) return null;
        if (!owner || owner !== verifiedOwner || !customer) throw new Error("Subscription owner mismatch");
        if (previous?.stripe_customer_id && previous.stripe_customer_id !== customer) {
            throw new Error("Subscription customer mismatch");
        }

        const same = previous?.stripe_subscription_id === id;
        // Only a deletion clears the tier. Paused/incomplete plans also map to "canceled"
        // but retain their billed tier so that the same ID can later become active.
        if (same && previous?.status === "canceled" && previous.tier === "free") return owner;

        const active = subscription && hasSubscriptionAccess(subscription.status);
        if (source === "checkout" && !active) return owner;
        const statusOnly = source === "failed" || (source === "paid" && !active);
        const deleted = !subscription || (source === "subscription" && subscription.status === "canceled");
        let values: Record<string, string | boolean | null>;
        let transition: { tier: string; status: string } | null = null;
        if ((deleted || statusOnly) && !same && previous?.stripe_subscription_id) {
            if (previous.status !== "canceled") return owner;
            // A replacement may be in flight. Advance the version without changing the prior ID.
            values = {};
        } else if (deleted) {
            if (!same && previous && previous.tier !== "free") return owner;
            // A deletion can precede the first local save. Remember the terminal ID
            // without sending a cancellation for a plan that was never activated here.
            const cancellation = { tier: "free", status: "canceled" };
            values = { clerk_user_id: owner, stripe_customer_id: customer, stripe_subscription_id: id,
                ...cancellation, cancel_at_period_end: false };
            if (same) transition = cancellation;
        } else if (statusOnly) {
            if (previous?.stripe_customer_id !== customer) return owner;
            // Invalidate a pending first save without attaching a plan from an invoice failure.
            values = same ? { status: appBillingStatus(subscription.status) } : {};
        } else {
            if (source !== "subscription" && previous?.stripe_customer_id !== customer) {
                throw new Error("Subscription customer mismatch");
            }
            if (previous?.stripe_subscription_id && !same && (previous.status !== "canceled" || !active)) return owner;
            const next = subscriptionValues(subscription, owner, customer);
            values = next;
            transition = { tier: next.tier, status: next.status };
        }

        const patch = { ...values, updated_at: new Date().toISOString() };
        if (previous) {
            let write = supabase.from("subscriptions").update(patch).eq("clerk_user_id", owner);
            for (const key of ["stripe_customer_id", "stripe_subscription_id", "status", "updated_at"] as const) {
                write = previous[key] == null ? write.is(key, null) : write.eq(key, previous[key]);
            }
            const { error } = await write.select("stripe_subscription_id").single();
            if (error?.code === "PGRST116") continue;
            if (error) throw new Error("Subscription update failed");
        } else {
            // A concurrent first insert must not be overwritten or send a second confirmation.
            const { error } = await supabase.from("subscriptions").insert(patch);
            if (error?.code === "23505") continue;
            if (error) throw new Error("Subscription insert failed");
        }

        invalidateUserCache(owner, "user-tier");
        invalidateUserCache(owner, "subscription");
        if (transition) {
            const event = subscriptionMailEvent(previous, transition);
            await sendSubscriptionEmail(owner, event, deleted ? undefined : transition.tier);
        }
        return owner;
    }
    throw new Error("Subscription changed during reconciliation");
}

function subscriptionValues(subscription: Stripe.Subscription, clerkUserId: string, customer: string) {
    if (subscription.items.data.length !== 1) throw new Error("Subscription price is ambiguous");
    const priceId = subscription.items.data[0]?.price.id || "";
    const tier = getTierFromPriceId(priceId);
    if (tier === "free") throw new Error("Subscription price is not configured");

    // Cast to extended type for period properties
    const legacy = subscription as SubscriptionWithPeriods;
    const item = subscription.items.data[0];
    const sub = { ...legacy, current_period_start: legacy.current_period_start ?? item?.current_period_start,
        current_period_end: legacy.current_period_end ?? item?.current_period_end };

    const status = appBillingStatus(subscription.status);
    return {
        clerk_user_id: clerkUserId,
        stripe_customer_id: customer,
        stripe_subscription_id: subscription.id,
        stripe_price_id: priceId,
        tier,
        status,
        billing_cycle: subscription.items.data[0]?.price.recurring?.interval === "year"
            ? "yearly"
            : "monthly",
        current_period_start: sub.current_period_start
            ? new Date(sub.current_period_start * 1000).toISOString()
            : null,
        current_period_end: sub.current_period_end
            ? new Date(sub.current_period_end * 1000).toISOString()
            : null,
        cancel_at_period_end: subscription.cancel_at_period_end,
        trial_start: sub.trial_start
            ? new Date(sub.trial_start * 1000).toISOString()
            : null,
        trial_end: sub.trial_end
            ? new Date(sub.trial_end * 1000).toISOString()
            : null,
    };
}

// Confirmation mail never fails the webhook: the subscription write is already done.
async function sendSubscriptionEmail(userId: string, event: SubscriptionMailEvent | null, tier?: string) {
    if (!event) return;
    try {
        const result = await sendSubscriptionMail(userId, event, tier);
        console.log(`[subscription-mail] ${event} ${result.sent ? "sent" : result.reason}`);
    } catch (error) {
        console.error(`[subscription-mail] ${event} failed:`, error instanceof Error ? error.message : "unknown");
    }
}
