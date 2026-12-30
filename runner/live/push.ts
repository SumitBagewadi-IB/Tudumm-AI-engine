// POST /api/internal/ingest (Bearer INGEST_TOKEN) with bounded bodies, a timeout and a short retry.
import { ENGINE_CHUNK } from "../lib/sink.ts";
import { LIVE_KEY, LIVE_MAX_SEC } from "../../worker/src/market/live.ts";
import type { CandleRow, QuoteRow, SnapshotRow, SourceId } from "../../worker/src/market/types.ts";

export interface IngestBody {
  job: string; // /^[a-z-]{2,20}$/
  candles?: CandleRow[];
  quotes?: QuoteRow[];
  snapshots?: SnapshotRow[];
  health?: { source: SourceId; ok: boolean; error: string | null }[];
  runEngine?: string[];
  lifecycle?: boolean;
}

export interface IngestResult {
  ok: boolean;
  engine?: { evaluated?: string[]; issued?: string[]; transitions?: { symbol: string; type: string; outcome?: string }[] } | null;
}

class Fatal extends Error {}

export class IngestDeferred extends Fatal {
  readonly retryAt: number;

  constructor(retryAt: number) {
    super(`ingest paused until ${new Date(retryAt).toISOString()} after a server retry request`);
    this.retryAt = retryAt;
  }
}

export class Ingest {
  private url: string;
  private token: string;
  private retryAfterUntil = 0;
  constructor(url: string, token: string) {
    this.url = url;
    this.token = token;
  }

  async send(body: IngestBody, tries = 3): Promise<IngestResult> {
    if (Date.now() < this.retryAfterUntil) throw new IngestDeferred(this.retryAfterUntil);
    // keep each request well under the Worker's limits (quotes <= 120, snapshots <= 50, < 1 MB)
    const quotes = body.quotes ?? [];
    if (quotes.length > 120) throw new Error("ingest: more than 120 quotes in one push");
    let last: unknown = null;
    const live = body.snapshots?.find((s) => s.source === "5paisa" && (s.key === LIVE_KEY || /^(deriv|seg):/.test(s.key)));
    for (let k = 0; k < tries; k++) {
      // old prices are not worth sending again: the next push has new ones, and the bars this one carried
      if (k && live && Date.now() - Date.parse(live.asOf) > LIVE_MAX_SEC * 1000) break;
      try {
        const res = await fetch(this.url, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${this.token}` },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(20_000),
        });
        const text = await res.text();
        if (res.status === 400 || res.status === 401 || res.status === 413 || res.status === 415) throw new Fatal(`ingest ${res.status}: ${text.slice(0, 300)}`);
        if (res.status === 429 || res.status === 503) {
          const retryAfter = Number(res.headers.get("retry-after"));
          if (Number.isFinite(retryAfter) && retryAfter > 0) {
            this.retryAfterUntil = Math.max(this.retryAfterUntil, Date.now() + Math.min(retryAfter, 86_400) * 1000);
            throw new IngestDeferred(this.retryAfterUntil);
          }
        }
        if (!res.ok) throw new Error(`ingest ${res.status}: ${text.slice(0, 200)}`);
        return JSON.parse(text) as IngestResult;
      } catch (e) {
        if (e instanceof Fatal) throw e;
        last = e;
        await new Promise((r) => setTimeout(r, 1000 * (k + 1)));
      }
    }
    throw last instanceof Error ? last : new Error("ingest failed");
  }

  /** Large backfills: candles in chunks, then the rest. */
  async sendChunked(job: string, candles: CandleRow[], rest: Omit<IngestBody, "job" | "candles">): Promise<IngestResult> {
    for (let i = 0; i < candles.length; i += 1500) await this.send({ job, candles: candles.slice(i, i + 1500) });
    const snaps = rest.snapshots ?? [];
    for (let i = 0; i < snaps.length; i += 8) await this.send({ job, snapshots: snaps.slice(i, i + 8) });
    const first = await this.send({ job, quotes: rest.quotes, health: rest.health, lifecycle: rest.lifecycle });
    return rest.runEngine?.length ? this.evaluate(job, rest.runEngine) : first;
  }

  /** Judge many instruments, a few per request (the Worker has little CPU time per call). */
  async evaluate(job: string, symbols: string[]): Promise<IngestResult> {
    const all: Required<NonNullable<IngestResult["engine"]>> = { evaluated: [], issued: [], transitions: [] };
    for (let i = 0; i < symbols.length; i += ENGINE_CHUNK) {
      const { engine: e } = await this.send({ job, runEngine: symbols.slice(i, i + ENGINE_CHUNK), lifecycle: true });
      all.evaluated.push(...(e?.evaluated ?? []));
      all.issued.push(...(e?.issued ?? []));
      all.transitions.push(...(e?.transitions ?? []));
    }
    return { ok: true, engine: all };
  }
}
