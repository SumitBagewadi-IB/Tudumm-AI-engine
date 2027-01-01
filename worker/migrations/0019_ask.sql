-- Answers people marked helpful or not, so the owner can see what Tudu should learn next. No user is stored.
CREATE TABLE ask_feedback (
  id         INTEGER PRIMARY KEY,
  created_at TEXT NOT NULL,
  good       INTEGER NOT NULL CHECK (good IN (0, 1)),
  question   TEXT NOT NULL,
  answer     TEXT NOT NULL,
  topics     TEXT NOT NULL DEFAULT ''
);
