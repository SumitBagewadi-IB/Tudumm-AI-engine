// Cron dispatcher. Keep each invocation lean (possible 10 ms CPU Free plan): few D1 statements, engine
// math on ~250 bars per instrument. Prices arrive from the runner; nothing is fetched here.
import type { Env } from "./env";
import type { MarketDb } from "./market/store";
import { d1Db, stmt } from "./market/store";
import { dueDailyEvaluations } from "./market/jobs";
import { readFlag, runCycle } from "./market/service";
import { dispatchOutbox, dispatchPrices } from "./market/outbox";
import { planNotices } from "./api/billing";
import { wakePlanAlerts } from "./api/hooks";
import { grantRewards } from "./api/referrals";
import { sendMoodChanges } from "./api/moodAlerts";
import { settlePractice } from "./api/practice";
import { sendNightly } from "./api/nightly";
import { runWatchdog } from "./market/watchdog";

/** Wraps a MarketDb and counts statements (D1 Free plan allows 50 queries per invocation). */
function counted(db: MarketDb): MarketDb & { n: number } {
  const w = {
    n: 0,
    async read(s: Parameters<MarketDb["read"]>[0]) {
      w.n += s.length;
      return db.read(s);
    },
    async write(s: Parameters<MarketDb["write"]>[0]) {
      w.n += s.length;
      return db.write(s);
    },
  };
  return w;
}

export interface CycleSummary {
  summary: string;
  d1Statements: number;
}

// The every-15-minutes job (also the admin "Run engine" button): evaluate completed daily bars that
// haven't been evaluated yet, step open calls, deliver queued notifications.
export async function runMarketCycle(env: Env, now: Date, opts: { runBy?: "cron" | "admin"; dailyBudget?: number } = {}): Promise<CycleSummary> {
  const db = counted(d1Db(env.DB));
  const evaluate = await dueDailyEvaluations(db, now, opts.dailyBudget ?? 2);
  const requireApproval = await readFlag(db, "require_signal_approval", false);
  const r = await runCycle(db, { now, runBy: opts.runBy ?? "cron", evaluate, requireApproval });
  const ob = await dispatchOutbox(env, db);
  const pr = await dispatchPrices(env, db, {});
  const summary =
    `evaluated ${r.evaluated.join(",") || "none"} (unchanged ${r.unchanged.length}); ` +
    `issued ${r.issued.join(",") || "none"}${r.held.length ? `; held ${r.held.join(",")}` : ""}; transitions ${r.transitions.length}; ` +
    `ledger +${r.ledgerAppended}; hooks: ${ob.delivered} events, ${pr} prices; d1 statements ${db.n}`;
  return { summary, d1Statements: db.n };
}

async function nseHandoff(env: Env, now: Date): Promise<string> {
  // NSE zips (0.2-1.3 MB) + CSV parsing are too heavy for a 10 ms Worker: the runner owns them
  // (.github/workflows/ingest.yml at the same time). Here we only record that and keep lifecycle moving.
  const db = d1Db(env.DB);
  const iso = now.toISOString();
  await db.write([
    stmt(
      `INSERT INTO snapshots (key, json, as_of, source, updated_at) VALUES ('meta:nse_cron', ?, ?, 'nse-archives', ?) ON CONFLICT (key) DO UPDATE SET json = excluded.json, as_of = excluded.as_of, source = excluded.source, updated_at = excluded.updated_at`,
      JSON.stringify({ note: "NSE EOD ingestion runs in the Node runner (runner/ingest.ts nse-eod), not in the Worker.", at: iso }),
      iso,
      iso,
    ),
  ]);
  const r = await runCycle(db, { now, runBy: "cron", evaluate: [], requireApproval: false });
  const ob = await dispatchOutbox(env, db);
  return `nse: runner-owned; lifecycle transitions ${r.transitions.length}; hooks ${ob.delivered}`;
}

export async function runScheduled(event: ScheduledController, env: Env, _ctx: ExecutionContext): Promise<void> {
  const now = new Date(event.scheduledTime || Date.now());
  try {
    let msg: string;
    switch (event.cron) {
      case "45 13 * * 1-5":
        msg = await nseHandoff(env, now);
        break;
      case "* 3-10 * * 1-5": // every minute 08:30–16:29 IST on weekdays: India feed watchdog + Kite reminder
        msg = await runWatchdog(env, d1Db(env.DB), now.getTime());
        await settlePractice(env, now.getTime()).catch((e) => console.error(`practice orders failed: ${e instanceof Error ? e.message : "error"}`));
        break;
      default:
        msg = (await runMarketCycle(env, now)).summary;
        // on its own, so a problem here never stops the engine
        await wakePlanAlerts(env).catch((e) => console.error(`waking alerts failed: ${e instanceof Error ? e.message : "error"}`));
        await grantRewards(env).catch((e) => console.error(`referral rewards failed: ${e instanceof Error ? e.message : "error"}`));
        await planNotices(env).catch((e) => console.error(`plan notices failed: ${e instanceof Error ? e.message : "error"}`));
        await settlePractice(env, now.getTime()).catch((e) => console.error(`practice orders failed: ${e instanceof Error ? e.message : "error"}`));
        await sendMoodChanges(env, now).catch((e) => console.error(`mood changes failed: ${e instanceof Error ? e.message : "error"}`));
        await sendNightly(env, now).catch((e) => console.error(`nightly email failed: ${e instanceof Error ? e.message : "error"}`));
    }
    console.log(`[cron ${event.cron}] ${msg}`);
  } catch (e) {
    console.error(`[cron ${event.cron}] failed: ${e instanceof Error ? e.message : "error"}`);
  }
}
