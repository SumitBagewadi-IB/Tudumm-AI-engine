-- A person's own broker account, connected on the broker's own login page. Read only: no order can be sent with it.
-- Holdings are never stored, only the broker's short-lived access token, encrypted.
CREATE TABLE IF NOT EXISTS broker_links (
  user_id    TEXT NOT NULL REFERENCES users (id),
  broker     TEXT NOT NULL,
  account    TEXT NOT NULL,                    -- masked, e.g. AB••34
  token_ct   TEXT NOT NULL,
  token_iv   TEXT NOT NULL,
  token_kid  TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  PRIMARY KEY (user_id, broker)
) WITHOUT ROWID;

-- One login in progress. Used once, gone after 10 minutes.
CREATE TABLE IF NOT EXISTS broker_link_states (
  state_hash TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  broker     TEXT NOT NULL,
  expires_at TEXT NOT NULL
) WITHOUT ROWID;

-- Who asked to be told when a broker can be connected.
CREATE TABLE IF NOT EXISTS broker_wishes (
  user_id    TEXT NOT NULL REFERENCES users (id),
  broker     TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, broker)
) WITHOUT ROWID;
