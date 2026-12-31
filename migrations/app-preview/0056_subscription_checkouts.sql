-- One pending Stripe request per customer, independent of subscription and access data.
CREATE TABLE subscription_checkouts (
  customer_id TEXT PRIMARY KEY NOT NULL,
  request_id TEXT NOT NULL,
  selection TEXT,
  session_id TEXT,
  holder TEXT NOT NULL,
  locked_until INTEGER NOT NULL
);
