-- Push N2 / TS3 (agent decides, Nils 2026-12-10 solve-don't-ask; additive, no existing row changes):
-- one row per Stripe checkout session that already counted checkout_paid, so a Stripe webhook retry
-- does not count the same payment twice. Only the Stripe session id and the day; no user data.
-- Rollback: DROP TABLE stripe_funnel_receipts; (the webhook then counts as before, once per delivery).
CREATE TABLE IF NOT EXISTS stripe_funnel_receipts (
  session_id TEXT PRIMARY KEY CHECK (length(session_id) BETWEEN 1 AND 255),
  day TEXT NOT NULL CHECK (length(day) = 10)
) WITHOUT ROWID;
