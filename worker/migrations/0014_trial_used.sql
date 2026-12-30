-- Which email addresses have used the free trial, as a one-way hash. Outlives account deletion, so deleting an
-- account and signing up again doesn't start another trial.
CREATE TABLE IF NOT EXISTS trials_used (
  email_hash TEXT PRIMARY KEY,
  used_at    TEXT NOT NULL
) WITHOUT ROWID;
