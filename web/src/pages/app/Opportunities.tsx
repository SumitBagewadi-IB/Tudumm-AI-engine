// The nightly scan: every NSE share, and the ones that passed all six tests.
import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Check, Minus } from "lucide-react";
import { EXTRAS, useOpps, type ListPrices, type OppRow, type OppsReady } from "../../api/opps";
import { NightlyCard } from "../../components/nightly";
import { PlanNudge } from "../../components/plans";
import { ShareButton } from "../../components/share";
import { oppItem } from "../../components/shareItems";
import { EmptyState } from "../../components/ui";
import { usePageTitle } from "../../components/hooks";
import { isCovered } from "../../engine/universe";
import { fmtDate, fmtSignedPct, upDown, UPDATING } from "../../engine/format";

type Tab = "all" | "new" | "fno";
type Sort = "traded" | "momentum" | "calm";
const PAGE = 24;
const inr = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function Opportunities() {
  usePageTitle("/app/opportunities");
  const q = useOpps();
  const o = q.data;
  return (
    <div className="opps">
      <header className="phead">
        <div>
          <p className="eyebrow phead__eyebrow">Opportunities</p>
          <h1 className="sr-only">Opportunities</h1>
        </div>
      </header>
      {o?.available ? (
        <>
          <Ready o={o} />
          <NightlyCard from="opportunities" />
        </>
      ) : (
        <div className="panel">
          {q.error && !o ? (
            <EmptyState title="The scan couldn't be loaded." action={<button type="button" className="btn" onClick={() => void q.reload()}>Try again</button>} />
          ) : !o ? (
            <EmptyState title="Loading the scan…" />
          ) : (
            <EmptyState title="The first scan hasn't run yet.">It runs each trading evening, once NSE publishes the day's prices.</EmptyState>
          )}
        </div>
      )}
    </div>
  );
}

function Ready({ o }: { o: OppsReady }) {
  const [tab, setTab] = useState<Tab>("all");
  const [sort, setSort] = useState<Sort>("traded");
  const [n, setN] = useState(PAGE);
  const shared = useSearchParams()[0].get("stock");
  const rows = useMemo(() => {
    const list = o.rows.filter((r) => (tab === "new" ? r.days === 1 : tab === "fno" ? r.fut : true));
    if (sort === "momentum") list.sort((a, b) => b.momentumPct - a.momentumPct);
    if (sort === "calm") list.sort((a, b) => a.atrPct - b.atrPct);
    // a stock someone shared comes first
    return shared ? [...list.filter((r) => r.symbol === shared), ...list.filter((r) => r.symbol !== shared)] : list;
  }, [o, tab, sort, shared]);
  const tabs: [Tab, string, number][] = [
    ["all", "All", o.funnel.listed],
    ["new", "New today", o.rows.filter((r) => r.days === 1).length],
    ["fno", "With futures and options", o.fnoCount],
  ];
  return (
    <>
      {o.access && (
        <div className="opps__bar">
          <nav className="segtabs" aria-label="Show">
            {tabs.map(([id, label, count]) => (
              <button key={id} type="button" aria-current={tab === id ? "page" : undefined} onClick={() => (setTab(id), setN(PAGE))}>
                {label} <span className="mono t3">{count}</span>
              </button>
            ))}
          </nav>
          <label className="filters__sel">
            <span className="eyebrow">Sort</span>
            <select className="select" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
              <option value="traded">Most traded</option>
              <option value="momentum">Biggest six-month rise</option>
              <option value="calm">Smallest daily swings</option>
            </select>
          </label>
        </div>
      )}
      {rows.length ? (
        <div className="opps__grid">
          {rows.slice(0, n).map((r) => (
            <Card key={r.symbol} r={r} date={o.date} foDate={o.foDate} prices={o.prices} />
          ))}
        </div>
      ) : (
        <div className="panel">
          <EmptyState title={o.funnel.listed ? "Nothing in this group today." : "No stock passed every test today."}>{o.funnel.listed ? "Try All." : "That happens in weak markets. The next scan runs after the next close."}</EmptyState>
        </div>
      )}
      {rows.length > n && (
        <button type="button" className="btn opps__more" onClick={() => setN((x) => x + PAGE)}>
          Show more ({rows.length - n} left)
        </button>
      )}
      {o.locked > 0 && (
        <PlanNudge plan="elite" from="opportunities">
          {o.locked} more stocks passed. The Pro plan shows all {o.funnel.listed}, which are new today and which trade in futures and options.
        </PlanNudge>
      )}
    </>
  );
}

function Card({ r, date, foDate, prices }: { r: OppRow; date: string; foDate: string | null; prices: ListPrices }) {
  const fell = r.price !== null && r.price <= r.stop;
  const good = EXTRAS.filter((e) => r.extra[e.id]).length;
  return (
    <article className="panel ocard" aria-label={r.symbol}>
      <header>
        <div>
          {isCovered(r.symbol) ? (
            <Link to={`/app/i/${r.symbol}`} className="ocard__sym mono">
              {r.symbol}
            </Link>
          ) : (
            <b className="ocard__sym mono">{r.symbol}</b>
          )}
          <span className="t3 ocard__name">{r.name}</span>
        </div>
        <div className="ocard__px mono">
          {r.price === null ? UPDATING : inr(r.price)}
          <span className={upDown(r.changePct)}>{r.changePct === null ? "" : fmtSignedPct(r.changePct)}</span>
        </div>
      </header>
      <p className="ocard__tags">
        <span className={`chip ${r.days === 1 ? "chip--brand" : ""}`}>{r.days === 1 ? "New today" : `On the list ${r.days} days`}</span>
        {fell && <span className="chip c-short">Fell to its exit level since the scan</span>}
        {r.fut && <span className="chip">F&O</span>}
        <ShareButton icon className="shareicon--in" item={() => oppItem(r, date, isCovered(r.symbol), prices)} />
      </p>
      <dl>
        <div>
          <dt>Six-month rise</dt>
          <dd className="mono c-long">{fmtSignedPct(r.momentumPct, 0)}</dd>
        </div>
        <div>
          <dt>Below 52-week high</dt>
          <dd className="mono">{r.offHighPct.toFixed(1)}%</dd>
        </div>
        <div>
          <dt>Usual daily swing</dt>
          <dd className="mono">{r.atrPct.toFixed(1)}%</dd>
        </div>
        <div>
          <dt>Exit level in the test</dt>
          <dd className="mono">
            {inr(r.stop)} {r.price !== null && <small className="t3">{fmtSignedPct((r.stop / r.price - 1) * 100, 1)}</small>}
          </dd>
        </div>
        {r.fut && (
          <div>
            <dt>Futures{foDate ? `, ${fmtDate(foDate).replace(/ \d{2}$/, "")}` : ""}</dt>
            <dd>{r.fut.buildUp}</dd>
          </div>
        )}
      </dl>
      <details>
        <summary>
          {good} of {EXTRAS.length} extra checks look good
        </summary>
        <ul>
          {EXTRAS.map((e) => (
            <li key={e.id} className={r.extra[e.id] ? "is-on" : ""}>
              {r.extra[e.id] ? <Check size={13} aria-label="Good" /> : <Minus size={13} aria-label="Take care" />} {r.extra[e.id] ? e.yes : e.no}
            </li>
          ))}
        </ul>
        <p className="t3">Background only. On past prices these didn't reliably improve results.</p>
      </details>
    </article>
  );
}
