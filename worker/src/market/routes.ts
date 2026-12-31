// Public market API (/api/v1/market/*, all GET) + POST /api/internal/ingest. Return null when unmatched.
import { segmentsView } from "./segments";
import { moodChanges, moodDays } from "./moods";
import { sharesView } from "./opps";
import type { Candle } from "../engine/types";
import type { Env } from "../env";
import { json } from "../lib/edge";
import { clientIp, ipBucket } from "../lib/http";
import { nseSessionOpen, resolveSymbol, SOURCES } from "./instruments";
import { d1Db, ledgerHeadStmt, stmt } from "./store";
import type { MarketDb } from "./store";
import { buildUniverse, ledgerOut, publicSignal } from "./universe";
import { candlesView, storedHours, contextView, depthView, derivativesView, fundamentalsView, strikesView } from "./views";
import { engineHealth } from "./admin";
import { handleIngest } from "./ingest";
import { marketUnavailable } from "./http";
import type { SignalRow } from "./service";
import { parseJson } from "./store";

const TFS = new Set(["15m", "1H", "4H", "1D", "1W"]);

function bad(detail: string): Response {
  return json({ error: "bad_request", detail }, {}, 400);
}

function intParam(v: string | null, def: number, min: number, max: number): number | null {
  if (v === null || v === "") return def;
  if (!/^\d{1,7}$/.test(v)) return null;
  const n = Number(v);
  return n < min || n > max ? null : n;
}

/** Who closed or released a call, and their note, stay inside Tudumm. */
function publicDetail(d: Record<string, unknown> | null) {
  if (!d) return null;
  const { actor: _a, reason: _r, ...rest } = d;
  return rest;
}

interface At {
  request: Request;
  ctx: ExecutionContext;
  /** False once this visitor has read the database too often in a minute: the daily allowance is shared by everyone. */
  allow: () => Promise<boolean>;
}
const TOO_MANY = () => json({ error: "rate_limited", retryAfter: 60 }, { "retry-after": "60" }, 429);

/** Serve from the Workers Cache API when possible (a no-op where the cache isn't available). */
async function cached({ request, ctx, allow }: At, maxAge: number, name: string, build: () => Promise<unknown>): Promise<Response> {
  const cache = (globalThis as unknown as { caches?: { default?: Cache } }).caches?.default;
  const key = new Request(new URL(`/api/v1/market/${name}`, request.url).toString(), { method: "GET" }); // never the raw address: a made-up parameter would skip the cache and read the database
  if (cache) {
    try {
      const hit = await cache.match(key);
      if (hit) return new Response(hit.body, hit);
    } catch {
      /* ignore */
    }
  }
  if (!(await allow())) return TOO_MANY();
  let body: unknown;
  try {
    body = await build();
  } catch (e) {
    return marketUnavailable(e, "market route query failed");
  }
  const res = json(body, { "Cache-Control": `public, max-age=${maxAge}` });
  if (cache) {
    try {
      ctx.waitUntil(cache.put(key, res.clone()));
    } catch {
      /* ignore */
    }
  }
  return res;
}

export async function handleMarket(request: Request, env: Env, ctx: ExecutionContext): Promise<Response | null> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "");
  if (path === "/api/internal/ingest") return handleIngest(request, env, ctx);
  if (!path.startsWith("/api/v1/market/")) return null;
  const route = path.slice("/api/v1/market/".length);
  const known = ["universe", "segments", "strikes", "moods", "shares", "candles", "depth", "derivatives", "fundamentals", "context", "ledger", "ledger/head", "sources", "health", "signal"];
  if (!known.includes(route)) return null;
  if (request.method !== "GET" && request.method !== "HEAD") return json({ error: "method_not_allowed" }, { Allow: "GET" }, 405);
  const db: MarketDb = d1Db(env.DB);
  const p = url.searchParams;
  const at: At = {
    request,
    ctx,
    allow: async () => {
      try {
        return !env.READS || (await env.READS.limit({ key: ipBucket(clientIp(request)) })).success;
      } catch {
        return true; // the limiter being down must not take prices down
      }
    },
  };
  try {
    switch (route) {
      case "universe":
        // Clients poll every 5 s and the runner writes every 5 s, so a longer cache would only add delay.
        return cached(at, 3, "universe", () => buildUniverse(db, Date.now(), true));
      case "segments":
        return cached(at, 4, "segments", () => segmentsView(db));
      case "strikes":
        return cached(at, 60, "strikes", () => strikesView(db)); // changes once an evening
      case "moods": {
        const asked = p.get("symbol");
        if (!asked) return cached(at, 600, "moods", () => moodChanges(db)); // changes once an evening
        const inst = resolveSymbol(asked);
        if (!inst) return bad("unknown symbol");
        return cached(at, 600, `moods?symbol=${inst.symbol}`, () => moodDays(db, inst.symbol));
      }
      case "shares":
        return cached(at, 300, "shares", () => sharesView(db)); // changes once a day
      case "sources":
        return cached(at, 60, "sources", async () => {
          const h = await engineHealth(env);
          const by = new Map(h.sources.map((s) => [s.source, s]));
          const [rows] = await db.read([stmt(`SELECT source, last_run_at FROM source_health`)]);
          const runAt = new Map((rows ?? []).map((r) => [String(r.source), r.last_run_at === null ? null : String(r.last_run_at)]));
          return {
            sources: SOURCES.map((s) => {
              const x = by.get(s.id);
              return { ...s, health: { ok: x?.ok ?? false, lastSuccessAt: x?.lastSuccessAt ?? null, lastError: x?.lastError ?? null, lastRunAt: runAt.get(s.id) ?? null, staleSeconds: x?.staleSeconds ?? null } };
            }),
            note: "Free sources for build and UAT. Several are personal/non-commercial or need a data licence before a paid launch (see commercialUse/license).",
          };
        });
      case "health":
        return cached(at, 30, "health", async () => {
          const h = await engineHealth(env);
          const [rows] = await db.read([stmt(`SELECT key, as_of FROM snapshots WHERE key = 'meta:runner:nse-eod'`)]);
          const r = new Map((rows ?? []).map((x) => [String(x.key), String(x.as_of)]));
          return {
            ok: h.sources.some((s) => s.ok),
            engine: "v0",
            calibrated: false,
            lastRunAt: h.lastRunAt,
            liveSignals: h.liveSignals,
            ledgerEntries: h.ledgerEntries,
            sources: h.sources.map((s) => ({ source: s.source, ok: s.ok, staleSeconds: s.staleSeconds, freshness: s.freshness })),
            runner: { nseEod: r.get("meta:runner:nse-eod") ?? null },
          };
        });
      case "ledger/head":
        return cached(at, 15, "ledger/head", async () => {
          const [head] = await db.read([ledgerHeadStmt()]);
          const row = head?.[0];
          const headSeq = Number(row?.seq ?? 0);
          return { count: headSeq, headSeq, headHash: row ? String(row.hash) : "0".repeat(64), asOf: row ? String(row.at) : null };
        });
      case "ledger": {
        const cursor = intParam(p.get("cursor"), 0, 0, 1e9);
        const asked = intParam(p.get("limit"), 100, 1, 500);
        if (cursor === null || asked === null || cursor % 100) return bad("cursor must be 0 or the nextCursor of the page before; limit 1..500");
        const limit = asked <= 100 ? 100 : 500; // fixed pages, so made-up numbers can't get past the cache
        return cached(at, 30, `ledger?cursor=${cursor}&limit=${limit}`, async () => {
          const [rows, head] = await db.read([
            stmt(`SELECT * FROM live_ledger WHERE seq > ? ORDER BY seq LIMIT ?`, cursor, limit + 1),
            ledgerHeadStmt(),
          ]);
          const entries = (rows ?? []).slice(0, limit).map(ledgerOut);
          const more = (rows ?? []).length > limit;
          return { entries, nextCursor: more && entries.length ? (entries[entries.length - 1]?.seq ?? null) : null, count: Number(head?.[0]?.seq ?? 0), headHash: head?.[0] ? String(head[0].hash) : "0".repeat(64) };
        });
      }
      case "signal": {
        const id = p.get("id") ?? "";
        if (!/^SIG-[A-Z0-9]{1,16}-\d{8}T\d{4}$/.test(id)) return bad("id must look like SIG-SYMBOL-YYYYMMDDTHHMM");
        if (!(await at.allow())) return TOO_MANY();
        const [rows, evs] = await db.read([
          stmt(`SELECT * FROM live_signals WHERE id = ? AND published = 1 AND held = 0`, id),
          stmt(`SELECT type, at, detail FROM signal_events WHERE signal_id = ? AND type NOT IN ('held', 'released') ORDER BY id`, id),
        ]);
        const row = rows?.[0] as unknown as SignalRow | undefined;
        if (!row) return json({ error: "not_found" }, {}, 404);
        return json({ signal: publicSignal(row, Date.now()), events: (evs ?? []).map((e) => ({ type: e.type, at: e.at, detail: publicDetail(parseJson<Record<string, unknown> | null>(e.detail, null)) })) }, { "Cache-Control": "public, max-age=5" });
      }
    }
    // symbol routes
    const inst = resolveSymbol(p.get("symbol"));
    if (!p.get("symbol")) return bad("symbol is required");
    if (!inst) return json({ error: "unknown_symbol" }, {}, 404);
    switch (route) {
      case "candles": {
        const tf = p.get("tf") ?? inst.tf;
        if (!TFS.has(tf)) return bad("tf must be one of 15m, 1H, 4H, 1D, 1W");
        const asked = intParam(p.get("limit"), 300, 1, 1000);
        if (asked === null) return bad("limit must be 1..1000");
        const limit = asked <= 300 ? 300 : 1000; // few sizes, so few cached copies
        return cached(at, nseSessionOpen(Date.now()) ? 10 : 120, `candles?symbol=${inst.symbol}&tf=${tf}&limit=${limit}`, () =>
          candlesView(db, inst, tf, limit, async (symbol) => {
            const r = await cached(at, 1800, `hours?symbol=${symbol}`, () => storedHours(db, symbol));
            if (!r.ok) throw new Error("stored hourly bars unavailable");
            return (await r.json()) as Candle[];
          }),
        );
      }
      case "depth":
        return cached(at, 5, `depth?symbol=${inst.symbol}`, async () => depthView(inst));
      case "derivatives":
        return cached(at, 5, `derivatives?symbol=${inst.symbol}`, () => derivativesView(db, inst));
      case "fundamentals":
        return cached(at, 300, `fundamentals?symbol=${inst.symbol}`, () => fundamentalsView(db, inst));
      case "context":
        return cached(at, 5, `context?symbol=${inst.symbol}`, () => contextView(db, inst));
    }
    return null;
  } catch (e) {
    return marketUnavailable(e, `market route ${route} failed`);
  }
}
