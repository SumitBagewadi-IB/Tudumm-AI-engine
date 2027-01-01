// Practice portfolio: buy and sell shares with pretend money at real prices.
import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { GraduationCap, Plus, X } from "lucide-react";
import { errorText } from "../../api/client";
import { track } from "../../api/events";
import { marketApi } from "../../api/market";
import { practiceApi, type Practice as Data, type PracticeQuote, type PracticeTrade } from "../../api/practice";
import { openSignIn, useSession } from "../../api/session";
import { useApi } from "../../api/useApi";
import { usePageTitle } from "../../components/hooks";
import { Field, numberFrom, symbolFrom, SymbolInput, TradeTabs } from "../../components/trading";
import { toast } from "../../components/ui";
import { arrow, fmtDate, fmtMoney, fmtNum, fmtSignedPct, upDown } from "../../engine/format";
import { ENOUGH, stats } from "../../engine/journal";
import { asTrades, gain, worth } from "../../engine/practice";
import { pace } from "../../engine/sessions";
import { amount } from "../../engine/size";

const rs = (n: number) => `₹${fmtNum(n, 2)}`;
const lakh = (n: number) => (n >= 100_000 ? `₹${n / 100_000} lakh` : fmtMoney(n));

export default function Practice() {
  usePageTitle("/app/practice");
  const session = useSession();
  const signedIn = session.status === "signed_in";
  const d = useApi(signedIn ? `practice:${session.me?.user.id ?? ""}` : null, practiceApi.get, { staleMs: 5_000, refreshMs: pace(20_000) });
  const [again, setAgain] = useState(false);
  const [params] = useSearchParams();
  const [buying, setBuying] = useState(() => !!symbolFrom(params));
  const data = signedIn ? d.data : undefined;
  const put = (x: Data) => d.mutate(() => x);
  const account = data?.account ?? null;
  // someone who already has trades came to see them: the form waits behind a button
  const form = !signedIn || (!!account && !again && (buying || !data?.trades.length));

  return (
    <div className="tr">
      <TradeTabs />
      <header className="tr__head">
        <h1 className="serif">Practice portfolio</h1>
        <p className="t2">Buy and sell real shares with pretend money. Real prices, real charges, nothing to lose.</p>
      </header>
      {signedIn && d.error && !data ? (
        <p className="panel tr__msg" role="alert">
          Your practice portfolio didn't load.{" "}
          <button type="button" className="u-link" onClick={() => void d.reload()}>
            Try again
          </button>
        </p>
      ) : signedIn && !data ? (
        <p className="panel tr__msg t2" role="status">
          Loading your practice portfolio…
        </p>
      ) : signedIn && data && (!account || again) ? (
        <Start starts={data.starts} again={!!account} done={(x) => (put(x), setAgain(false))} cancel={() => setAgain(false)} />
      ) : (
        account && data && <Worth data={data} />
      )}
      {/* kept while hidden, so an order typed before signing in is still there afterwards */}
      <div hidden={!form}>
        <Buy cash={account?.cash ?? null} signedIn={signedIn} done={(x) => (put(x), setBuying(false))} />
      </div>
      {signedIn && account && !again && !form && (
        <div className="tr__acts">
          <button type="button" className="btn btn--primary" onClick={() => setBuying(true)}>
            <Plus size={16} aria-hidden="true" /> Buy another share
          </button>
        </div>
      )}
      {data && account && !again && <Trades data={data} put={put} />}
      <p className="t3 tr__fine">
        This is pretend money: nothing is bought, and nothing can be won or paid out. Every order here fills completely at one price, which real orders don't always do, and dividends aren't added. Doing well here doesn't mean you'll do well with real money.
        {account && !again && (
          <>
            {" "}
            <button type="button" className="u-link" onClick={() => setAgain(true)}>
              Start again
            </button>
          </>
        )}
      </p>
    </div>
  );
}

function Start({ starts, again, done, cancel }: { starts: number[]; again: boolean; done: (x: Data) => void; cancel: () => void }) {
  const [busy, setBusy] = useState(false);
  const go = async (cash: number) => {
    if (again && !window.confirm("Start again? All your practice trades will be deleted. This can't be undone.")) return;
    setBusy(true);
    try {
      done(await practiceApi.start(cash));
      track("practice_start", { cash, again });
    } catch (e) {
      toast(errorText(e));
    }
    setBusy(false);
  };
  return (
    <section className="panel tr__empty">
      <GraduationCap size={30} aria-hidden="true" />
      <h2 className="serif">{again ? "Start again with how much?" : "How much would you really start with?"}</h2>
      <p className="t2">Pick the amount closest to what you'd use in real life. You'll learn more from that than from a very large sum.</p>
      <div className="tr__acts">
        {starts.map((n) => (
          <button key={n} type="button" className="btn btn--primary" disabled={busy} onClick={() => void go(n)}>
            {lakh(n)}
          </button>
        ))}
        {again && (
          <button type="button" className="btn btn--ghost" onClick={cancel}>
            Keep what I have
          </button>
        )}
      </div>
    </section>
  );
}

function Worth({ data }: { data: Data }) {
  const a = data.account!;
  const w = worth(a, data.trades);
  const s = useMemo(() => stats(asTrades(data.trades)), [data.trades]);
  const ahead = w.nifty === null ? null : w.total - w.nifty;
  return (
    <section className="panel tr__sum" aria-label="Your practice portfolio">
      <dl className="mono">
        <div>
          <dt>Worth now</dt>
          <dd>{fmtMoney(w.total)}</dd>
        </div>
        <div>
          <dt>Since {fmtDate(a.startedAt)}</dt>
          <dd className={Math.abs(w.change) < 0.5 ? "t2" : upDown(w.change)}>
            {Math.abs(w.change) < 0.5 ? fmtMoney(0) : `${arrow(w.change)} ${fmtMoney(Math.abs(w.change))}`} <small>{fmtSignedPct(w.pct)}</small>
          </dd>
        </div>
        <div>
          <dt>Cash left</dt>
          <dd>{fmtMoney(a.cash)}</dd>
        </div>
        {w.nifty !== null && (
          <div>
            <dt>If it were all in NIFTY 50</dt>
            <dd>{fmtMoney(w.nifty)}</dd>
          </div>
        )}
        {s.closed > 0 && (
          <div>
            <dt>Sold at a profit</dt>
            <dd>
              {s.wins} <small>of {s.closed}</small>
            </dd>
          </div>
        )}
      </dl>
      <ul className="tr__tells t2">
        {ahead !== null && data.trades.length > 0 && Math.abs(ahead) >= 1 && <li>{ahead > 0 ? `You're ${fmtMoney(ahead)} ahead of NIFTY 50.` : `NIFTY 50 is ${fmtMoney(-ahead)} ahead of you. Simply holding the index would have done better so far.`}</li>}
        {s.closed > 0 && s.closed < ENOUGH && <li>{s.closed === 1 ? "One sale is" : `${s.closed} sales are`} too few to judge how you trade. Look again after {ENOUGH}.</li>}
        {s.avgWin !== null && s.avgLoss !== null && s.avgWin < -s.avgLoss && <li>Your average loss is bigger than your average profit.</li>}
        {s.closed > s.withStop && <li>{s.closed - s.withStop === 1 ? "One sold trade" : `${s.closed - s.withStop} sold trades`} had no Safe price.</li>}
        {s.charges > 0 && <li>Charges on your sold trades came to {fmtMoney(s.charges)}.</li>}
      </ul>
    </section>
  );
}

function when(q: PracticeQuote): string {
  if (q.fills === "now") return `It buys at once, at the live price: ${rs(q.p)} now.`;
  if (q.fills === "open") return `It buys at the next live price on ${fmtDate(q.due)}, which may differ from ${rs(q.p)}, the close of ${fmtDate(q.on)}.`;
  return `We get this share's price once a day. It buys at the closing price of ${fmtDate(q.due)}, which may differ from ${rs(q.p)}, the close of ${fmtDate(q.on)}.`;
}

function Buy({ cash, signedIn, done }: { cash: number | null; signedIn: boolean; done: (x: Data) => void }) {
  const [params, setParams] = useSearchParams();
  const blank = { symbol: "", qty: "", stop: "", target: "", reason: "" };
  const [f, setF] = useState(() => ({ ...blank, symbol: symbolFrom(params), qty: numberFrom(params, "qty"), stop: numberFrom(params, "stop"), target: numberFrom(params, "target") }));
  const [id, setId] = useState(() => crypto.randomUUID());
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const put = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const dir = useApi("market:shares", marketApi.shares, { staleMs: 3_600_000 }).data;
  const symbol = f.symbol.trim();
  const known = useMemo(() => new Set((dir?.rows ?? []).map((r) => r[0])), [dir]).has(symbol);
  const qd = useApi(known ? `practice:quote:${symbol}` : null, () => practiceApi.quote(symbol), { staleMs: 5_000, refreshMs: pace(15_000) });
  const q = known && qd.data?.symbol === symbol ? qd.data : null;
  const [qty, stop, target] = [amount(f.qty), amount(f.stop), amount(f.target)];
  const cost = q && qty && qty > 0 ? qty * q.p : null;
  const most = q && cash !== null ? Math.max(0, Math.floor(cash / (q.p * 1.002))) : null;
  const loss = q && qty && qty > 0 && stop !== null && stop > 0 && stop < q.p ? (q.p - stop) * qty : null;

  const check = (): string | null => {
    if (!symbol) return "Choose a share, for example RELIANCE.";
    if (dir && !known) return `We don't have a price for ${symbol}. Choose a share from the list. Indices, futures and options aren't part of practice yet.`;
    if (!q) return "The price is still loading. Try again in a moment.";
    if (!qty || qty < 1 || qty % 1) return "Enter how many shares, as a whole number.";
    if (most !== null && qty > most) return most ? `Your practice cash covers ${fmtNum(most, 0)} at this price.` : "You don't have enough practice cash for this share.";
    if (f.stop.trim() && !(stop !== null && stop > 0 && stop < q.p)) return `The Safe price must be below ${rs(q.p)}.`;
    if (f.target.trim() && !(target !== null && target > q.p)) return `The target must be above ${rs(q.p)}.`;
    return null;
  };
  const submit = async () => {
    const bad = check();
    setErr(bad);
    if (bad) return;
    if (!signedIn) return openSignIn("Sign in to start practising. It's free, and what you typed stays here.");
    setBusy(true);
    try {
      const r = await practiceApi.buy(id, { symbol, qty: qty as number, stop, target, reason: f.reason.trim() || null });
      const t = r.trades.find((x) => x.id === id);
      track("practice_buy", { fills: q?.fills ?? "", safe: stop !== null });
      done(r);
      toast(t?.state === "open" ? `Bought ${fmtNum(t.qty, 0)} ${symbol} at ${rs(t.buy as number)}` : `Order placed. It fills on ${fmtDate(t?.due ?? q!.due)}.`);
      setF(blank);
      setId(crypto.randomUUID());
      if (params.size) setParams({}, { replace: true });
    } catch (e) {
      setErr(errorText(e));
      void qd.reload();
    }
    setBusy(false);
  };
  return (
    <form
      className="panel tr__form"
      aria-label="Buy with practice money"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <h2 className="serif">Buy a share</h2>
      <div className="tr__three">
        <Field label="Share" hint={q ? `${q.name} · ${rs(q.p)} ${q.live ? "now" : `on ${fmtDate(q.on)}`}` : "By symbol or name"}>
          <SymbolInput value={f.symbol} set={(s) => setF((x) => ({ ...x, symbol: s }))} />
        </Field>
        <Field label="How many shares" hint={most !== null ? `Your cash covers ${fmtNum(most, 0)}` : undefined}>
          <input className="input mono" inputMode="numeric" value={f.qty} onChange={put("qty")} />
        </Field>
      </div>
      <div className="tr__three">
        <Field label="Safe (stop-loss) (₹)" hint="Optional, and wise. Sells by itself if the price falls here">
          <input className="input mono" inputMode="decimal" value={f.stop} onChange={put("stop")} />
        </Field>
        <Field label="Target (₹)" hint="Optional. Sells by itself if the price rises here">
          <input className="input mono" inputMode="decimal" value={f.target} onChange={put("target")} />
        </Field>
      </div>
      <Field label="Why this share?" hint="Optional, and worth doing: you'll learn from it later">
        <textarea className="input" rows={2} maxLength={500} value={f.reason} onChange={put("reason")} />
      </Field>
      {q && (
        <div className="prac__plan t2" aria-live="polite">
          {cost !== null && (
            <p>
              Costs about <b className="mono">{fmtMoney(cost)}</b>
              {loss !== null && (
                <>
                  . If it falls to your Safe price, you lose about <b className="mono">{fmtMoney(loss)}</b>
                  {cash ? ` (${fmtNum((loss / cash) * 100, 1)}% of your cash)` : ""}
                </>
              )}
              .
            </p>
          )}
          <p>{when(q)}</p>
        </div>
      )}
      {err && (
        <p className="form-err" role="alert">
          {err}
        </p>
      )}
      <div className="tr__acts">
        <button type="submit" className="btn btn--primary" disabled={busy}>
          {busy ? "Buying…" : "Buy with practice money"}
        </button>
        <Link className="btn btn--ghost" to="/app/opportunities">
          Find a share
        </Link>
      </div>
    </form>
  );
}

function Trades({ data, put }: { data: Data; put: (x: Data) => void }) {
  const held = data.trades.filter((t) => t.state !== "closed");
  const sold = data.trades.filter((t) => t.state === "closed").sort((a, b) => ((a.soldOn ?? "") < (b.soldOn ?? "") ? 1 : -1));
  const [show, setShow] = useState<"held" | "sold">("held");
  const rows = show === "held" ? held : sold;
  if (!data.trades.length) return <p className="panel tr__msg t2">The shares you buy appear here, with what they'd have made or lost.</p>;
  return (
    <>
      <div className="seg tr__seg" role="group" aria-label="Which trades">
        <button type="button" aria-pressed={show === "held"} onClick={() => setShow("held")}>
          Holding {held.length}
        </button>
        <button type="button" aria-pressed={show === "sold"} onClick={() => setShow("sold")}>
          Sold {sold.length}
        </button>
      </div>
      {rows.length === 0 ? (
        <p className="panel tr__msg t2">{show === "held" ? "You're holding nothing right now." : "Nothing sold yet."}</p>
      ) : (
        <ul className="tr__list">
          {rows.map((t) => (
            <Row key={t.id} t={t} put={put} />
          ))}
        </ul>
      )}
    </>
  );
}

const SOLD_BY = { you: "", safe: " at your Safe price", target: " at your target" } as const;
function Row({ t, put }: { t: PracticeTrade; put: (x: Data) => void }) {
  const [edit, setEdit] = useState(false);
  const [busy, setBusy] = useState(false);
  const v = gain(t);
  const run = async (f: () => Promise<Data>, ok: (x: PracticeTrade | undefined) => string) => {
    setBusy(true);
    try {
      const r = await f();
      put(r);
      toast(ok(r.trades.find((x) => x.id === t.id)));
      setEdit(false);
    } catch (e) {
      toast(errorText(e));
    }
    setBusy(false);
  };
  const sell = () => run(() => practiceApi.sell(t.id), (x) => (track("practice_sell", { at_once: x?.state === "closed" }), x?.state === "closed" ? `Sold ${t.symbol} at ${rs(x.sell as number)}` : `It sells on ${fmtDate(x?.due ?? "")}, at the next price we get.`));
  return (
    <li className="panel tr__row">
      <div className="tr__what">
        <b className="mono">{t.symbol}</b>
        <span className="t2">
          {t.state === "waiting" ? `Waiting to buy ${fmtNum(t.qty, 0)}` : `Bought ${fmtNum(t.qty, 0)} at ${rs(t.buy as number)}`}
          {t.state === "closed" && `, sold at ${rs(t.sell as number)}${SOLD_BY[t.soldBy ?? "you"]}`}
        </span>
        <span className="t3">
          {t.state === "waiting" ? `Fills on ${fmtDate(t.due as string)}` : fmtDate(t.boughtOn as string)}
          {t.soldOn && t.soldOn !== t.boughtOn ? ` to ${fmtDate(t.soldOn)}` : ""}
          {t.state === "closing" && ` · Sells on ${fmtDate(t.due as string)}`}
          {t.stop !== null && ` · Safe ${rs(t.stop)}`}
          {t.target !== null && ` · Target ${rs(t.target)}`}
        </span>
      </div>
      <div className="tr__res mono">
        {v === null ? (
          <span className="t3">Waiting</span>
        ) : (
          <>
            <b className={upDown(v)}>
              {arrow(v)} {fmtMoney(Math.abs(v))}
            </b>
            <small className="t3">{t.state === "closed" ? fmtSignedPct((v / (t.paid as number)) * 100) : t.px ? `${rs(t.px.p)} ${t.px.live ? "now" : `on ${fmtDate(t.px.on)}`}` : ""}</small>
          </>
        )}
      </div>
      {(t.reason || t.lesson) && !edit && (
        <div className="tr__notes">
          {t.reason && (
            <p>
              <span className="t3">Why</span> {t.reason}
            </p>
          )}
          {t.lesson && (
            <p>
              <span className="t3">Learned</span> {t.lesson}
            </p>
          )}
        </div>
      )}
      {edit ? (
        <Edit t={t} busy={busy} close={() => setEdit(false)} save={(x) => void run(() => practiceApi.change(t.id, x), () => "Saved")} />
      ) : (
        <div className="tr__rowacts">
          {t.state === "open" && (
            <button type="button" className="btn btn--sm" disabled={busy} onClick={() => void sell()}>
              Sell
            </button>
          )}
          {(t.state === "waiting" || t.state === "closing") && (
            <button type="button" className="btn btn--sm" disabled={busy} onClick={() => void run(() => practiceApi.cancel(t.id), (x) => (t.state === "closing" && x?.state === "closed" ? "It was already sold" : "Order cancelled"))}>
              Cancel order
            </button>
          )}
          {t.state !== "closing" && (
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => setEdit(true)}>
              {t.state === "closed" ? (t.lesson ? "Edit note" : "What did I learn?") : "Change Safe or target"}
            </button>
          )}
        </div>
      )}
    </li>
  );
}

function Edit({ t, busy, close, save }: { t: PracticeTrade; busy: boolean; close: () => void; save: (x: { stop?: number | null; target?: number | null; lesson?: string | null }) => void }) {
  const txt = (x: number | null) => (x === null ? "" : String(x));
  const [stop, setStop] = useState(txt(t.stop));
  const [target, setTarget] = useState(txt(t.target));
  const [lesson, setLesson] = useState(t.lesson ?? "");
  const [err, setErr] = useState<string | null>(null);
  const closed = t.state === "closed";
  const submit = () => {
    if (closed) return save({ lesson: lesson.trim() || null });
    const [s, g] = [stop.trim() ? amount(stop) : null, target.trim() ? amount(target) : null];
    if ((stop.trim() && !((s ?? 0) > 0)) || (target.trim() && !((g ?? 0) > 0))) return setErr("Enter each price as a number, or leave the box empty.");
    setErr(null);
    save({ ...(s !== t.stop ? { stop: s } : {}), ...(g !== t.target ? { target: g } : {}) });
  };
  return (
    <form
      className="tr__notes"
      aria-label={`Change ${t.symbol}`}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      {closed ? (
        <Field label="What did you learn?">
          <textarea className="input" rows={2} maxLength={500} value={lesson} onChange={(e) => setLesson(e.target.value)} autoFocus />
        </Field>
      ) : (
        <div className="tr__three">
          <Field label="Safe (stop-loss) (₹)">
            <input className="input mono" inputMode="decimal" value={stop} onChange={(e) => setStop(e.target.value)} autoFocus />
          </Field>
          <Field label="Target (₹)">
            <input className="input mono" inputMode="decimal" value={target} onChange={(e) => setTarget(e.target.value)} />
          </Field>
        </div>
      )}
      {err && (
        <p className="form-err" role="alert">
          {err}
        </p>
      )}
      <div className="tr__acts">
        <button type="submit" className="btn btn--primary btn--sm" disabled={busy}>
          Save
        </button>
        <button type="button" className="btn btn--ghost btn--icon btn--sm" aria-label="Close without saving" onClick={close}>
          <X size={14} />
        </button>
      </div>
    </form>
  );
}
