-- The newest price of every tracked instrument. The live runner writes one row with all current prices every
-- few seconds (snapshots 'live:prices') and copies them into quotes only every few minutes, which keeps a full
-- session inside the database's daily write allowance. Read prices from this view, not from quotes: it takes
-- each instrument's price from whichever of the two traded last.
CREATE VIEW IF NOT EXISTS quotes_now AS
SELECT symbol,
  CASE WHEN n THEN json_extract(x, '$.p') ELSE price END AS price,
  CASE WHEN n THEN COALESCE(json_extract(x, '$.pc'), prev_close) ELSE prev_close END AS prev_close,
  CASE WHEN n THEN json_extract(x, '$.c') ELSE change_pct END AS change_pct,
  CASE WHEN n THEN COALESCE(json_extract(x, '$.d[0]'), day_open) ELSE day_open END AS day_open,
  CASE WHEN n THEN COALESCE(json_extract(x, '$.d[1]'), day_high) ELSE day_high END AS day_high,
  CASE WHEN n THEN COALESCE(json_extract(x, '$.d[2]'), day_low) ELSE day_low END AS day_low,
  CASE WHEN n THEN COALESCE(json_extract(x, '$.d[3]'), volume) ELSE volume END AS volume,
  CASE WHEN n THEN strftime('%Y-%m-%dT%H:%M:%S.000Z', json_extract(x, '$.a'), 'unixepoch') ELSE as_of END AS as_of,
  CASE WHEN n THEN '5paisa' ELSE source END AS source,
  CASE WHEN n THEN live_at ELSE updated_at END AS updated_at
FROM (
  SELECT *, COALESCE(json_extract(x, '$.p') > 0 AND json_extract(x, '$.a') > CAST(strftime('%s', as_of) AS INTEGER), 0) AS n
  FROM (
    SELECT q.*, s.updated_at AS live_at, json_extract(s.json, '$.q."' || q.symbol || '"') AS x
    FROM quotes q LEFT JOIN snapshots s ON s.key = 'live:prices'
  )
);
