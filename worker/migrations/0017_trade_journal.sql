-- Trade journal: what a person bought or sold, typed in by them. The id comes from their browser, so a repeated save is one trade.
CREATE TABLE journal (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users (id),
  symbol     TEXT NOT NULL,
  kind       TEXT NOT NULL CHECK (kind IN ('share', 'future', 'option')),
  contract   TEXT,                       -- e.g. RELIANCE 25 JAN 1220 CE
  side       TEXT NOT NULL CHECK (side IN ('buy', 'sell')),
  qty        REAL NOT NULL,              -- units, not lots
  entry      REAL NOT NULL,
  stop       REAL,                       -- the stop planned at the start
  target     REAL,
  opened_on  TEXT NOT NULL,              -- YYYY-MM-DD, India
  exit_price REAL,                       -- null while the trade is open
  closed_on  TEXT,
  charges    REAL NOT NULL DEFAULT 0,
  reason     TEXT,
  lesson     TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK ((exit_price IS NULL) = (closed_on IS NULL))
);
CREATE INDEX idx_journal_user ON journal (user_id, opened_on);
