import "server-only";
import type Stripe from "stripe";
import { conciergeStatusUrl } from "./mail";
import { CONCIERGE_CURRENCY, CONCIERGE_KIND, CONCIERGE_PRICE_CENTS, type ConciergeInput } from "./request";
import type { ConciergeRow } from "./store";

type StripeLike = Pick<Stripe, "checkout" | "refunds">;

/**
 * One-off USD 15 Stripe Checkout on Localley's existing account. Inline price_data (no stored price id, so no new
 * Worker env); metadata.kind routes the signed webhook to the concierge branch, never to the subscription code.
 */
export async function createConciergeCheckout(stripe: StripeLike, p: { id: string; token: string; input: ConciergeInput; origin: string; now: number }) {
  return stripe.checkout.sessions.create({
    mode: "payment",
    payment_method_types: ["card"],
    // Adaptive Pricing would let a guest pay in KRW/EUR; the webhook only accepts usd 1500, so such a payment would sit
    // in pending_payment and never reach admin or the refund sweep. Keep the session in USD.
    adaptive_pricing: { enabled: false },
    customer_email: p.input.email,
    line_items: [{
      quantity: 1,
      price_data: {
        currency: CONCIERGE_CURRENCY,
        unit_amount: CONCIERGE_PRICE_CENTS,
        product_data: {
          name: "Seoul table booking service",
          description: `We book ${p.input.venue.slice(0, 120)} for ${p.input.visitDate}. Full refund if not confirmed within 48 h.`,
        },
      },
    }],
    metadata: { kind: CONCIERGE_KIND, request_id: p.id },
    payment_intent_data: { metadata: { kind: CONCIERGE_KIND, request_id: p.id }, description: "Localley Seoul table booking" },
    success_url: conciergeStatusUrl(p.token),
    cancel_url: `${p.origin}/seoul/reservations/notice/canceled`,
    // Stripe minimum is 30 min; an abandoned checkout leaves only a pending_payment row.
    expires_at: p.now + 31 * 60,
  }, { idempotencyKey: `concierge-checkout-${p.id}` });
}

/** The session counts only when Stripe says paid and the amount is exactly our price. */
export function conciergeSessionPaid(session: Pick<Stripe.Checkout.Session, "metadata" | "payment_status" | "amount_total" | "currency" | "mode">): string | null {
  if (session.metadata?.kind !== CONCIERGE_KIND || session.mode !== "payment") return null;
  if (session.payment_status !== "paid") return null;
  if (session.amount_total !== CONCIERGE_PRICE_CENTS || session.currency !== CONCIERGE_CURRENCY) return null;
  const id = session.metadata?.request_id;
  return typeof id === "string" && id.length === 36 ? id : null;
}

export async function refundConcierge(stripe: StripeLike, row: Pick<ConciergeRow, "id" | "payment_intent">) {
  if (!row.payment_intent) throw new Error("Concierge row has no payment intent");
  return stripe.refunds.create({ payment_intent: row.payment_intent, reason: "requested_by_customer",
    metadata: { kind: CONCIERGE_KIND, request_id: row.id } }, { idempotencyKey: `concierge-refund-${row.id}` });
}
