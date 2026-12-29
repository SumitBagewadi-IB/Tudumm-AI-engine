import { useState } from "react";
import { Link } from "react-router-dom";
import { Bell, BellOff } from "lucide-react";
import { roomsApi, useTradeRoom, type RoomCall } from "../../api/rooms";
import { errorText } from "../../api/client";
import { openSignIn, useSession } from "../../api/session";
import { LiveUnavailable, FreshnessBadge } from "../../components/badges";
import { useData } from "../../components/DataProvider";
import { useDocumentTitle } from "../../components/hooks";
import { oldPrice, RoomError, Tabs, Updates } from "../../components/rooms";
import { ShareButton } from "../../components/share";
import { instrumentItem } from "../../components/shareItems";
import { openUpgrade, PlanNudge } from "../../components/plans";
import { DirectionPill, LevelsRow, LivePrice, StatusPill, TradeMap } from "../../components/signal";
import { EmptyState, toast } from "../../components/ui";
import { getInstrument, rAt, useDataset } from "../../engine/universe";
import { useNow, useTick } from "../../engine/live";
import { fmtAgo, fmtDate, fmtR } from "../../engine/format";
import type { Instrument, LiveStatus, TradeSignal } from "../../engine/types";

type Tab = "open" | "following" | "results";
const OUTCOME: Record<string, string> = { target: "Target 2 hit", trailed: "Breakeven after T1", stopped: "Stopped out", expired: "Expired", invalidated: "Closed early" };

export default function TradeRoom() {
  useDocumentTitle("Trade room · Tudumm");
  useDataset();
  const data = useData();
  const session = useSession();
  const q = useTradeRoom();
  const [tab, setTab] = useState<Tab>("open");
  const [busy, setBusy] = useState<string | null>(null);
  const d = q.data;
  const following = d?.open.filter((x) => x.followedAt) ?? [];

  const follow = async (c: RoomCall) => {
    if (!d?.access && !c.followedAt) return openUpgrade({ plan: "pro", from: "follow", title: `Follow ${c.symbol} and hear when it changes` });
    if (session.status !== "signed_in") return openSignIn("Sign in to follow calls and get notes from analysts.");
    setBusy(c.id);
    try {
      await roomsApi.follow(c.id, !c.followedAt);
      await q.reload();
      toast(c.followedAt ? `Stopped following ${c.symbol}` : `Following ${c.symbol}. You'll be notified when it changes.`);
    } catch (e) {
      toast(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  const list = tab === "following" ? following : (d?.open ?? []);
  return (
    <div className="room">
      <header className="phead">
        <div>
          <p className="eyebrow phead__eyebrow">Trade room</p>
          <h1 className="phead__title serif">Open calls, followed through</h1>
        </div>
        <p className="phead__note">Follow a call to hear when it fills, hits a target or closes, and to read the analyst's notes along the way.</p>
      </header>
      {q.error && !d ? <RoomError error={q.error} onRetry={() => void q.reload()} /> : null}
      {!d && !q.error && <p className="t2" role="status">Loading the trade room…</p>}
      {d && (
        <>
          {!d.access && <PlanNudge plan="pro" from="trade-room">Follow any call here: hear when it fills, hits a target or closes, and read the analyst's notes.</PlanNudge>}
          <Tabs
            label="Trade room view"
            value={tab}
            onChange={setTab}
            tabs={[
              { key: "open", label: "Open calls", count: d.open.length },
              { key: "following", label: "Following", count: following.length },
              { key: "results", label: "My results", count: d.closed.length },
            ]}
          />
          {tab === "results" ? (
            <Results calls={d.closed} />
          ) : data.phase !== "ready" ? (
            <LiveUnavailable />
          ) : list.length === 0 ? (
            <EmptyState
              title={tab === "following" ? "You aren't following any open calls." : "No calls are open right now."}
              action={
                <Link to="/app" className="btn">
                  See what's closest to a call
                </Link>
              }
            >
              {tab === "following" && d.open.length > 0
                ? "Choose Follow on any open call."
                : "Tudumm waits for a clear setup, so quiet spells are normal. On Signals, tap the bell next to an instrument to be told when it gets a call."}
            </EmptyState>
          ) : (
            <div className="room__grid">
              {list.map((c) => (
                <CallCard key={c.id} c={c} access={d.access} busy={busy === c.id} onFollow={() => void follow(c)} />
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function CallCard({ c, access, busy, onFollow }: { c: RoomCall; access: boolean; busy: boolean; onFollow: () => void }) {
  const inst = getInstrument(c.symbol);
  const now = useNow(30_000);
  const old = oldPrice(inst, now);
  const status = c.status as LiveStatus;
  const left = Math.max(0, c.expiryBars - c.barsElapsed);
  return (
    <article className="panel room__card" aria-label={`${c.symbol} ${c.direction} call`}>
      <header className="room__ch">
        <div>
          <Link to={`/app/i/${c.symbol}`} className="room__sym mono">
            {c.symbol}
          </Link>
          <p className="t3">
            {c.analyst ? `${c.analyst.name}${c.analyst.regNo ? ` · ${c.analyst.regNo}` : ""}` : "Tudumm engine"} · {fmtAgo((now - Date.parse(c.issuedAt)) / 60_000)}
          </p>
        </div>
        <button type="button" className={`btn btn--sm ${c.followedAt ? "btn--on" : ""}`} aria-pressed={!!c.followedAt} disabled={busy} title={access || c.followedAt ? undefined : "Part of Intermediate and Pro"} onClick={onFollow}>
          {c.followedAt ? <BellOff size={14} aria-hidden="true" /> : <Bell size={14} aria-hidden="true" />}
          {c.followedAt ? "Following" : "Follow"}
        </button>
      </header>
      <div className="room__pills">
        <DirectionPill direction={c.direction} />
        <StatusPill status={status} />
      </div>
      {inst ? (
        <Live inst={inst} s={c as unknown as TradeSignal} status={status} />
      ) : (
        <p className="t2">There's no live price for {c.symbol} right now.</p>
      )}
      {old && (
        <p className="room__old" role="note">
          Last price is from {old}. Don't act on this call until prices update.
        </p>
      )}
      <p className="t3 room__meta">
        {status === "pending" ? "Waiting for the entry price." : `${left} of ${c.expiryBars} bars left before it expires (${c.timeframe} bars).`}
      </p>
      <Updates items={c.updates} title="Analyst notes" />
      {!access && c.updateCount > 0 && <p className="t3">{c.updateCount === 1 ? "1 analyst note" : `${c.updateCount} analyst notes`} with Intermediate</p>}
      {c.analyst?.disclosure && <p className="t3 room__disc">{c.analyst.disclosure}</p>}
      <footer className="room__cf">
        <Link className="u-link" to={`/app/i/${c.symbol}`}>
          Evidence, position sizer and alerts
        </Link>
        {inst && <ShareCall inst={inst} status={status} />}
      </footer>
    </article>
  );
}

function ShareCall({ inst, status }: { inst: Instrument; status: LiveStatus }) {
  const t = useTick(inst.symbol);
  return <ShareButton item={() => instrumentItem(inst, t, status, "trade-room")} />;
}

function Live({ inst, s, status }: { inst: Instrument; s: TradeSignal; status: LiveStatus }) {
  const t = useTick(inst.symbol);
  const r = rAt(s, t.price);
  return (
    <>
      <div className="room__px">
        <LivePrice inst={inst} showChange />
        <FreshnessBadge inst={inst} compact />
        {status !== "pending" && <b className={`mono ${r > 0 ? "c-long" : r < 0 ? "c-short" : ""}`}>{fmtR(r)}</b>}
      </div>
      <TradeMap inst={inst} signal={s} status={status} />
      <LevelsRow inst={inst} s={s} />
    </>
  );
}

function Results({ calls }: { calls: RoomCall[] }) {
  if (!calls.length) return <EmptyState title="No results yet.">When a call you follow closes, its result is kept here.</EmptyState>;
  // A call that never filled closes at 0R: it isn't a win or a loss.
  const total = calls.reduce((a, c) => a + (c.r ?? 0), 0);
  const wins = calls.filter((c) => (c.r ?? 0) > 0).length;
  const losses = calls.filter((c) => (c.r ?? 0) < 0).length;
  return (
    <section className="panel">
      <div className="panel__head">
        <span>
          {wins} won, {losses} lost, {calls.length - wins - losses} flat
        </span>
        <b className={`mono ${total > 0 ? "c-long" : total < 0 ? "c-short" : ""}`}>{fmtR(total)} total</b>
      </div>
      <div className="scroll-x">
        <table className="dtable">
          <thead>
            <tr>
              <th>Call</th>
              <th>Result</th>
              <th className="r">R</th>
              <th>Closed</th>
              <th>From</th>
            </tr>
          </thead>
          <tbody>
            {calls.map((c) => (
              <tr key={c.id}>
                <td>
                  <Link className="mono u-link" to={`/app/i/${c.symbol}`}>
                    {c.symbol}
                  </Link>{" "}
                  <span className={c.direction === "LONG" ? "c-long" : "c-short"}>{c.direction}</span>
                </td>
                <td>{OUTCOME[c.outcome ?? ""] ?? "Closed"}</td>
                <td className={`r mono ${(c.r ?? 0) > 0 ? "c-long" : (c.r ?? 0) < 0 ? "c-short" : ""}`}>{fmtR(c.r ?? 0)}</td>
                <td>{c.closedAt ? fmtDate(c.closedAt) : "—"}</td>
                <td>{c.analyst?.name ?? "Engine"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="t3 panel__body">R is the result divided by the call's planned risk, measured from its published entry. Your own fills, costs and taxes will differ.</p>
    </section>
  );
}
