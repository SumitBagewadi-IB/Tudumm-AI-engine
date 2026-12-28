import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Bookmark, BookmarkCheck, Plus } from "lucide-react";
import { roomsApi, useInvestRoom, type Holding, type Idea } from "../../api/rooms";
import { errorText } from "../../api/client";
import { openSignIn, useSession } from "../../api/session";
import { useDocumentTitle } from "../../components/hooks";
import { oldPrice, PlanGate, RoomError, StancePill, Tabs, Updates } from "../../components/rooms";
import { EmptyState, toast } from "../../components/ui";
import { fmtDate, fmtLevel, fmtMoney, fmtSignedPct } from "../../engine/format";
import { lotGain, totals } from "../../engine/holdings";
import { useAllTicks, useNow } from "../../engine/live";
import type { Currency, Instrument } from "../../engine/types";
import { getInstrument, instruments, useDataset } from "../../engine/universe";

type Tab = "ideas" | "saved" | "holdings" | "past";
type Act = { kind: "add"; idea: Idea | null } | { kind: "edit" | "sell"; h: Holding };

const investable = (i: Instrument) => i.assetClass !== "fx" && i.assetClass !== "index";
const px = (inst: Instrument | undefined, v: number) => (inst ? fmtLevel(inst, v) : v.toLocaleString("en-US", { maximumFractionDigits: 6 }));
/** Always two decimals (none for yen), so amounts line up side by side. */
const money = (v: number, c: Currency) => fmtMoney(v, c, c === "JPY" ? 0 : 2);
const tone = (v: number, dp: number) => (Number(v.toFixed(dp)) === 0 ? "" : v > 0 ? "c-long" : "c-short");
const qtyText = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: 8 });
function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Latest price per symbol, or null when there is none. */
function usePrices() {
  useDataset();
  const ticks = useAllTicks();
  return (symbol: string): number | null => {
    const p = ticks[symbol]?.price ?? getInstrument(symbol)?.price;
    return p && p > 0 ? p : null;
  };
}

export default function InvestRoom() {
  useDocumentTitle("Invest room · Tudumm");
  const [params, setParams] = useSearchParams();
  const linked = params.get("idea");
  const session = useSession();
  const q = useInvestRoom();
  const d = q.data;
  const [tab, setTab] = useState<Tab>("ideas");
  const [act, setAct] = useState<Act | null>(null);

  // A notification links to one idea: open the tab it lives in.
  const target = linked ? d?.ideas.find((i) => i.id === linked) : undefined;
  const seen = useRef<string | null>(null);
  useEffect(() => {
    if (!target || seen.current === target.id) return;
    seen.current = target.id;
    setTab(target.status === "closed" ? "past" : "ideas");
  }, [target]);

  const run = async (p: Promise<unknown>, done: string): Promise<boolean> => {
    try {
      await p;
      await q.reload();
      toast(done);
      return true;
    } catch (e) {
      toast(errorText(e));
      return false;
    }
  };
  const save = (i: Idea) => (session.status !== "signed_in" ? openSignIn("Sign in to save ideas.") : void run(roomsApi.save(i.id, !i.saved), i.saved ? "Removed from saved" : "Saved. You'll be notified when the analyst updates it."));
  const own = (idea: Idea | null) => {
    setAct({ kind: "add", idea });
    setTab("holdings");
    window.scrollTo(0, 0);
  };

  const active = d?.ideas.filter((i) => i.status === "active") ?? [];
  const past = d?.ideas.filter((i) => i.status === "closed") ?? [];
  const saved = d?.ideas.filter((i) => i.saved) ?? [];
  const shown = tab === "ideas" ? active : tab === "saved" ? saved : past;

  return (
    <div className="room">
      <header className="phead">
        <div>
          <p className="eyebrow phead__eyebrow">Invest room</p>
          <h1 className="phead__title serif">Ideas to hold for years</h1>
        </div>
        <p className="phead__note">Long-term research from named analysts, with the risks and what would change their mind. Your holdings stay private to you.</p>
      </header>
      {q.error && !d ? <RoomError error={q.error} onRetry={() => void q.reload()} /> : null}
      {!d && !q.error && <p className="t2" role="status">Loading the invest room…</p>}
      {d && (
        <>
          {!d.access && <PlanGate plan="Elite">Full research and tracking your holdings</PlanGate>}
          <Tabs
            label="Invest room view"
            value={tab}
            onChange={setTab}
            tabs={[
              { key: "ideas", label: "Ideas", count: active.length },
              { key: "saved", label: "Saved", count: saved.length },
              { key: "holdings", label: "My holdings", count: d.holdings.filter((h) => !h.soldOn).length },
              { key: "past", label: "Past ideas", count: past.length },
            ]}
          />
          {linked && !target && (
            <p className="room__old" role="note">
              That idea is no longer available.{" "}
              <button type="button" className="u-link" onClick={() => setParams({}, { replace: true })}>
                Dismiss
              </button>
            </p>
          )}
          {tab === "holdings" ? (
            <Holdings data={d.holdings} ideas={d.ideas} access={d.access} act={act} setAct={setAct} run={run} />
          ) : shown.length === 0 ? (
            <EmptyState title={tab === "saved" ? "You haven't saved any ideas." : tab === "past" ? "No ideas have closed yet." : "No ideas have been published yet."}>
              {tab === "past" ? "Every closed idea stays here with its result, good or bad." : tab === "ideas" ? "They appear here as soon as an analyst publishes one." : "Save an idea to be notified when the analyst updates it."}
            </EmptyState>
          ) : (
            <div className="room__list">
              {shown.map((i) => (
                <IdeaCard key={i.id} i={i} access={d.access} open={i.id === linked} onSave={() => save(i)} onOwn={() => own(i)} />
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function IdeaCard({ i, access, open, onSave, onOwn }: { i: Idea; access: boolean; open: boolean; onSave: () => void; onOwn: () => void }) {
  const inst = getInstrument(i.symbol);
  const priceOf = usePrices();
  const now = useNow(60_000);
  const [more, setMore] = useState(open);
  const el = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!open) return;
    setMore(true);
    el.current?.scrollIntoView({ block: "start" });
  }, [open]);
  const end = i.status === "closed" ? i.closePrice : priceOf(i.symbol);
  const move = i.price && end ? (end / i.price - 1) * 100 : null;
  const old = i.status === "active" ? oldPrice(inst, now) : null;
  const overdue = i.reviewBy !== null && i.status === "active" && i.reviewBy < localToday();
  return (
    <article ref={el} className="panel room__idea" aria-label={i.title}>
      <header className="room__ch">
        <div>
          <p className="room__pills">
            <Link to={`/app/i/${i.symbol}`} className="mono room__sym">
              {i.symbol}
            </Link>
            {i.stance && <StancePill stance={i.stance} />}
            {i.status === "closed" && <span className="chip">Closed</span>}
            {overdue && <span className="chip chip--brand">Review overdue</span>}
          </p>
          <h2 className="room__title">{i.title}</h2>
          <p className="t3">
            {i.analyst.name}
            {i.analyst.regNo ? ` · ${i.analyst.regNo}` : ""} · {fmtDate(i.publishedAt)} · {i.horizonMonths} months or more
          </p>
        </div>
        {move !== null && (
          <p className="room__move">
            <b className={`mono ${tone(move, 1)}`}>{fmtSignedPct(move, 1)}</b>
            <span className="t3">{i.status === "closed" ? "price move, start to close" : "price move since published"}</span>
          </p>
        )}
      </header>
      {i.price !== null && (
        <p className="t2 mono room__pline">
          {px(inst, i.price)} on {fmtDate(i.priceAsOf ?? i.publishedAt)} → {end === null ? "no price" : px(inst, end)}
          {i.status === "closed" ? ` on ${fmtDate(i.closePriceAsOf ?? i.closedAt ?? i.publishedAt)}` : old ? ` on ${old} (old price)` : " now"}
        </p>
      )}
      {i.locked ? (
        <p className="t3">The analyst's view, reasoning{i.updateCount ? `, ${i.updateCount} ${i.updateCount === 1 ? "update" : "updates"}` : ""} and risks come with Elite.</p>
      ) : (
        <>
          <p className={`room__text ${more ? "" : "room__text--clip"}`}>{i.thesis}</p>
          {more && (
            <>
              <h3 className="eyebrow">Risks</h3>
              <p className="room__text">{i.risks}</p>
              <h3 className="eyebrow">What would change this view</h3>
              <p className="room__text">{i.invalidation}</p>
              {i.closeReason && (
                <>
                  <h3 className="eyebrow">Why it closed</h3>
                  <p className="room__text">{i.closeReason}</p>
                </>
              )}
              <Updates items={i.updates} title="Updates" />
              {i.status === "active" && i.reviewBy && <p className="t3">Next review by {fmtDate(i.reviewBy)}.</p>}
            </>
          )}
        </>
      )}
      <p className="t3 room__disc">{i.disclosure}</p>
      <footer className="room__cf">
        {!i.locked && (
          <button type="button" className="btn btn--sm" aria-expanded={more} onClick={() => setMore((x) => !x)}>
            {more ? "Show less" : "Read it all"}
          </button>
        )}
        {(access || i.saved) && (
          <button type="button" className={`btn btn--sm ${i.saved ? "btn--on" : ""}`} aria-pressed={i.saved} onClick={onSave}>
            {i.saved ? <BookmarkCheck size={14} aria-hidden="true" /> : <Bookmark size={14} aria-hidden="true" />}
            {i.saved ? "Saved" : "Save"}
          </button>
        )}
        {access && i.status === "active" && (
          <button type="button" className="btn btn--sm" onClick={onOwn}>
            <Plus size={14} aria-hidden="true" /> I own this
          </button>
        )}
      </footer>
    </article>
  );
}

function Holdings({ data, ideas, access, act, setAct, run }: { data: Holding[]; ideas: Idea[]; access: boolean; act: Act | null; setAct: (a: Act | null) => void; run: (p: Promise<unknown>, done: string) => Promise<boolean> }) {
  const priceOf = usePrices();
  const now = useNow(60_000);
  const [drop, setDrop] = useState<string | null>(null);
  const held = data.filter((h) => !h.soldOn);
  const sold = data.filter((h) => h.soldOn);
  const sums = totals(data, priceOf);
  const idea = new Map(ideas.map((i) => [i.id, i]));
  const anyOld = held.some((h) => oldPrice(getInstrument(h.symbol), now));

  const row = (h: Holding) => {
    const inst = getInstrument(h.symbol);
    const p = h.soldOn ? h.sellPrice : priceOf(h.symbol);
    const g = lotGain(h, p);
    const old = h.soldOn ? null : oldPrice(inst, now);
    const i = h.ideaId ? idea.get(h.ideaId) : undefined;
    return (
      <tr key={h.id}>
        <td>
          <b className="mono">{h.symbol}</b>
          {i && <span className="t3"> · {i.status === "closed" ? "idea closed" : i.stance ? `analyst says ${i.stance}` : "from an idea"}</span>}
          {h.note && <span className="room__note t3">{h.note}</span>}
        </td>
        <td className="r mono">{qtyText(h.qty)}</td>
        <td className="r mono" title={`Bought ${fmtDate(h.boughtOn)}`}>
          {px(inst, h.buyPrice)}
        </td>
        <td className="r mono">
          {p === null ? "no price" : px(inst, p)}
          {old && <span className="room__note c-warn">{old}</span>}
          {h.soldOn && <span className="room__note t3">{fmtDate(h.soldOn)}</span>}
        </td>
        <td className={`r mono ${g ? tone(g.gain, 2) : ""}`}>
          {g ? money(g.gain, h.currency) : "—"}
          {g && <span className="room__note">{fmtSignedPct(g.pct, 1)}</span>}
        </td>
        <td className="r">
          <span className="room__acts">
            {drop === h.id ? (
              <>
                <button type="button" className="btn btn--sm btn--danger" onClick={() => void run(roomsApi.remove(h.id), "Deleted").then(() => setDrop(null))}>
                  Delete for good
                </button>
                <button type="button" className="btn btn--sm btn--ghost" onClick={() => setDrop(null)}>
                  Keep
                </button>
              </>
            ) : (
              <>
                {!h.soldOn && (
                  <>
                    <button type="button" className="btn btn--sm" onClick={() => setAct({ kind: "sell", h })}>
                      Sold
                    </button>
                    <button type="button" className="btn btn--sm btn--ghost" onClick={() => setAct({ kind: "edit", h })}>
                      Edit
                    </button>
                  </>
                )}
                <button type="button" className="btn btn--sm btn--ghost" onClick={() => setDrop(h.id)}>
                  Delete
                </button>
              </>
            )}
          </span>
        </td>
      </tr>
    );
  };
  const table = (rows: Holding[], now_: string) => (
    <div className="scroll-x">
      <table className="dtable">
        <thead>
          <tr>
            <th>Investment</th>
            <th className="r">Quantity</th>
            <th className="r">Bought at</th>
            <th className="r">{now_}</th>
            <th className="r">Gain or loss</th>
            <th />
          </tr>
        </thead>
        <tbody>{rows.map(row)}</tbody>
      </table>
    </div>
  );

  return (
    <div className="room__list">
      {act ? (
        <LotForm key={act.kind === "add" ? `add:${act.idea?.id ?? ""}` : `${act.kind}:${act.h.id}`} act={act} onClose={() => setAct(null)} run={run} />
      ) : (
        access && (
          <div>
            <button type="button" className="btn btn--primary" onClick={() => setAct({ kind: "add", idea: null })}>
              <Plus size={15} aria-hidden="true" /> Add a holding
            </button>
          </div>
        )
      )}
      {sums.length > 0 && (
        <div className="room__sums">
          {sums.map((t) => (
            <dl key={t.currency} className="panel room__sum">
              <div>
                <dt>Value now</dt>
                <dd className="mono">{money(t.value, t.currency as Currency)}</dd>
              </div>
              <div>
                <dt>Gain or loss</dt>
                <dd className={`mono ${tone(t.gain, 2)}`}>
                  {money(t.gain, t.currency as Currency)} {t.gainPct !== null && <small>{fmtSignedPct(t.gainPct, 1)}</small>}
                </dd>
              </div>
              <div>
                <dt>From sales</dt>
                <dd className="mono">{money(t.realised, t.currency as Currency)}</dd>
              </div>
              {t.unpriced > 0 && <p className="t3">{t.unpriced} left out: no price yet</p>}
            </dl>
          ))}
        </div>
      )}
      {anyOld && (
        <p className="room__old" role="note">
          Some prices haven't updated recently, so those values are out of date. The date is shown under each old price.
        </p>
      )}
      {held.length > 0 ? <section className="panel">{table(held, "Price now")}</section> : <EmptyState title="No holdings yet.">{access ? "Add what you own to see how it's doing. Tudumm doesn't connect to your broker or place orders." : "Adding holdings comes with Elite."}</EmptyState>}
      {sold.length > 0 && (
        <section className="panel">
          <div className="panel__head">
            <span className="eyebrow">Sold</span>
          </div>
          {table(sold, "Sold at")}
        </section>
      )}
      <p className="t3">Entered by you. Before dividends, fees, taxes and share splits.</p>
    </div>
  );
}

function LotForm({ act, onClose, run }: { act: Act; onClose: () => void; run: (p: Promise<unknown>, done: string) => Promise<boolean> }) {
  const h = act.kind === "add" ? null : act.h;
  const idea = act.kind === "add" ? act.idea : null;
  const selling = act.kind === "sell";
  useDataset();
  const options = useMemo(() => instruments.filter(investable), []);
  const [symbol, setSymbol] = useState(h?.symbol ?? idea?.symbol ?? options[0]?.symbol ?? "");
  const [qty, setQty] = useState(h ? String(h.qty) : "");
  const [price, setPrice] = useState(act.kind === "edit" && h ? String(h.buyPrice) : "");
  const [on, setOn] = useState(act.kind === "edit" && h ? h.boughtOn : localToday());
  const [note, setNote] = useState(h?.note ?? "");
  const [busy, setBusy] = useState(false);
  const inst = getInstrument(symbol);
  const n = Number(qty);
  const p = Number(price);
  const problem = !(n > 0) || !(p > 0) || !on ? "Fill in quantity, price and date." : selling && h && n > h.qty ? `You hold ${qtyText(h.qty)}.` : selling && h && on < h.boughtOn ? "The sale can't be before you bought it." : on > localToday() ? "The date can't be in the future." : null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (problem) return;
    setBusy(true);
    const ok =
      act.kind === "sell"
        ? await run(roomsApi.sell(act.h.id, { qty: n, sellPrice: p, soldOn: on }), "Sale recorded")
        : act.kind === "edit"
          ? await run(roomsApi.edit(act.h.id, { qty: n, buyPrice: p, boughtOn: on, note }), "Saved")
          : await run(roomsApi.add({ symbol, qty: n, buyPrice: p, boughtOn: on, note, ideaId: idea && idea.symbol === symbol ? idea.id : null }), "Holding added");
    setBusy(false);
    if (ok) onClose();
  };
  return (
    <form className="panel room__form" onSubmit={submit}>
      <h2>{selling ? `Record a sale of ${symbol}` : act.kind === "edit" ? `Edit ${symbol}` : "Add a holding"}</h2>
      <div className="room__fields">
        {act.kind === "add" && (
          <label className="field">
            <span>Investment</span>
            <select className="select" value={symbol} onChange={(e) => setSymbol(e.target.value)}>
              {options.map((i) => (
                <option key={i.symbol} value={i.symbol}>
                  {i.symbol} · {i.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="field">
          <span>{selling ? "Quantity sold" : "Quantity"}</span>
          <input className="input mono" type="number" inputMode="decimal" min={0} step="any" value={qty} onChange={(e) => setQty(e.target.value)} required />
        </label>
        <label className="field">
          <span>
            {selling ? "Sale price each" : "Price paid each"}
            {inst ? ` (${inst.currency})` : ""}
          </span>
          <input className="input mono" type="number" inputMode="decimal" min={0} step="any" value={price} onChange={(e) => setPrice(e.target.value)} required />
        </label>
        <label className="field">
          <span>{selling ? "Sold on" : "Bought on"}</span>
          <input className="input mono" type="date" min={selling ? h?.boughtOn : "1970-01-01"} max={localToday()} value={on} onChange={(e) => setOn(e.target.value)} required />
        </label>
        {!selling && (
          <label className="field">
            <span>Note (optional)</span>
            <input className="input" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
        )}
      </div>
      {inst?.proxyNote && act.kind === "add" && <p className="t3">{inst.proxyNote}</p>}
      <div className="room__cf">
        <button type="submit" className="btn btn--primary" disabled={busy || problem !== null}>
          {busy ? "Saving…" : selling ? "Record sale" : act.kind === "edit" ? "Save" : "Add holding"}
        </button>
        <button type="button" className="btn btn--ghost" onClick={onClose}>
          Cancel
        </button>
        {problem && (qty || price) && <span className="t3">{problem}</span>}
      </div>
    </form>
  );
}
