-- CN1 Seoul table booking concierge (shared/plans/push-localley.md CN1, localley-decisions.md 2026-12-10).
-- Additive: one new table, nothing else reads or changes. A row starts 'pending_payment' when the form posts and
-- becomes 'paid' only from the signed Stripe webhook (checkout.session.completed, metadata.kind = concierge).
-- 'confirmed' and 'refunded' are set by the admin page or by the 48 h refund sweep. status_token is a random 64-hex
-- capability for the customer status page (sent only by email and the Stripe success URL).
-- Rollback: DROP TABLE reservation_requests (no other table references it).
CREATE TABLE IF NOT EXISTS reservation_requests (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36),
  status_token TEXT NOT NULL UNIQUE CHECK (length(status_token) = 64),
  email TEXT NOT NULL CHECK (email = lower(email) AND length(email) BETWEEN 3 AND 254),
  city TEXT NOT NULL DEFAULT 'seoul' CHECK (city IN ('seoul')),
  venue TEXT NOT NULL CHECK (length(venue) BETWEEN 2 AND 300),
  visit_date TEXT NOT NULL CHECK (length(visit_date) = 10),
  time_window TEXT NOT NULL CHECK (length(time_window) BETWEEN 1 AND 40),
  party_size INTEGER NOT NULL CHECK (party_size BETWEEN 1 AND 20),
  note TEXT CHECK (note IS NULL OR length(note) <= 500),
  status TEXT NOT NULL CHECK (status IN ('pending_payment', 'paid', 'confirmed', 'refunded')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  currency TEXT NOT NULL DEFAULT 'usd' CHECK (currency = 'usd'),
  stripe_session_id TEXT UNIQUE,
  payment_intent TEXT,
  confirm_note TEXT CHECK (confirm_note IS NULL OR length(confirm_note) <= 500),
  created_at INTEGER NOT NULL,
  paid_at INTEGER,
  notified_at INTEGER,
  confirmed_at INTEGER,
  refunded_at INTEGER
);
CREATE INDEX IF NOT EXISTS reservation_requests_status_paid ON reservation_requests (status, paid_at);
