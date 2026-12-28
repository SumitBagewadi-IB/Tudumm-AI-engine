-- Trade room and invest room. Apply BEFORE deploying the Worker that serves /api/v1/rooms/*. Purely additive.

-- Analyst commentary on an open call (their own, or one from the engine). It never changes the call's
-- recorded levels or result. Append-only: the owner can hide a post, nobody can rewrite one.
CREATE TABLE call_updates (
  id              TEXT PRIMARY KEY,
  signal_id       TEXT NOT NULL REFERENCES live_signals (id),
  symbol          TEXT NOT NULL,
  analyst_id      TEXT NOT NULL REFERENCES analysts (id),
  analyst_name    TEXT NOT NULL,
  analyst_reg_no  TEXT,
  body            TEXT NOT NULL,
  created_at      TEXT NOT NULL,
  hidden_at       TEXT
);
CREATE INDEX idx_call_updates_signal ON call_updates (signal_id, created_at);
CREATE INDEX idx_call_updates_created ON call_updates (created_at);

-- Calls a user follows in the trade room. Kept after the call closes, so their results stay visible
-- (the older `tracked` list follows whatever call is current for a symbol and forgets closed ones).
CREATE TABLE room_follows (
  user_id    TEXT NOT NULL REFERENCES users (id),
  signal_id  TEXT NOT NULL REFERENCES live_signals (id),
  added_at   TEXT NOT NULL,
  PRIMARY KEY (user_id, signal_id)
);
CREATE INDEX idx_room_follows_signal ON room_follows (signal_id);

-- Long-term research ideas, written by analysts.
CREATE TABLE invest_ideas (
  id              TEXT PRIMARY KEY,
  symbol          TEXT NOT NULL,
  market          TEXT NOT NULL,
  analyst_id      TEXT NOT NULL REFERENCES analysts (id),
  analyst_name    TEXT NOT NULL,
  analyst_reg_no  TEXT,
  disclosure      TEXT NOT NULL,
  title           TEXT NOT NULL,
  thesis          TEXT NOT NULL,
  risks           TEXT NOT NULL,
  invalidation    TEXT NOT NULL,
  horizon_months  INTEGER NOT NULL CHECK (horizon_months BETWEEN 6 AND 120),
  first_stance    TEXT NOT NULL CHECK (first_stance IN ('buy', 'hold', 'reduce')),
  price           REAL NOT NULL CHECK (price > 0),        -- last price when it was published
  price_as_of     TEXT NOT NULL,
  published_at    TEXT NOT NULL,
  -- current state
  stance          TEXT NOT NULL CHECK (stance IN ('buy', 'hold', 'reduce')),
  review_by       TEXT NOT NULL,                          -- YYYY-MM-DD
  status          TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed')),
  closed_at       TEXT,
  close_reason    TEXT,
  close_price     REAL,
  close_price_as_of TEXT,
  updated_at      TEXT NOT NULL,
  hidden_at       TEXT
);
CREATE UNIQUE INDEX uq_invest_ideas_active ON invest_ideas (analyst_id, symbol) WHERE status = 'active' AND hidden_at IS NULL;
CREATE INDEX idx_invest_ideas_status ON invest_ideas (status, published_at);

CREATE TABLE idea_updates (
  id            TEXT PRIMARY KEY,
  idea_id       TEXT NOT NULL REFERENCES invest_ideas (id),
  analyst_name  TEXT NOT NULL,
  stance        TEXT NOT NULL CHECK (stance IN ('buy', 'hold', 'reduce')),
  body          TEXT NOT NULL,
  price         REAL,
  price_as_of   TEXT,
  created_at    TEXT NOT NULL,
  hidden_at     TEXT
);
CREATE INDEX idx_idea_updates_idea ON idea_updates (idea_id, created_at);
CREATE INDEX idx_idea_updates_created ON idea_updates (created_at);

CREATE TABLE idea_saves (
  user_id   TEXT NOT NULL REFERENCES users (id),
  idea_id   TEXT NOT NULL REFERENCES invest_ideas (id),
  added_at  TEXT NOT NULL,
  PRIMARY KEY (user_id, idea_id)
);
CREATE INDEX idx_idea_saves_idea ON idea_saves (idea_id);

-- One row per lot the user says they bought. Entered by hand; Tudumm places no orders.
CREATE TABLE holdings (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users (id),
  symbol      TEXT NOT NULL,
  idea_id     TEXT REFERENCES invest_ideas (id),
  qty         REAL NOT NULL CHECK (qty > 0),
  buy_price   REAL NOT NULL CHECK (buy_price > 0),
  bought_on   TEXT NOT NULL,                              -- YYYY-MM-DD
  note        TEXT,
  sell_price  REAL CHECK (sell_price > 0),
  sold_on     TEXT,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  CHECK ((sell_price IS NULL) = (sold_on IS NULL))
);
CREATE INDEX idx_holdings_user ON holdings (user_id, bought_on);
CREATE INDEX idx_holdings_idea ON holdings (idea_id) WHERE idea_id IS NOT NULL;

-- What was published can't be rewritten or erased; only the current-state columns may change.
CREATE TRIGGER invest_ideas_frozen BEFORE UPDATE OF id, symbol, market, analyst_id, analyst_name, analyst_reg_no, disclosure, title, thesis, risks, invalidation, horizon_months, first_stance, price, price_as_of, published_at ON invest_ideas
BEGIN SELECT RAISE(ABORT, 'idea_is_published'); END;
CREATE TRIGGER invest_ideas_closed BEFORE UPDATE OF status, stance, closed_at, close_price, close_price_as_of, close_reason ON invest_ideas WHEN OLD.status = 'closed'
BEGIN SELECT RAISE(ABORT, 'idea_is_closed'); END;
CREATE TRIGGER invest_ideas_no_delete BEFORE DELETE ON invest_ideas
BEGIN SELECT RAISE(ABORT, 'idea_is_published'); END;
CREATE TRIGGER idea_updates_frozen BEFORE UPDATE OF id, idea_id, analyst_name, stance, body, price, price_as_of, created_at ON idea_updates
BEGIN SELECT RAISE(ABORT, 'update_is_published'); END;
CREATE TRIGGER idea_updates_no_delete BEFORE DELETE ON idea_updates
BEGIN SELECT RAISE(ABORT, 'update_is_published'); END;
CREATE TRIGGER call_updates_frozen BEFORE UPDATE OF id, signal_id, symbol, analyst_id, analyst_name, analyst_reg_no, body, created_at ON call_updates
BEGIN SELECT RAISE(ABORT, 'update_is_published'); END;
CREATE TRIGGER call_updates_no_delete BEFORE DELETE ON call_updates
BEGIN SELECT RAISE(ABORT, 'update_is_published'); END;
