-- Free Pro trial (once per account) and "tell me when this plan opens" requests.
CREATE TABLE plan_trials (
  user_id    TEXT PRIMARY KEY REFERENCES users (id),
  plan       TEXT NOT NULL CHECK (plan IN ('pro')),
  started_at TEXT NOT NULL,
  ends_at    TEXT NOT NULL
);

CREATE TABLE plan_interest (
  user_id     TEXT NOT NULL REFERENCES users (id),
  plan        TEXT NOT NULL CHECK (plan IN ('pro', 'elite')),
  source      TEXT,                                    -- where they asked from, e.g. 'alerts'
  created_at  TEXT NOT NULL,
  notified_at TEXT,                                    -- set when they were told payments are open
  PRIMARY KEY (user_id, plan)
);
CREATE INDEX idx_plan_interest_due ON plan_interest (plan) WHERE notified_at IS NULL;

-- Dodo Payments joins the allowed providers (SQLite can't change a CHECK in place).
CREATE TABLE payments_new (
  id           TEXT PRIMARY KEY,
  user_id      TEXT,
  provider     TEXT NOT NULL CHECK (provider IN ('razorpay', 'stripe', 'dodo')),
  provider_ref TEXT NOT NULL,
  amount_minor INTEGER NOT NULL,
  currency     TEXT NOT NULL,
  plan         TEXT,
  status       TEXT NOT NULL,                             -- captured | orphaned | refunded
  created_at   TEXT NOT NULL,
  raw          TEXT                                       -- JSON subset of the provider event (no card data is ever sent to us)
);
INSERT INTO payments_new SELECT id, user_id, provider, provider_ref, amount_minor, currency, plan, status, created_at, raw FROM payments;
DROP TABLE payments;
ALTER TABLE payments_new RENAME TO payments;
CREATE UNIQUE INDEX uq_payments_ref ON payments (provider, provider_ref);
CREATE INDEX idx_payments_user ON payments (user_id, created_at);
