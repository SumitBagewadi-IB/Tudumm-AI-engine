-- Practice portfolio: pretend money, real prices. Prices are always set by the server, never sent by a browser.
CREATE TABLE practice_accounts (
  user_id    TEXT PRIMARY KEY REFERENCES users (id),
  cash       REAL NOT NULL,              -- what they started with
  nifty      REAL,                       -- NIFTY 50 at that moment, to compare with
  started_at TEXT NOT NULL
);
CREATE TABLE practice_trades (
  id         TEXT PRIMARY KEY,           -- made by the browser, so a repeated order is one order
  user_id    TEXT NOT NULL REFERENCES users (id),
  symbol     TEXT NOT NULL,
  qty        INTEGER NOT NULL,
  state      TEXT NOT NULL CHECK (state IN ('waiting', 'open', 'closing', 'closed')), -- waiting to buy, held, waiting to sell, sold
  due        TEXT,                       -- first trading day a waiting order can fill, YYYY-MM-DD
  ref        REAL NOT NULL,              -- latest price when it was ordered; sets cash aside until it fills
  buy        REAL,
  bought_on  TEXT,
  paid       REAL,                       -- rupees paid for the shares, before charges
  stop       REAL,                       -- Safe price
  target     REAL,
  sell       REAL,
  sold_on    TEXT,
  sold_by    TEXT CHECK (sold_by IN ('you', 'safe', 'target')),
  charges    REAL NOT NULL DEFAULT 0,
  mark       REAL,                       -- last closing price seen, to notice a share split
  mark_on    TEXT,
  reason     TEXT,
  lesson     TEXT,
  rev        INTEGER NOT NULL DEFAULT 0, -- goes up with every change, so two at once can't both win
  created_at TEXT NOT NULL
);
CREATE INDEX idx_practice_user ON practice_trades (user_id, created_at);
CREATE INDEX idx_practice_state ON practice_trades (state) WHERE state <> 'closed';
