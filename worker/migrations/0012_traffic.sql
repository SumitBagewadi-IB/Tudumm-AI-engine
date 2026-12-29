-- Where each account came from: the first visit's source, kept once and never changed.
CREATE TABLE IF NOT EXISTS user_sources (
  user_id    TEXT PRIMARY KEY REFERENCES users (id),
  source     TEXT NOT NULL,
  campaign   TEXT,
  created_at TEXT NOT NULL
) WITHOUT ROWID;

-- The free nightly list by email. A row exists only while someone wants it: leaving deletes it, and an address
-- that is never confirmed is deleted after 7 days.
CREATE TABLE IF NOT EXISTS nightly_subscribers (
  email          TEXT PRIMARY KEY,
  token          TEXT NOT NULL UNIQUE,          -- in the confirm and unsubscribe links
  confirmed_at   TEXT,                          -- NULL until the link in the first email is used
  consent_at     TEXT NOT NULL,
  consent_text   TEXT NOT NULL,                 -- the exact words agreed to
  source         TEXT,
  created_at     TEXT NOT NULL,
  last_list      TEXT                           -- date of the last list sent, YYYY-MM-DD
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_nightly_confirmed ON nightly_subscribers (confirmed_at);
