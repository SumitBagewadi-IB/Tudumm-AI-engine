-- How each stock read on each trading day (bull, neutral or bear), written when the day is judged after the close.
CREATE TABLE mood_history (
  symbol TEXT NOT NULL,
  day    TEXT NOT NULL,                 -- YYYY-MM-DD, India
  side   TEXT NOT NULL CHECK (side IN ('bull', 'neutral', 'bear')),
  strong INTEGER NOT NULL DEFAULT 0,
  score  INTEGER NOT NULL,              -- -100 to 100
  PRIMARY KEY (symbol, day)
) WITHOUT ROWID;

-- A person's choices about when and what to be told. Quiet times are minutes after midnight in India.
CREATE TABLE alert_prefs (
  user_id    TEXT PRIMARY KEY REFERENCES users (id),
  mood       INTEGER NOT NULL DEFAULT 0 CHECK (mood IN (0, 1)),
  quiet_from INTEGER CHECK (quiet_from BETWEEN 0 AND 1439),
  quiet_to   INTEGER CHECK (quiet_to BETWEEN 0 AND 1439),
  updated_at TEXT NOT NULL,
  CHECK ((quiet_from IS NULL) = (quiet_to IS NULL))
) WITHOUT ROWID;
