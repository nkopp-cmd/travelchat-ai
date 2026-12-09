-- Spot rooms, reviews and "here now" check-ins (shared/plans/localley-spot-live-community.md item 1).
-- Additive only: five new empty tables + four nullable/defaulted columns on spot_reviews; existing rows keep their
-- values. D1-only like 0041-0043: not journaled.
-- Photos live in R2 (COMMUNITY_MEDIA, EU) as re-encoded WebP/AVIF without EXIF; rows store keys only.
-- ai_* columns follow 0045: a back-office job on the agent host reviews new rows after posting.
-- Positions are never stored: a check-in keeps only spot, user and expiry.
-- Rollback: DROP TABLE ugc_reports, spot_checkins, spot_review_images, spot_message_images, spot_messages
-- (children first); DROP INDEX spot_reviews_unreviewed; the four spot_reviews columns may stay (old code ignores them).

CREATE TABLE IF NOT EXISTS spot_messages (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36),
  spot_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  author_name TEXT NOT NULL CHECK (length(author_name) BETWEEN 1 AND 80),
  body TEXT NOT NULL CHECK (length(body) <= 1000),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  hidden INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0, 1)),
  ai_reviewed_at TEXT,
  ai_verdict TEXT CHECK (ai_verdict IS NULL OR ai_verdict IN ('allow', 'hide')),
  ai_reason TEXT
);
CREATE INDEX IF NOT EXISTS spot_messages_spot ON spot_messages (spot_id, hidden, created_at DESC);
CREATE INDEX IF NOT EXISTS spot_messages_user ON spot_messages (user_id, created_at);
CREATE INDEX IF NOT EXISTS spot_messages_unreviewed ON spot_messages (ai_reviewed_at) WHERE ai_reviewed_at IS NULL;

CREATE TABLE IF NOT EXISTS spot_message_images (
  message_id TEXT NOT NULL REFERENCES spot_messages(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position BETWEEN 0 AND 3),
  r2_key TEXT NOT NULL CHECK (r2_key GLOB 'rooms/*'),
  w INTEGER NOT NULL CHECK (w BETWEEN 1 AND 10000),
  h INTEGER NOT NULL CHECK (h BETWEEN 1 AND 10000),
  hidden INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0, 1)),
  PRIMARY KEY (message_id, position)
);

-- Reviews already live in spot_reviews (0038: rating 1-5, comment, UNIQUE spot_id + clerk_user_id). Item 6 extends
-- that table instead of a second one: a hide flag and the 0045 AI review columns. Existing rows get hidden = 0.
ALTER TABLE spot_reviews ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0, 1));
ALTER TABLE spot_reviews ADD COLUMN ai_reviewed_at TEXT;
ALTER TABLE spot_reviews ADD COLUMN ai_verdict TEXT CHECK (ai_verdict IS NULL OR ai_verdict IN ('allow', 'hide'));
ALTER TABLE spot_reviews ADD COLUMN ai_reason TEXT;
CREATE INDEX IF NOT EXISTS spot_reviews_unreviewed ON spot_reviews (ai_reviewed_at) WHERE ai_reviewed_at IS NULL;

CREATE TABLE IF NOT EXISTS spot_review_images (
  review_id TEXT NOT NULL REFERENCES spot_reviews(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position BETWEEN 0 AND 5),
  r2_key TEXT NOT NULL CHECK (r2_key GLOB 'reviews/*'),
  w INTEGER NOT NULL CHECK (w BETWEEN 1 AND 10000),
  h INTEGER NOT NULL CHECK (h BETWEEN 1 AND 10000),
  hidden INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0, 1)),
  PRIMARY KEY (review_id, position)
);

-- One live check-in per user and spot; a new check-in replaces the old one (upsert on the key).
CREATE TABLE IF NOT EXISTS spot_checkins (
  spot_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  expires_at INTEGER NOT NULL CHECK (typeof(expires_at) = 'integer'),
  PRIMARY KEY (spot_id, user_id)
);
CREATE INDEX IF NOT EXISTS spot_checkins_live ON spot_checkins (spot_id, expires_at);
CREATE INDEX IF NOT EXISTS spot_checkins_expiry ON spot_checkins (expires_at);

-- Reports on any spot-room or review item. Two open reports from different users hide the item until checked.
CREATE TABLE IF NOT EXISTS ugc_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  target_type TEXT NOT NULL CHECK (target_type IN ('message', 'message_image', 'review', 'review_image')),
  target_id TEXT NOT NULL CHECK (length(target_id) BETWEEN 1 AND 48),
  reporter_id TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('spam', 'abuse', 'unsafe', 'nudity', 'personal_data', 'wrong', 'other')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  resolved_at TEXT,
  UNIQUE (reporter_id, target_type, target_id)
);
CREATE INDEX IF NOT EXISTS ugc_reports_target ON ugc_reports (target_type, target_id, resolved_at);
CREATE INDEX IF NOT EXISTS ugc_reports_open ON ugc_reports (resolved_at, created_at);
