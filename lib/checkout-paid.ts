import type Stripe from "stripe";

/**
 * Push QJ3: which completed checkout sessions count as checkout_paid.
 * "paid" (card charged) and "no_payment_required" (Pro 7-day trial, card on file) count, as before.
 * "unpaid" (a delayed payment method still pending) does not: no money has moved.
 */
export function checkoutSessionCountsAsPaid(session: Pick<Stripe.Checkout.Session, "payment_status">): boolean {
    return session.payment_status !== "unpaid";
}
