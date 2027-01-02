/**
 * Push OD4: one D1 row per paid Stripe subscription invoice (migrations/app-preview/0054), so the business probe can
 * report exact revenue, previous-30-day revenue and repeat payers. Written by the signed webhook only, after the
 * subscription write. ON CONFLICT on the invoice id: invoice.paid and invoice.payment_succeeded for the same
 * invoice, and every Stripe retry, keep one row. The webhook requests redelivery on failure without revoking access.
 */
import type Stripe from "stripe";

export interface InvoiceStatement {
  bind(...values: unknown[]): InvoiceStatement;
  run(): Promise<unknown>;
}
export interface InvoiceDb {
  prepare(query: string): InvoiceStatement;
}

const contextSymbol = Symbol.for("__cloudflare-context__");

/** Production binds APP_DB; the preview Worker binds APP_DATA_PREVIEW_DB. */
export function invoiceDb(): InvoiceDb | null {
  const env = (globalThis as Record<symbol, { env?: Record<string, unknown> } | undefined>)[contextSymbol]?.env;
  const db = env?.APP_DB ?? env?.APP_DATA_PREVIEW_DB;
  return db && typeof db === "object" && "prepare" in db && typeof db.prepare === "function" ? (db as InvoiceDb) : null;
}

export interface PaidInvoiceRow {
  id: string;
  ownerId: string;
  subscriptionId: string | null;
  amountPaid: number;
  currency: string;
  livemode: 0 | 1;
  paidAt: number;
}

/** Pure: the row to store, or null when the invoice is not a paid, well-formed Stripe invoice. */
export function paidInvoiceRow(
  invoice: Pick<Stripe.Invoice, "id" | "status" | "amount_paid" | "currency" | "livemode" | "status_transitions" | "created">,
  ownerId: string,
  subscriptionId: string | null,
): PaidInvoiceRow | null {
  const id = invoice.id;
  if (typeof id !== "string" || !id.startsWith("in_") || id.length > 255) return null;
  if (invoice.status !== "paid") return null;
  if (typeof ownerId !== "string" || !ownerId || ownerId.length > 256) return null;
  const amount = invoice.amount_paid;
  if (!Number.isSafeInteger(amount) || amount < 0) return null;
  const currency = typeof invoice.currency === "string" ? invoice.currency.toLowerCase() : "";
  if (!/^[a-z]{3}$/.test(currency)) return null;
  const paidAt = invoice.status_transitions?.paid_at ?? invoice.created;
  if (!Number.isSafeInteger(paidAt) || paidAt <= 0) return null;
  return { id, ownerId, subscriptionId: subscriptionId && subscriptionId.length <= 255 ? subscriptionId : null,
    amountPaid: amount, currency, livemode: invoice.livemode ? 1 : 0, paidAt };
}

/** Stores the row; returns false (and logs, without PII) when it cannot. Never throws. */
export async function recordPaidInvoice(db: InvoiceDb | null, row: PaidInvoiceRow | null, now = Math.floor(Date.now() / 1000)): Promise<boolean> {
  if (!row) return false;
  if (!db) { console.error(`[billing] invoice_record_skipped_no_db ${row.id}`); return false; }
  try {
    const result = await db.prepare(
      `INSERT INTO billing_invoices (id, owner_id, subscription_id, amount_paid, currency, livemode, paid_at, recorded_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`,
    ).bind(row.id, row.ownerId, row.subscriptionId, row.amountPaid, row.currency, row.livemode, row.paidAt, now).run();
    if (result && typeof result === "object" && "success" in result && result.success === false) {
      throw new Error("Invoice insert failed");
    }
    return true;
  } catch {
    console.error(`[billing] invoice_record_failed ${row.id}`);
    return false;
  }
}
