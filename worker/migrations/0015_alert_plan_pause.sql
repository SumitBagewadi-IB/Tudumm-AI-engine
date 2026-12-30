-- 1 = switched off by us because the plan ended, not by the person. It comes back on when a plan starts again.
ALTER TABLE alerts ADD COLUMN plan_paused INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_alerts_plan_paused ON alerts (user_id) WHERE plan_paused = 1;
