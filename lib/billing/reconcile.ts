/**
 * Push OD6: daily backfill of paid subscription invoices into D1 billing_invoices (advisor post-release review of
 * OD4: a failed webhook insert still returns 200, so Stripe never retries and the row would be lost).
 *
 * Bounded by design (Cloudflare cost safety): one Stripe list call per run (one page, max 100 invoices), one owner
 * lookup per distinct customer, no retry, no re-scheduling. It runs inside the existing daily 03:00 UTC Cron Trigger.
 * INSERT OR IGNORE on the invoice id keeps it idempotent with the webhook and with earlier runs.
 */
import type Stripe from "stripe";
import { paidInvoiceRow, recordPaidInvoice, type InvoiceDb } from "./invoices";

export const RECONCILE_MAX_INVOICES = 100;
export const RECONCILE_WINDOW_DAYS = 3;

type ReconcileInvoice = Pick<Stripe.Invoice,
  "id" | "status" | "amount_paid" | "currency" | "livemode" | "status_transitions" | "created" | "customer"> & {
  subscription?: string | { id: string } | null;
  parent?: { subscription_details?: { subscription?: string | { id: string } | null; metadata?: Record<string, string> | null } | null } | null;
};

export interface ReconcileDeps {
  /** One Stripe page of paid invoices created at or after `sinceSec`, at most `limit` items. */
  listPaidInvoices(sinceSec: number, limit: number): Promise<ReconcileInvoice[]>;
  /** The app user id bound to a Stripe customer, or null. May throw (lookup unavailable). */
  ownerForCustomer(customerId: string): Promise<string | null>;
  db: InvoiceDb | null;
  nowSec: number;
}

export interface ReconcileResult {
  listed: number;
  written: number;
  skipped: number;
  failed: number;
}

function refId(ref: string | { id: string } | null | undefined): string | null {
  return typeof ref === "string" ? ref : ref?.id ?? null;
}

export async function reconcilePaidInvoices(deps: ReconcileDeps): Promise<ReconcileResult> {
  const since = deps.nowSec - RECONCILE_WINDOW_DAYS * 86_400;
  const listed = (await deps.listPaidInvoices(since, RECONCILE_MAX_INVOICES)).slice(0, RECONCILE_MAX_INVOICES);
  const owners = new Map<string, Promise<string | null>>();
  const result: ReconcileResult = { listed: listed.length, written: 0, skipped: 0, failed: 0 };

  for (const invoice of listed) {
    const subscriptionId = refId(invoice.subscription) ?? refId(invoice.parent?.subscription_details?.subscription);
    if (!subscriptionId) { result.skipped += 1; continue; }

    let owner: string | null = invoice.parent?.subscription_details?.metadata?.clerk_user_id ?? null;
    if (!owner) {
      const customerId = refId(invoice.customer as string | { id: string } | null);
      if (!customerId) { result.skipped += 1; continue; }
      if (!owners.has(customerId)) owners.set(customerId, deps.ownerForCustomer(customerId).catch(() => null));
      owner = await owners.get(customerId)!;
    }

    const row = owner ? paidInvoiceRow(invoice, owner, subscriptionId) : null;
    if (!row) { result.skipped += 1; continue; }
    if (await recordPaidInvoice(deps.db, row, deps.nowSec)) result.written += 1;
    else result.failed += 1;
  }
  return result;
}
