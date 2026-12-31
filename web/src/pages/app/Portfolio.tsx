// What you own, read: bull, neutral or bear for each holding and for the money as a whole.
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowUpRight, Check, FileUp, RefreshCw, ShieldCheck, Trash2, TriangleAlert } from "lucide-react";
import { api, ApiError } from "../../api/client";
import { track } from "../../api/events";
import { marketApi } from "../../api/market";
import { openSignIn, useSession } from "../../api/session";
import { useApi } from "../../api/useApi";
import { usePageTitle } from "../../components/hooks";
import { MoodIcon, MoodTag } from "../../components/Mood";
import { TradeTabs } from "../../components/trading";
import { toast } from "../../components/ui";
import { arrow, fmtMoney, fmtNum, fmtSignedPct, UPDATING, upDown } from "../../engine/format";
import { useAllTicks, useNow } from "../../engine/live";
import { mood, type Side } from "../../engine/mood";
import { finder, health, merge, parseHoldings, summary, type Own, type Read } from "../../engine/portfolio";
import { storage } from "../../engine/profile";
import { lastCloseDay, nseSession } from "../../engine/sessions";
import { getInstrument, instruments, useDataset } from "../../engine/universe";

interface BrokerRow {
  id: string;
  name: string;
  ready: boolean;
  wished: boolean;
  link: { account: string; since: string; active: boolean } | null;
}
const KEY = "tudumm.portfolio.v1";
function saved(): Own[] {
  try {
    const x = JSON.parse(storage.get(KEY) ?? "[]") as unknown;
    return Array.isArray(x) ? (x as Own[]).filter((o) => typeof o?.symbol === "string" && o.qty > 0 && o.avg >= 0) : [];
  } catch {
    return [];
  }
}
const PROBLEM: Record<string, string> = { cancelled: "You left before finishing. Nothing was connected.", expired: "That sign-in took too long, or finished in a different browser. Start again and stay in this browser until you're back here.", failed: "The broker didn't finish the sign-in. Please try again." };
const FILE_LIMIT = 2_000_000;

export default function Portfolio() {
  usePageTitle("/app/portfolio");
  useDataset();
  const ticks = useAllTicks();
  const now = useNow(60_000);
  const signedIn = useSession().status === "signed_in";
  const [params, setParams] = useSearchParams();
  const [mine, setMine] = useState<Own[]>(saved);
  const [adding, setAdding] = useState(false);
  const brokers = useApi<{ brokers: BrokerRow[] }>(`connect:${signedIn}`, () => api("/api/v1/connect"), { staleMs: 60_000 });
  const linked = (brokers.data?.brokers ?? []).filter((b) => b.link);
  const [held, setHeld] = useState<Record<string, { items: Own[]; at: string } | { error: string; again: boolean }>>({});
  const shares = useApi("market:shares", marketApi.shares, { refreshMs: 3_600_000 }).data;

  const load = (id: string) =>
    api<{ items: Own[]; asOf: string }>(`/api/v1/connect/${id}/holdings`)
      .then((r) => setHeld((h) => ({ ...h, [id]: { items: r.items, at: r.asOf } })))
      .catch((e) => setHeld((h) => ({ ...h, [id]: { error: e instanceof ApiError ? e.message : "Couldn't load it.", again: e instanceof ApiError && e.code === "sign_in_again" } })));
  const ids = linked.map((b) => b.id).join();
  useEffect(() => {
    for (const id of ids ? ids.split(",") : []) void load(id);
    if (!ids) setHeld({});
  }, [ids, signedIn]);

  const [notice, setNotice] = useState<string | null>(null);
  // back from the broker's own page
  useEffect(() => {
    const problem = params.get("problem");
    if (params.get("connected")) toast("Connected. Your holdings are below.");
    else if (problem) setNotice(PROBLEM[problem] ?? PROBLEM.failed!);
    if (params.has("broker")) setParams({}, { replace: true });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const dir = useMemo(() => new Map((shares?.rows ?? []).map((r) => [r[0], r])), [shares]);
  const find = useMemo(() => finder([...instruments.filter((i) => i.assetClass !== "index").map((i): [string, string] => [i.symbol, i.name]), ...(shares?.rows ?? []).map((r): [string, string] => [r[0], r[1]])]), [shares, instruments.length]); // eslint-disable-line react-hooks/exhaustive-deps
  // yesterday's closes are never shown as today's prices
  const closes = nseSession(now).state !== "open" && !!shares?.date && shares.date >= lastCloseDay(now);
  const all = merge([mine, ...Object.values(held).map((h) => ("items" in h ? h.items : []))]);
  const rows = all
    .map((o): Read & { name: string } => {
      const inst = getInstrument(o.symbol);
      if (inst) {
        const p = ticks[o.symbol]?.price ?? NaN;
        const ok = Number.isFinite(p) && p > 0;
        return { ...o, name: inst.name, price: ok ? p : null, changePct: ok && inst.prevClose > 0 ? (p / inst.prevClose - 1) * 100 : null, side: mood(inst.signal).side };
      }
      const d = dir.get(o.symbol);
      return { ...o, name: d?.[1] ?? "", price: d && closes ? d[2] : null, changePct: d && closes ? d[3] : null, side: null };
    })
    .sort((a, b) => (b.price ?? 0) * b.qty - (a.price ?? 0) * a.qty);
  const s = summary(rows);

  const keep = (items: Own[]) => {
    setMine(items);
    if (items.length) storage.set(KEY, JSON.stringify(items));
    else storage.remove(KEY);
  };
  return (
    <div className="pf">
      <h1 className="sr-only">Portfolio</h1>
      <TradeTabs />
      {notice && (
        <p className="panel pf__wait" role="alert">
          {notice}{" "}
          <button type="button" className="u-link" onClick={() => setNotice(null)}>
            Dismiss
          </button>
        </p>
      )}
      {rows.length > 0 ? (
        <>
          <Money s={s} />
          <Health rows={rows} />
          <Table rows={rows} closes={closes} removable={(x) => mine.some((m) => m.symbol === x)} remove={(x) => keep(mine.filter((m) => m.symbol !== x))} />
          <div className="pf__acts">
            <button type="button" className="btn" onClick={() => setAdding(true)}>
              <FileUp size={15} aria-hidden="true" /> Add more
            </button>
            {mine.length > 0 && (
              <button type="button" className="btn btn--ghost" onClick={() => (keep([]), toast("Removed from this browser."))}>
                <Trash2 size={15} aria-hidden="true" /> Remove what I added
              </button>
            )}
          </div>
        </>
      ) : (
        !adding && (
          <section className="panel pf__empty">
            <div className="pf__faces" aria-hidden="true">
              <MoodIcon side="bull" size={48} />
              <MoodIcon side="neutral" size={48} />
              <MoodIcon side="bear" size={48} />
            </div>
            <h2 className="serif">Is your own money in bulls or bears?</h2>
            <p className="t2">Add what you own and see how much of it reads bull, neutral or bear today.</p>
            <button type="button" className="btn btn--primary" onClick={() => setAdding(true)}>
              <FileUp size={16} aria-hidden="true" /> Add my holdings
            </button>
          </section>
        )
      )}
      {adding && (
        <AddHoldings
          parse={(t) => parseHoldings(t, find)}
          ready={!!shares || instruments.length > 0}
          close={() => setAdding(false)}
          add={(items) => {
            keep(merge([mine.filter((m) => !items.some((i) => i.symbol === m.symbol)), items]));
            track("portfolio_add", { count: items.length });
            setAdding(false);
          }}
        />
      )}
      {brokers.error && !brokers.data ? (
        <p className="panel pf__wait t2" role="status">
          The list of brokers didn't load.{" "}
          <button type="button" className="u-link" onClick={() => void brokers.reload()}>
            Try again
          </button>
        </p>
      ) : null}
      <Brokers list={brokers.data?.brokers ?? []} signedIn={signedIn} held={held} load={load} reload={brokers.reload} />
    </div>
  );
}

const WORD: Record<Side | "none", string> = { bull: "Bull", neutral: "Neutral", bear: "Bear", none: "No reading" };
function Money({ s }: { s: ReturnType<typeof summary> }) {
  const keys = (["bull", "neutral", "bear", "none"] as const).filter((k) => s.split[k] > 0);
  if (!(s.value > 0)) return <p className="panel pf__wait t2">Prices for your holdings are on the way.</p>;
  const change = (s.today / (s.value - s.today)) * 100;
  return (
    <section className="panel pf__money" aria-label="All your holdings">
      <div className="pf__sum">
        <div>
          <span className="eyebrow">Worth now</span>
          <b className="mono">{fmtMoney(s.value)}</b>
        </div>
        <div>
          <span className="eyebrow">Today</span>
          <b className={`mono ${upDown(s.today)}`}>
            {arrow(s.today)} {fmtMoney(Math.abs(s.today))} <small>{fmtSignedPct(change)}</small>
          </b>
        </div>
        <div>
          <span className="eyebrow">Since you bought</span>
          <b className={`mono ${upDown(s.gain)}`}>
            {arrow(s.gain)} {fmtMoney(Math.abs(s.gain))} {s.cost > 0 && <small>{fmtSignedPct((s.gain / s.cost) * 100)}</small>}
          </b>
        </div>
      </div>
      <div className="pf__bar" role="img" aria-label={keys.map((k) => `${Math.round(s.split[k])}% ${WORD[k]}`).join(", ")}>
        {keys.map((k) => (
          <i key={k} className={`is-${k}`} style={{ flexGrow: s.split[k] }} />
        ))}
      </div>
      <ul className="pf__keys">
        {keys.map((k) => (
          <li key={k}>
            {k !== "none" && <MoodIcon side={k} size={26} />}
            <b className="mono">{Math.round(s.split[k])}%</b> {WORD[k]}
          </li>
        ))}
      </ul>
      {s.unpriced > 0 && <p className="t3 pf__note">{s.unpriced === 1 ? "1 holding has no current price and isn't" : `${s.unpriced} holdings have no current price and aren't`} counted.</p>}
    </section>
  );
}

function Health({ rows }: { rows: Read[] }) {
  const list = health(rows.map((r) => ({ ...r, sector: getInstrument(r.symbol)?.sector ?? null })));
  if (!list.length) return null;
  const warn = list.filter((x) => !x.ok).length;
  return (
    <section className="panel pf__health" aria-label="Portfolio check">
      <h2 className="serif">{warn === 0 ? "Nothing stands out" : warn === 1 ? "One thing to look at" : `${warn} things to look at`}</h2>
      <ul>
        {list.map((x) => (
          <li key={x.id} className={x.ok ? "is-ok" : "is-warn"}>
            {x.ok ? <Check size={16} aria-label="Fine" /> : <TriangleAlert size={16} aria-label="Look at this" />}
            <span>
              <b>{x.title}</b> {x.text}
            </span>
          </li>
        ))}
      </ul>
      <p className="t3 pf__note">These are common rules of thumb about spreading risk, not advice to buy or sell.</p>
    </section>
  );
}

function Table({ rows, closes, removable, remove }: { rows: (Read & { name: string })[]; closes: boolean; removable: (s: string) => boolean; remove: (s: string) => void }) {
  return (
    <section className="panel pf__list" aria-label="Holdings">
      <ul>
        {rows.map((r) => {
          const inst = getInstrument(r.symbol);
          const gain = r.price === null ? null : (r.price - r.avg) * r.qty;
          return (
            <li key={r.symbol}>
              <div className="pf__id">
                {inst ? (
                  <Link to={`/app/i/${r.symbol}`} className="mono">
                    {r.symbol}
                  </Link>
                ) : (
                  <b className="mono">{r.symbol}</b>
                )}
                <span className="t3">
                  {fmtNum(r.qty, r.qty % 1 ? 2 : 0)} at {r.avg > 0 ? `₹${fmtNum(r.avg, 2)}` : "unknown cost"}
                </span>
              </div>
              <div className="pf__read">{inst ? <MoodTag s={inst.signal} /> : <span className="t3">No reading yet</span>}</div>
              <div className="pf__px mono">
                {r.price === null ? <span className="t3">{inst ? UPDATING : "After the close"}</span> : `₹${fmtNum(r.price, 2)}`}
                {r.changePct !== null && <span className={upDown(r.changePct)}>{fmtSignedPct(r.changePct)}</span>}
                {!inst && closes && r.price !== null && <small className="t3">last close</small>}
              </div>
              <div className="pf__gain mono">
                {r.price !== null && <span>{fmtMoney(r.price * r.qty)}</span>}
                {gain !== null && r.avg > 0 && (
                  <span className={upDown(gain)}>
                    {arrow(gain)} {fmtSignedPct((r.price! / r.avg - 1) * 100)}
                  </span>
                )}
              </div>
              {removable(r.symbol) && (
                <button type="button" className="btn btn--ghost btn--icon btn--sm" aria-label={`Remove ${r.symbol}`} onClick={() => remove(r.symbol)}>
                  <Trash2 size={14} />
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function AddHoldings({ parse, ready, add, close }: { parse: (t: string) => { items: Own[]; unknown: string[] }; ready: boolean; add: (i: Own[]) => void; close: () => void }) {
  const [text, setText] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const found = useMemo(() => (text.trim() ? parse(text) : null), [text, parse]);
  const read = async (f: File | undefined) => {
    setErr(null);
    if (!f) return;
    if (/\.(xlsx?|pdf)$/i.test(f.name)) return setErr("Tudumm reads CSV files. Open this one in Excel or Google Sheets, save it as CSV, and add that.");
    if (f.size > FILE_LIMIT) return setErr("That file is too big to be a holdings list.");
    setText(await f.text());
  };
  return (
    <section
      className="panel pf__add"
      aria-label="Add holdings"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        void read(e.dataTransfer.files[0]);
      }}
    >
      <h2 className="serif">Add what you own</h2>
      <p className="t2">Download the holdings file (CSV) from any broker and drop it here, or type one share per line: name, how many, average price.</p>
      <input ref={file} type="file" accept=".csv,.txt,.tsv,text/csv,text/plain" hidden onChange={(e) => (void read(e.target.files?.[0]), (e.target.value = ""))} />
      <button type="button" className="btn" onClick={() => file.current?.click()}>
        <FileUp size={15} aria-hidden="true" /> Choose a file
      </button>
      <textarea className="input mono" rows={6} aria-label="Your holdings" placeholder={"RELIANCE 10 1250\nSBIN 25 640"} value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} />
      {err && (
        <p className="form-err" role="alert">
          {err}
        </p>
      )}
      {found && (
        <p className="t2" role="status">
          {found.items.length === 1 ? "1 share" : `${found.items.length} shares`} found.
          {found.unknown.length > 0 && ` Not recognised: ${found.unknown.slice(0, 5).join(", ")}${found.unknown.length > 5 ? ` and ${found.unknown.length - 5} more` : ""}.`}
        </p>
      )}
      <div className="pf__acts">
        <button type="button" className="btn btn--primary" disabled={!ready || !found?.items.length} onClick={() => found && add(found.items)}>
          <Check size={15} aria-hidden="true" /> Add {found?.items.length || ""} to my portfolio
        </button>
        <button type="button" className="btn btn--ghost" onClick={close}>
          Cancel
        </button>
      </div>
      <p className="t3 pf__safe">
        <ShieldCheck size={14} aria-hidden="true" /> The file is read in your browser and stays there. It isn't sent to Tudumm.
      </p>
    </section>
  );
}

function Brokers({ list, signedIn, held, load, reload }: { list: BrokerRow[]; signedIn: boolean; held: Record<string, { items: Own[]; at: string } | { error: string; again: boolean }>; load: (id: string) => Promise<void>; reload: () => unknown }) {
  const [busy, setBusy] = useState<string | null>(null);
  if (!list.length) return null;
  const run = async (id: string, f: () => Promise<unknown>) => {
    setBusy(id);
    try {
      await f();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "That didn't work. Please try again.");
    }
    setBusy(null);
  };
  const go = (b: BrokerRow) =>
    signedIn
      ? run(b.id, async () => {
          track("broker_connect", { broker: b.id });
          window.location.assign((await api<{ url: string }>(`/api/v1/connect/${b.id}/start`, { body: {} })).url);
        })
      : openSignIn("Sign in to connect your broker.");
  const wish = (b: BrokerRow) =>
    signedIn
      ? run(b.id, async () => {
          await api(`/api/v1/connect/${b.id}/wish`, { body: {} });
          track("broker_wish", { broker: b.id });
          await reload();
        })
      : openSignIn(`Sign in and we'll tell you when ${b.name} opens.`);
  return (
    <section className="pf__brokers" aria-label="Connect your broker">
      <header>
        <h2 className="serif">Connect your broker</h2>
        <p className="t2">You sign in on your broker's own page. Tudumm never sees your password and can only look: it can't buy, sell or move money.</p>
      </header>
      <ul>
        {list.map((b) => {
          const h = held[b.id];
          const ended = !!b.link && (!b.link.active || (!!h && "again" in h && h.again));
          return (
            <li key={b.id} className="panel">
              <div>
                <b>{b.name}</b>
                <span className="t3">
                  {!b.link ? (b.ready ? "Ready to connect" : "Opening soon") : ended ? `${b.link.account} · sign in again to refresh` : h && "error" in h ? h.error : h ? `${b.link.account} · ${h.items.length} ${h.items.length === 1 ? "holding" : "holdings"}` : `${b.link.account} · loading`}
                </span>
              </div>
              <div className="pf__bacts">
                {b.link && !ended && (
                  <button type="button" className="btn btn--ghost btn--icon btn--sm" aria-label={`Refresh ${b.name}`} disabled={busy === b.id} onClick={() => void run(b.id, () => load(b.id))}>
                    <RefreshCw size={14} />
                  </button>
                )}
                {b.ready && (!b.link || ended) && (
                  <button type="button" className="btn btn--sm btn--primary" disabled={busy === b.id} onClick={() => void go(b)}>
                    {b.link ? "Sign in again" : "Connect"} <ArrowUpRight size={13} aria-hidden="true" />
                  </button>
                )}
                {b.link && (
                  <button type="button" className="btn btn--ghost btn--sm" disabled={busy === b.id} onClick={() => void run(b.id, async () => (await api(`/api/v1/connect/${b.id}`, { method: "DELETE" }), await reload()))}>
                    Disconnect
                  </button>
                )}
                {!b.ready && !b.link && (
                  <button type="button" className="btn btn--sm" disabled={b.wished || busy === b.id} onClick={() => void wish(b)}>
                    {b.wished ? "We'll tell you" : "Tell me when"}
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
