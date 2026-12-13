-- Push OD4: subscription revenue for the business probe (shared/plans/push-localley.md OD4, localley-decisions.md 2026-12-13).
-- Additive: one new table, nothing else reads or changes. The signed Stripe webhook inserts one row per paid invoice
-- (invoice.paid / invoice.payment_succeeded) with INSERT OR IGNORE, so the two events and Stripe retries keep one row.
-- owner_id is the billing owner (legacy_subscriptions.ownerId, joined to identity_links by the probe). No email, no card data.
-- Rollback: DROP TABLE billing_invoices (no other table references it).
CREATE TABLE IF NOT EXISTS billing_invoices (
  id TEXT PRIMARY KEY NOT NULL CHECK (substr(id, 1, 3) = 'in_' AND length(id) <= 255),
  owner_id TEXT NOT NULL CHECK (length(owner_id) BETWEEN 1 AND 256),
  subscription_id TEXT CHECK (subscription_id IS NULL OR length(subscription_id) <= 255),
  amount_paid INTEGER NOT NULL CHECK (amount_paid >= 0),
  currency TEXT NOT NULL CHECK (length(currency) = 3),
  livemode INTEGER NOT NULL CHECK (livemode IN (0, 1)),
  paid_at INTEGER NOT NULL,
  recorded_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS billing_invoices_paid_at ON billing_invoices (paid_at);
