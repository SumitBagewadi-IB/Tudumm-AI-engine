// A person's own trades: what they did, why, and what it added up to after charges.
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Download, NotebookPen, Pencil, Plus, Trash2 } from "lucide-react";
import { errorText } from "../../api/client";
import { track } from "../../api/events";
import { journalApi } from "../../api/journal";
import { openSignIn, useSession } from "../../api/session";
import { useApi } from "../../api/useApi";
import { usePageTitle } from "../../components/hooks";
import { Field, KindPicker, kindFrom, numberFrom, SymbolInput, symbolFrom, TradeTabs } from "../../components/trading";
import { toast } from "../../components/ui";
import { arrow, fmtDate, fmtMoney, fmtNum, fmtR, upDown } from "../../engine/format";
import { ENOUGH, pastStop, planned, result, stats, toCsv, type Trade } from "../../engine/journal";
import { useAllTicks } from "../../engine/live";
import { chargesOf, usualBrokerage, wayOf } from "../../engine/charges";
import { amount } from "../../engine/size";
import { getInstrument, useDataset } from "../../engine/universe";

const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const blank = (): Trade => ({ id: crypto.randomUUID(), symbol: "", kind: "share", contract: null, side: "buy", qty: NaN, entry: NaN, stop: null, target: null, openedOn: today(), exit: null, closedOn: null, charges: 0, reason: null, lesson: null });
const num = (p: URLSearchParams, k: string) => amount(numberFrom(p, k));
/** A trade handed over by the calculator or a call. */
const fromLink = (p: URLSearchParams): Trade => ({ ...blank(), symbol: symbolFrom(p), kind: kindFrom(p), contract: p.get("contract")?.slice(0, 60) || null, side: p.get("side") === "sell" ? "sell" : "buy", qty: num(p, "qty") ?? NaN, entry: num(p, "entry") ?? NaN, stop: num(p, "stop"), target: num(p, "target") });

interface Editing { trade: Trade; closing: boolean; isNew: boolean }

export default function Journal() {
  usePageTitle("/app/journal");
  useDataset();
  const session = useSession();
  const signedIn = session.status === "signed_in";
  const [params, setParams] = useSearchParams();
  const [edit, setEdit] = useState<Editing | null>(() => (params.has("new") ? { trade: fromLink(params), closing: false, isNew: true } : null));
  const [show, setShow] = useState<"open" | "closed" | null>(null);
  const j = useApi(signedIn ? `journal:${session.me?.user.id ?? ""}` : null, journalApi.list, { staleMs: 30_000 });
  const list = useMemo(() => (signedIn ? (j.data?.items ?? []) : []), [signedIn, j.data]);
  const s = useMemo(() => stats(list), [list]);
  const tab = show ?? (s.open || !s.closed ? "open" : "closed");
  const rows = list.filter((t) => (t.exit === null) === (tab === "open"));

  const close = () => {
    setEdit(null);
    if (params.size) setParams({}, { replace: true });
  };
  const saved = (t: Trade) => {
    j.mutate((prev) => ({ limit: prev?.limit ?? 1000, items: [t, ...(prev?.items ?? []).filter((x) => x.id !== t.id)].sort((a, b) => (a.openedOn < b.openedOn ? 1 : a.openedOn > b.openedOn ? -1 : 0)) }));
    setShow(t.exit === null ? "open" : "closed");
    close();
    toast(t.exit === null ? "Saved to your journal" : "Trade closed and saved");
  };
  const remove = async (t: Trade) => {
    if (!window.confirm(`Delete this ${t.symbol} trade from your journal? This can't be undone.`)) return;
    try {
      await journalApi.remove(t.id);
      j.mutate((prev) => ({ limit: prev?.limit ?? 1000, items: (prev?.items ?? []).filter((x) => x.id !== t.id) }));
      if (edit?.trade.id === t.id) close();
    } catch (e) {
      toast(errorText(e));
    }
  };
  const download = () => {
    const url = URL.createObjectURL(new Blob([toCsv(list)], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `tudumm-journal-${today()}.csv`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };

  return (
    <div className="tr">
      <TradeTabs />
      <header className="tr__head tr__head--row">
        <div>
          <h1 className="serif">Trade journal</h1>
          <p className="t2">Write down why you took each trade. Over time you'll see what works for you and what costs you.</p>
        </div>
        {!edit && (list.length > 0 || !signedIn) && (
          <div className="tr__acts">
            {list.length > 0 && (
              <button type="button" className="btn btn--ghost" onClick={download}>
                <Download size={15} aria-hidden="true" /> Download
              </button>
            )}
            <button type="button" className="btn btn--primary" onClick={() => setEdit({ trade: blank(), closing: false, isNew: true })}>
              <Plus size={15} aria-hidden="true" /> Add a trade
            </button>
          </div>
        )}
      </header>

      {edit && <TradeForm key={`${edit.trade.id}${edit.closing}`} start={edit} signedIn={signedIn} close={close} saved={saved} />}

      {signedIn && j.error && !j.data ? (
        <p className="panel tr__msg" role="alert">
          Your journal didn't load.{" "}
          <button type="button" className="u-link" onClick={() => void j.reload()}>
            Try again
          </button>
        </p>
      ) : signedIn && !j.data ? (
        <p className="panel tr__msg t2" role="status">
          Loading your journal…
        </p>
      ) : list.length === 0 ? (
        !edit && (
          <section className="panel tr__empty">
            <NotebookPen size={30} aria-hidden="true" />
            <h2 className="serif">Your first trade goes here</h2>
            <p className="t2">Note the price, your Safe price and your reason. When you close it, add the exit price and Tudumm works out the result after charges.</p>
            <div className="tr__acts">
              {signedIn ? (
                <button type="button" className="btn btn--primary" onClick={() => setEdit({ trade: blank(), closing: false, isNew: true })}>
                  <Plus size={15} aria-hidden="true" /> Add a trade
                </button>
              ) : (
                <button type="button" className="btn" onClick={() => openSignIn("Sign in to see your journal on any device.")}>
                  Sign in to see yours
                </button>
              )}
            </div>
          </section>
        )
      ) : (
        <>
          <Summary s={s} />
          <div className="seg tr__seg" role="group" aria-label="Which trades">
            <button type="button" aria-pressed={tab === "open"} onClick={() => setShow("open")}>
              Open {s.open}
            </button>
            <button type="button" aria-pressed={tab === "closed"} onClick={() => setShow("closed")}>
              Closed {s.closed}
            </button>
          </div>
          {rows.length === 0 ? (
            <p className="panel tr__msg t2">{tab === "open" ? "No open trades." : "No closed trades yet."}</p>
          ) : (
            <ul className="tr__list">
              {rows.map((t) => (
                <Row key={t.id} t={t} edit={(closing) => (setEdit({ trade: t, closing, isNew: false }), window.scrollTo({ top: 0 }))} remove={() => void remove(t)} />
              ))}
            </ul>
          )}
        </>
      )}
      <p className="t3 tr__fine">Only you can see your journal. Your results come from what you type in, so they're as accurate as your entries.</p>
    </div>
  );
}

function Summary({ s }: { s: ReturnType<typeof stats> }) {
  if (!s.closed) return <p className="panel tr__msg t2">Close a trade and your results appear here.</p>;
  return (
    <section className="panel tr__sum" aria-label="Your results">
      <dl className="mono">
        <div>
          <dt>{s.charges > 0 ? "Result after charges" : "Result before charges"}</dt>
          <dd className={upDown(s.net)}>
            {arrow(s.net)} {fmtMoney(Math.abs(s.net))}
          </dd>
        </div>
        <div>
          <dt>Won</dt>
          <dd>
            {s.wins} <small>of {s.closed}</small>
          </dd>
        </div>
        <div>
          <dt>Average win</dt>
          <dd>{s.avgWin === null ? "–" : fmtMoney(s.avgWin)}</dd>
        </div>
        <div>
          <dt>Average loss</dt>
          <dd>{s.avgLoss === null ? "–" : fmtMoney(Math.abs(s.avgLoss))}</dd>
        </div>
        {s.avgR !== null && (
          <div title="1R is what you planned to lose. +2R means you made twice that.">
            <dt>Average, in planned risk</dt>
            <dd>{fmtR(s.avgR)}</dd>
          </div>
        )}
      </dl>
      <ul className="tr__tells t2">
        {s.closed < ENOUGH && <li>{s.closed === 1 ? "One closed trade is" : `${s.closed} closed trades are`} too few to judge how you trade. Look again after {ENOUGH}.</li>}
        {s.pastStop > 0 && <li>{s.pastStop === 1 ? "One trade" : `${s.pastStop} trades`} lost more than your Safe price allowed.</li>}
        {s.closed > s.withStop && <li>{s.closed - s.withStop === 1 ? "One closed trade" : `${s.closed - s.withStop} closed trades`} had no Safe price written down.</li>}
        {s.avgWin !== null && s.avgLoss !== null && s.avgWin < -s.avgLoss && <li>Your average loss is bigger than your average win.</li>}
        {s.charges > 0 && <li>Charges came to {fmtMoney(s.charges)}.</li>}
      </ul>
    </section>
  );
}

function Row({ t, edit, remove }: { t: Trade; edit: (closing: boolean) => void; remove: () => void }) {
  const inst = getInstrument(t.symbol);
  const live = useAllTicks()[t.symbol]?.price ?? NaN;
  const open = t.exit === null;
  // only a share's own price tells what a share trade is worth; a contract has its own price
  const now = open && t.kind === "share" && inst && inst.assetClass !== "index" && Number.isFinite(live) ? live : null;
  const v = open ? result(t, now) : result(t);
  const risk = planned(t);
  return (
    <li className="panel tr__row">
      <div className="tr__what">
        <b className="mono">{t.contract ?? t.symbol}</b>
        <span className="t2">
          {t.side === "buy" ? "Bought" : "Sold"} {fmtNum(t.qty, t.qty % 1 ? 2 : 0)} at ₹{fmtNum(t.entry, 2)}
          {!open && `, closed at ₹${fmtNum(t.exit as number, 2)}`}
        </span>
        <span className="t3">
          {fmtDate(t.openedOn)}
          {t.closedOn && t.closedOn !== t.openedOn ? ` to ${fmtDate(t.closedOn)}` : ""}
          {t.stop !== null && ` · Safe ₹${fmtNum(t.stop, 2)}`}
          {t.target !== null && ` · Target ₹${fmtNum(t.target, 2)}`}
        </span>
      </div>
      <div className="tr__res mono">
        {v === null ? (
          <span className="t3">Open</span>
        ) : (
          <>
            <b className={upDown(v)}>
              {arrow(v)} {fmtMoney(Math.abs(v))}
            </b>
            <small className="t3">{open ? `at ₹${fmtNum(now as number, 2)}` : risk ? fmtR(v / risk) : ""}</small>
          </>
        )}
      </div>
      {(t.reason || t.lesson || pastStop(t)) && (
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
          {pastStop(t) && <p className="c-short">Closed beyond the Safe price.</p>}
        </div>
      )}
      <div className="tr__rowacts">
        {open && (
          <button type="button" className="btn btn--sm" onClick={() => edit(true)}>
            Close trade
          </button>
        )}
        <button type="button" className="btn btn--ghost btn--icon btn--sm" aria-label={`Edit ${t.symbol}`} onClick={() => edit(false)}>
          <Pencil size={14} />
        </button>
        <button type="button" className="btn btn--ghost btn--icon btn--sm" aria-label={`Delete ${t.symbol}`} onClick={remove}>
          <Trash2 size={14} />
        </button>
      </div>
    </li>
  );
}

const text = (x: number | null) => (x === null || !Number.isFinite(x) ? "" : String(x));
function TradeForm({ start, signedIn, close, saved }: { start: Editing; signedIn: boolean; close: () => void; saved: (t: Trade) => void }) {
  const t = start.trade;
  const [kind, setKind] = useState(t.kind);
  const [side, setSide] = useState(t.side);
  const [f, setF] = useState({ symbol: t.symbol, contract: t.contract ?? "", qty: text(t.qty), entry: text(t.entry), stop: text(t.stop), target: text(t.target), openedOn: t.openedOn, exit: text(t.exit), closedOn: t.closedOn ?? today(), charges: t.charges ? text(t.charges) : "", reason: t.reason ?? "", lesson: t.lesson ?? "" });
  const [done, setDone] = useState(start.closing || t.exit !== null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const put = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));

  const read = (): Trade | string => {
    const v = { qty: amount(f.qty), entry: amount(f.entry), stop: amount(f.stop), target: amount(f.target), exit: amount(f.exit), charges: amount(f.charges) ?? 0 };
    const up = side === "buy" ? 1 : -1;
    if (!/^[A-Z0-9][A-Z0-9&._:-]*$/.test(f.symbol.trim())) return "Enter what you traded, for example RELIANCE.";
    if (!((v.qty ?? 0) > 0)) return "Enter how many you traded.";
    if (!((v.entry ?? 0) > 0)) return "Enter the price you traded at.";
    if (v.stop !== null && !(v.stop > 0 && ((v.entry as number) - v.stop) * up > 0)) return side === "buy" ? "The Safe price must be below the price you bought at." : "The Safe price must be above the price you sold at.";
    if (v.target !== null && !(v.target > 0 && (v.target - (v.entry as number)) * up > 0)) return side === "buy" ? "The target must be above the price you bought at." : "The target must be below the price you sold at.";
    if (!f.openedOn || f.openedOn > today()) return "Enter the day you opened it, today or earlier.";
    if (done && !(v.exit !== null && v.exit >= 0)) return "Enter the price you closed at.";
    if (done && (!f.closedOn || f.closedOn < f.openedOn || f.closedOn > today())) return "Enter the day you closed it, between the day you opened it and today.";
    if (!(v.charges >= 0)) return "Enter the charges as a number, or leave the box empty.";
    return { id: t.id, symbol: f.symbol.trim(), kind, contract: (kind !== "share" && f.contract.trim()) || null, side, qty: v.qty as number, entry: v.entry as number, stop: v.stop, target: v.target, openedOn: f.openedOn, exit: done ? v.exit : null, closedOn: done ? f.closedOn : null, charges: v.charges, reason: f.reason.trim() || null, lesson: (done && f.lesson.trim()) || null };
  };
  const now = read();
  const estimate = () => {
    if (typeof now === "string" || now.exit === null) return setErr(typeof now === "string" ? now : null);
    const way = wayOf(now.kind, now.openedOn === now.closedOn);
    const [buy, sell] = side === "buy" ? [now.entry, now.exit] : [now.exit, now.entry];
    const c = chargesOf({ way, qty: now.qty, buy, sell, ...usualBrokerage(way) });
    setErr(null);
    setF((x) => ({ ...x, charges: c.total.toFixed(2) }));
    toast("Filled in with an estimate. Your contract note has the exact amount.");
  };
  const preview = typeof now === "string" || now.exit === null ? null : result(now);

  const submit = async () => {
    if (typeof now === "string") return setErr(now);
    setErr(null);
    if (!signedIn) return openSignIn("Sign in to keep your journal. What you typed stays here.");
    setBusy(true);
    try {
      const r = await journalApi.save(now);
      track("journal_save", { kind: now.kind, closed: now.exit !== null, new: start.isNew });
      saved(r.trade);
    } catch (e) {
      setErr(errorText(e));
      setBusy(false);
    }
  };
  return (
    <form
      className="panel tr__form"
      aria-label={start.closing ? "Close trade" : start.isNew ? "Add a trade" : "Edit trade"}
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <h2 className="serif">{start.closing ? `Close ${t.contract ?? t.symbol}` : start.isNew ? "Add a trade" : "Edit trade"}</h2>
      {!start.closing && (
        <>
          <div className="tr__picks">
            <KindPicker kind={kind} set={setKind} />
            <div className="tkinds" role="group" aria-label="Bought or sold first">
              <button type="button" aria-pressed={side === "buy"} onClick={() => setSide("buy")}>
                Bought
              </button>
              <button type="button" aria-pressed={side === "sell"} onClick={() => setSide("sell")}>
                Sold first
              </button>
            </div>
          </div>
          <div className="tr__three">
            <Field label="Share or index">
              <SymbolInput value={f.symbol} set={(symbol) => setF((x) => ({ ...x, symbol }))} />
            </Field>
            <Field label={kind === "share" ? "How many shares" : "How many units"} hint={kind === "share" ? undefined : "Lots × units in one lot"}>
              <input className="input mono" inputMode="decimal" value={f.qty} onChange={put("qty")} />
            </Field>
            <Field label="Date">
              <input className="input mono" type="date" max={today()} value={f.openedOn} onChange={put("openedOn")} />
            </Field>
          </div>
          {kind !== "share" && (
            <Field label="Contract" hint="Optional">
              <input className="input mono" maxLength={60} value={f.contract} placeholder={kind === "option" ? "RELIANCE 25 JAN 1220 CE" : "RELIANCE 25 JAN FUT"} onChange={put("contract")} />
            </Field>
          )}
          <div className="tr__three">
            <Field label="Price (₹)">
              <input className="input mono" inputMode="decimal" value={f.entry} onChange={put("entry")} />
            </Field>
            <Field label="Safe (stop-loss) (₹)" hint="The one you planned at the start">
              <input className="input mono" inputMode="decimal" value={f.stop} onChange={put("stop")} />
            </Field>
            <Field label="Target (₹)" hint="Optional">
              <input className="input mono" inputMode="decimal" value={f.target} onChange={put("target")} />
            </Field>
          </div>
          <Field label="Why did you take it?">
            <textarea className="input" rows={2} maxLength={500} value={f.reason} onChange={put("reason")} placeholder="Trend is up and it bounced from last week's low" />
          </Field>
          <label className="tr__check">
            <input type="checkbox" checked={done} onChange={(e) => setDone(e.target.checked)} /> I've closed this trade
          </label>
        </>
      )}
      {done && (
        <>
          <div className="tr__three">
            <Field label="Closed at (₹)">
              <input className="input mono" inputMode="decimal" value={f.exit} onChange={put("exit")} autoFocus={start.closing} />
            </Field>
            <Field label="Date closed">
              <input className="input mono" type="date" min={f.openedOn} max={today()} value={f.closedOn} onChange={put("closedOn")} />
            </Field>
            <Field label="Brokerage and taxes (₹)" hint="From your contract note">
              <input className="input mono" inputMode="decimal" value={f.charges} onChange={put("charges")} />
            </Field>
          </div>
          <button type="button" className="u-link tr__keep" onClick={estimate}>
            Estimate the charges for me
          </button>
          <Field label="What did you learn?" hint="Optional">
            <textarea className="input" rows={2} maxLength={500} value={f.lesson} onChange={put("lesson")} />
          </Field>
          {preview !== null && (
            <p className="tr__prev" aria-live="polite">
              Result{" "}
              <b className={`mono ${upDown(preview)}`}>
                {arrow(preview)} {fmtMoney(Math.abs(preview))}
              </b>
            </p>
          )}
        </>
      )}
      {err && (
        <p className="form-err" role="alert">
          {err}
        </p>
      )}
      <div className="tr__acts">
        <button type="submit" className="btn btn--primary" disabled={busy}>
          {busy ? "Saving…" : "Save"}
        </button>
        <button type="button" className="btn btn--ghost" onClick={close}>
          Cancel
        </button>
      </div>
    </form>
  );
}
