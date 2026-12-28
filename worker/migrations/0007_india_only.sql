-- 0007_india_only.sql — Tudumm covers Indian markets only.
-- Removes stored market data and settings for everything else. The public record (live_signals, signal_events,
-- live_ledger) is left alone: the hash chain only verifies as a whole, and the app shows Indian results only.
-- Apply AFTER the India-only Worker is live, or the old one writes some of these rows again.

DELETE FROM candles WHERE symbol NOT IN (SELECT symbol FROM instruments WHERE market = 'IN');
DELETE FROM quotes WHERE symbol <> 'INDIAVIX' AND symbol NOT IN (SELECT symbol FROM instruments WHERE market = 'IN');
DELETE FROM engine_state WHERE symbol NOT IN (SELECT symbol FROM instruments WHERE market = 'IN');
DELETE FROM snapshots WHERE key LIKE 'depth:%'
  OR (key LIKE 'ctx:%' AND key <> 'ctx:IN')
  OR (key LIKE 'deriv:%' AND substr(key, 7) NOT IN (SELECT symbol FROM instruments WHERE market = 'IN'))
  OR (key LIKE 'fund:%' AND substr(key, 6) NOT IN (SELECT symbol FROM instruments WHERE market = 'IN'))
  OR key IN ('meta:watchdog:crypto', 'meta:runner:us-daily', 'meta:runner:fx-backfill', 'meta:runner:live-crypto');
DELETE FROM source_health WHERE source NOT IN ('nse-archives', '5paisa');
DELETE FROM strategies WHERE market <> 'IN';

-- Saved lists and alerts on instruments that no longer exist ('*' alerts mean "everything I watch").
DELETE FROM watchlist WHERE symbol NOT IN (SELECT symbol FROM instruments WHERE market = 'IN');
DELETE FROM tracked WHERE symbol NOT IN (SELECT symbol FROM instruments WHERE market = 'IN');
DELETE FROM alerts WHERE symbol <> '*' AND symbol NOT IN (SELECT symbol FROM instruments WHERE market = 'IN');
UPDATE profiles SET markets = '["IN"]' WHERE markets <> '["IN"]';

DELETE FROM instruments WHERE market <> 'IN';
