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
// Push OD6b (advisor P2): Stripe lists by invoice `created`, not paid date. A card retry can pay an invoice days after
// it was created, so the window covers Stripe's longest smart-retry period (up to ~4 weeks) plus margin. Still one call.
export const RECONCILE_WINDOW_DAYS = 35;

type ReconcileInvoice = Pick<Stripe.Invoice,
  "id" | "status" | "amount_paid" | "currency" | "livemode" | "status_transitions" | "created" | "customer"> & {
  subscription?: string | { id: string } | null;
  parent?: { subscription_details?: { subscription?: string | { id: string } | null; metadata?: Record<string, string> | null } | null } | null;
};

export interface ReconcileDeps {
  /** One Stripe page of paid invoices created at or after `sinceSec`, at most `limit` items (Stripe list shape). */
  listPaidInvoices(sinceSec: number, limit: number): Promise<{ data: ReconcileInvoice[]; has_more?: boolean }>;
  /** The app user id bound to a Stripe customer, or null when none is bound. Throws when the lookup is unavailable. */
  ownerForCustomer(customerId: string): Promise<string | null>;
  db: InvoiceDb | null;
  nowSec: number;
}

export interface ReconcileResult {
  listed: number;
  written: number;
  skipped: number;
  /** Lookup or insert errors: the cron route answers 500 so the run is not green. */
  failed: number;
  /** Stripe had more paid invoices in the window than one page: some may be unchecked. */
  hasMore: boolean;
}

const LOOKUP_FAILED = Symbol("lookup_failed");

function refId(ref: string | { id: string } | null | undefined): string | null {
  return typeof ref === "string" ? ref : ref?.id ?? null;
}

export async function reconcilePaidInvoices(deps: ReconcileDeps): Promise<ReconcileResult> {
  const since = deps.nowSec - RECONCILE_WINDOW_DAYS * 86_400;
  const page = await deps.listPaidInvoices(since, RECONCILE_MAX_INVOICES);
  const listed = page.data.slice(0, RECONCILE_MAX_INVOICES);
  const owners = new Map<string, Promise<string | null | typeof LOOKUP_FAILED>>();
  const result: ReconcileResult = {
    listed: listed.length, written: 0, skipped: 0, failed: 0,
    hasMore: page.has_more === true || page.data.length > RECONCILE_MAX_INVOICES,
  };

  for (const invoice of listed) {
    const subscriptionId = refId(invoice.subscription) ?? refId(invoice.parent?.subscription_details?.subscription);
    if (!subscriptionId) { result.skipped += 1; continue; }

    let owner: string | null = invoice.parent?.subscription_details?.metadata?.clerk_user_id ?? null;
    if (!owner) {
      const customerId = refId(invoice.customer as string | { id: string } | null);
      if (!customerId) { result.skipped += 1; continue; }
      if (!owners.has(customerId)) owners.set(customerId, deps.ownerForCustomer(customerId).catch(() => LOOKUP_FAILED));
      const found = await owners.get(customerId)!;
      if (found === LOOKUP_FAILED) { result.failed += 1; continue; }
      owner = found;
    }

    const row = owner ? paidInvoiceRow(invoice, owner, subscriptionId) : null;
    if (!row) { result.skipped += 1; continue; }
    if (await recordPaidInvoice(deps.db, row, deps.nowSec)) result.written += 1;
    else result.failed += 1;
  }
  return result;
}
