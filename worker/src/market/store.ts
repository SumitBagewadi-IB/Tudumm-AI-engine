// Storage abstraction shared by the Worker (D1 binding) and the Node runner (wrangler d1 execute).
// Bulk writes use ONE prepared statement per table with a single JSON parameter expanded by
// json_each(), which keeps every invocation far below D1's per-invocation query limit (50 on the
// Free plan) and below the 100-bound-parameter limit, while staying fully parameterised.
import type { CandleRow, QuoteRow, SnapshotRow, SourceId } from "./types";

export type SqlVal = string | number | null;
export interface SqlStmt {
  sql: string;
  params: SqlVal[];
}
export type Row = Record<string, unknown>;

export interface MarketDb {
  /** Run several read statements in one round trip; results in order. */
  read(stmts: SqlStmt[]): Promise<Row[][]>;
  /** Run write statements as one atomic batch (D1) / one file (runner). */
  write(stmts: SqlStmt[]): Promise<void>;
}

export const stmt = (sql: string, ...params: SqlVal[]): SqlStmt => ({ sql, params });

export const ledgerHeadStmt = () => stmt(`SELECT seq, hash, at FROM live_ledger ORDER BY seq DESC LIMIT 1`);

export function d1Db(db: D1Database): MarketDb {
  return {
    async read(stmts) {
      if (!stmts.length) return [];
      const res = await db.batch(stmts.map((s) => db.prepare(s.sql).bind(...s.params)));
      return res.map((r) => (r.results ?? []) as Row[]);
    },
    async write(stmts) {
      if (!stmts.length) return;
      await db.batch(stmts.map((s) => db.prepare(s.sql).bind(...s.params)));
    },
  };
}

export async function readOne(db: MarketDb, s: SqlStmt): Promise<Row[]> {
  const [r] = await db.read([s]);
  return r ?? [];
}

const fin = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) ? x : null);

/* ---------------- bulk upserts (one statement each) ---------------- */

export function upsertCandles(rows: CandleRow[]): SqlStmt[] {
  if (!rows.length) return [];
  const out: SqlStmt[] = [];
  // chunk so the runner's inlined SQL stays under D1's 100 KB statement limit
  for (let i = 0; i < rows.length; i += 400) {
    const chunk = rows.slice(i, i + 400).map((r) => [r.symbol, r.tf, r.t, r.o, r.h, r.l, r.c, r.v]);
    out.push(
      stmt(
        `INSERT INTO candles (symbol, tf, t, o, h, l, c, v)
         SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'), json_extract(value, '$[3]'),
                json_extract(value, '$[4]'), json_extract(value, '$[5]'), json_extract(value, '$[6]'), json_extract(value, '$[7]')
         FROM json_each(?) WHERE true
         ON CONFLICT (symbol, tf, t) DO UPDATE SET o = excluded.o, h = excluded.h, l = excluded.l, c = excluded.c,
           v = CASE WHEN excluded.v > 0 THEN excluded.v ELSE candles.v END
         WHERE excluded.o <> candles.o OR excluded.h <> candles.h OR excluded.l <> candles.l OR excluded.c <> candles.c
           OR (excluded.v > 0 AND excluded.v IS NOT candles.v)`, // no volume from the broker for indices; NSE's file has it. Unchanged bars cost no write.
        JSON.stringify(chunk),
      ),
    );
  }
  return out;
}

/**
 * Keep the newest `keep` bars for each (symbol, tf). One DELETE per pair that walks the primary key
 * (symbol, tf, t) backwards to the cutoff, so D1 reads ~`keep` rows per pair. The old single
 * ROW_NUMBER() statement scanned the whole table on every call and, run on every live push, used up
 * the D1 free plan's daily read quota on its own (9.5M of 12.5M rows/day). Callers should still prune
 * only after large batches (backfills), not on every push.
 */
export function pruneCandles(pairs: { symbol: string; tf: string }[], keep = 400): SqlStmt[] {
  return pairs.map((p) =>
    stmt(
      `DELETE FROM candles WHERE symbol = ? AND tf = ? AND t < (SELECT t FROM candles WHERE symbol = ? AND tf = ? ORDER BY t DESC LIMIT 1 OFFSET ?)`,
      p.symbol,
      p.tf,
      p.symbol,
      p.tf,
      Math.max(0, keep - 1),
    ),
  );
}

// ON CONFLICT DO UPDATE, not INSERT OR REPLACE: replacing also rewrites the key index, which doubles the
// rows written, and these run every few seconds against D1's daily write quota.
// A delayed retry never overwrites a newer price.
export function upsertQuotes(rows: QuoteRow[], now: string): SqlStmt[] {
  if (!rows.length) return [];
  const data = rows.map((q) => [
    q.symbol,
    q.price,
    fin(q.prevClose),
    fin(q.changePct),
    fin(q.dayOpen),
    fin(q.dayHigh),
    fin(q.dayLow),
    fin(q.volume),
    fin(q.bid),
    fin(q.ask),
    fin(q.bidSize),
    fin(q.askSize),
    q.asOf,
    q.source,
  ]);
  return [
    stmt(
      `INSERT INTO quotes (symbol, price, prev_close, change_pct, day_open, day_high, day_low, volume, bid, ask, bid_size, ask_size, as_of, source, updated_at)
       SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'), json_extract(value, '$[3]'), json_extract(value, '$[4]'),
              json_extract(value, '$[5]'), json_extract(value, '$[6]'), json_extract(value, '$[7]'), json_extract(value, '$[8]'), json_extract(value, '$[9]'),
              json_extract(value, '$[10]'), json_extract(value, '$[11]'), json_extract(value, '$[12]'), json_extract(value, '$[13]'), ?
       FROM json_each(?) WHERE true
       ON CONFLICT (symbol) DO UPDATE SET price = excluded.price, prev_close = excluded.prev_close, change_pct = excluded.change_pct, day_open = excluded.day_open, day_high = excluded.day_high, day_low = excluded.day_low, volume = excluded.volume, bid = excluded.bid, ask = excluded.ask, bid_size = excluded.bid_size, ask_size = excluded.ask_size, as_of = excluded.as_of, source = excluded.source, updated_at = excluded.updated_at
       WHERE excluded.as_of > quotes.as_of
          OR (excluded.as_of = quotes.as_of AND NOT (excluded.source = 'nse-archives' AND quotes.source = '5paisa'))`,
      now,
      JSON.stringify(data),
    ),
  ];
}

export function upsertSnapshots(rows: SnapshotRow[], now: string): SqlStmt[] {
  if (!rows.length) return [];
  const data = rows.map((s) => [s.key, JSON.stringify(s.json), s.asOf, s.source]);
  return [
    stmt(
      `INSERT INTO snapshots (key, json, as_of, source, updated_at)
       SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'), json_extract(value, '$[3]'), ?
       FROM json_each(?) WHERE true
       ON CONFLICT (key) DO UPDATE SET json = excluded.json, as_of = excluded.as_of, source = excluded.source, updated_at = excluded.updated_at`,
      now,
      JSON.stringify(data),
    ),
  ];
}

export function healthStmts(entries: { source: SourceId; ok: boolean; error: string | null }[], now: string): SqlStmt[] {
  if (!entries.length) return [];
  const data = entries.map((e) => [e.source, e.ok ? 1 : 0, e.ok ? now : null, e.ok ? null : (e.error ?? "error").slice(0, 200)]);
  return [
    stmt(
      `INSERT INTO source_health (source, ok, last_success_at, last_error, last_run_at)
       SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'), json_extract(value, '$[3]'), ?
       FROM json_each(?) WHERE true
       ON CONFLICT (source) DO UPDATE SET
         ok = excluded.ok,
         last_run_at = excluded.last_run_at,
         last_error = CASE WHEN excluded.ok = 1 THEN source_health.last_error ELSE excluded.last_error END,
         last_success_at = COALESCE(excluded.last_success_at, source_health.last_success_at)`,
      now,
      JSON.stringify(data),
    ),
  ];
}

/* ---------------- common reads ---------------- */

export const jsonList = (xs: readonly string[]) => JSON.stringify(xs);

export function readCandlesStmt(symbols: readonly string[], tf: string, perSymbol: number): SqlStmt {
  // For each symbol, find the oldest bar to keep by walking the primary key (symbol, tf, t) backwards,
  // then read that range. No window function over the whole table (daily read quota), and no
  // UNION ALL per symbol: D1 rejects a compound SELECT with more than 5 terms.
  return stmt(
    `SELECT c.symbol AS symbol, c.t AS t, c.o AS o, c.h AS h, c.l AS l, c.c AS c, c.v AS v
     FROM json_each(?) j CROSS JOIN candles c
     WHERE c.symbol = j.value AND c.tf = ?
       AND c.t >= COALESCE((SELECT k.t FROM candles k WHERE k.symbol = j.value AND k.tf = ? ORDER BY k.t DESC LIMIT 1 OFFSET ?), 0)
     ORDER BY c.symbol, c.t`,
    jsonList([...new Set(symbols)]),
    tf,
    tf,
    Math.max(0, perSymbol - 1),
  );
}

/** One symbol's newest bars after a time, newest first: each bar is read once. */
export function newestCandlesStmt(symbol: string, tf: string, limit: number, after = 0): SqlStmt {
  return stmt(`SELECT t, o, h, l, c, v FROM candles WHERE symbol = ? AND tf = ? AND t > ? ORDER BY t DESC LIMIT ?`, symbol, tf, after, limit);
}

export function readSnapshotsStmt(keys: readonly string[]): SqlStmt {
  return stmt(`SELECT key, json, as_of, source FROM snapshots WHERE key IN (SELECT value FROM json_each(?))`, jsonList(keys));
}

export function parseJson<T>(s: unknown, fallback: T): T {
  if (typeof s !== "string") return fallback;
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
}
