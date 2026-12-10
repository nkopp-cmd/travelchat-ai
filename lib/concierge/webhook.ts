import "server-only";
import type Stripe from "stripe";
import { conciergeSessionPaid } from "./checkout";
import { sendConciergeMail } from "./mail";
import { CONCIERGE_KIND } from "./request";
import { conciergeDb, markPaid } from "./store";

export const isConciergeSession = (session: Pick<Stripe.Checkout.Session, "metadata">) =>
  session.metadata?.kind === CONCIERGE_KIND;

/**
 * Signed checkout.session.completed for a concierge payment. The first delivery marks the row paid and sends the
 * "received" mail; a Stripe retry finds the row already paid and does nothing. A missing database throws, so Stripe
 * retries later instead of losing the payment. The host cron sends the Telegram line (notified_at).
 */
export async function handleConciergeCheckout(session: Stripe.Checkout.Session, now = Math.floor(Date.now() / 1000)) {
  const id = conciergeSessionPaid(session);
  if (!id) {
    // A concierge session that fails the amount/currency/status check needs a human look (no PII in the log line).
    if (isConciergeSession(session)) console.error(`[concierge] session_rejected ${session.id}`);
    return { paid: false } as const;
  }
  const db = conciergeDb();
  if (!db) throw new Error("Concierge database is not configured");
  const paymentIntent = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id ?? null;
  const row = await markPaid(db, { id, sessionId: session.id, paymentIntent, now });
  if (!row) return { paid: false } as const;
  try { await sendConciergeMail("received", row); } catch { console.error("[concierge] received_mail_failed"); }
  return { paid: true } as const;
}
