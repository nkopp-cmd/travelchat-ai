import "server-only";
import type Stripe from "stripe";
import { refundConcierge } from "./checkout";
import { sendConciergeMail } from "./mail";
import { markRefunded, type ConciergeDb, type ConciergeRow } from "./store";

const alreadyRefunded = (error: unknown) =>
  typeof error === "object" && error !== null && (error as { code?: unknown }).code === "charge_already_refunded";

/**
 * Claim the row first (paid -> refunded, conditional), then refund at Stripe. A row that an admin confirmed a moment
 * earlier is no longer 'paid', so it is never refunded. If Stripe fails, the claim is released so the next sweep
 * retries; the Stripe idempotency key makes a retry return the same refund instead of a second one.
 */
export async function refundAndMail(db: ConciergeDb, stripe: Pick<Stripe, "checkout" | "refunds">, row: Pick<ConciergeRow, "id">, now: number):
  Promise<"refunded" | "skipped" | "failed"> {
  const claimed = await markRefunded(db, row.id, now);
  if (!claimed) return "skipped";
  try {
    await refundConcierge(stripe, claimed);
  } catch (error) {
    // Stripe says the charge is already refunded (e.g. by hand in the dashboard): the money is back, keep the row refunded.
    if (alreadyRefunded(error)) {
      try { await sendConciergeMail("refunded", claimed); } catch { console.error("[concierge] refund_mail_failed"); }
      return "refunded";
    }
    await db.prepare("UPDATE reservation_requests SET status = 'paid', refunded_at = NULL WHERE id = ? AND status = 'refunded'")
      .bind(row.id).run();
    console.error("[concierge] refund_failed");
    return "failed";
  }
  try { await sendConciergeMail("refunded", claimed); } catch { console.error("[concierge] refund_mail_failed"); }
  return "refunded";
}
