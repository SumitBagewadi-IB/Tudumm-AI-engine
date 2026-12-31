-- Phone notifications: one row per browser that allowed them. Used only while the sign-in that made it is current.
CREATE TABLE push_subs (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users (id),
  session_id TEXT NOT NULL,
  endpoint   TEXT NOT NULL UNIQUE,   -- the browser maker's delivery address
  p256dh     TEXT NOT NULL,
  auth       TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_push_subs_user ON push_subs (user_id, created_at);

-- Refer a friend. No foreign key on friend_id: it is replaced by a random value when that person deletes their account.
CREATE TABLE ref_codes (
  user_id    TEXT PRIMARY KEY REFERENCES users (id),
  code       TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
) WITHOUT ROWID;
CREATE TABLE referrals (
  friend_id   TEXT PRIMARY KEY,
  referrer_id TEXT NOT NULL REFERENCES users (id),
  joined_at   TEXT NOT NULL,
  trial_at    TEXT,                          -- when the friend started their free trial
  reward_days INTEGER NOT NULL DEFAULT 0,    -- free days this earned the referrer
  rewarded_at TEXT                           -- when those days were added to their plan
) WITHOUT ROWID;
CREATE INDEX idx_referrals_referrer ON referrals (referrer_id, trial_at);
CREATE INDEX idx_referrals_waiting ON referrals (trial_at) WHERE reward_days > 0 AND rewarded_at IS NULL;
