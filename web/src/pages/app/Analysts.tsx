// Who is behind what Tudumm shows: three AI Analysts (fixed rules, a list each evening) and the
// people who publish calls. The two are kept apart, because only people publish calls.
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Bot, Check, UserRound } from "lucide-react";
import { useAnalysts, type AiTier, type AnalystsRes, type Person } from "../../api/analysts";
import { pricesNote } from "../../api/opps";
import { track } from "../../api/events";
import type { PlanDef } from "../../api/types";
import { PlanButton } from "../../components/plans";
import { EmptyState } from "../../components/ui";
import { useDocumentTitle } from "../../components/hooks";
import { isCovered } from "../../engine/universe";
import { fmtDate, fmtSignedPct, MINUS, upDown, UPDATING } from "../../engine/format";

const AI: Record<PlanDef["id"], { name: string; line: string; checks: string[] }> = {
  free: {
    name: "Basic",
    line: "Finds stocks that are already rising.",
    checks: ["Easy to buy and sell: ₹5 crore or more traded a day", "Price above a rising 50-day average", "50-day average above the 200-day one"],
  },
  pro: {
    name: "Intermediate",
    line: "Keeps only the ones rising fastest.",
    checks: ["Everything Basic checks", "Among the strongest 30% over six months"],
  },
  elite: {
    name: "Pro",
    line: "Keeps only the ones near their high, without a rush of buyers.",
    checks: ["Everything Intermediate checks", "Within 10% of its 52-week high", "Not overcrowded with recent buying"],
  },
};
const FIRST = 6;
const inr = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

export default function Analysts() {
  useDocumentTitle("Analysts · Tudumm");
  const q = useAnalysts();
  const d = q.data;
  useEffect(() => track("analysts_view"), []);
  return (
    <div className="ans">
      <header className="phead">
        <div>
          <p className="eyebrow phead__eyebrow">Analysts</p>
          <h1 className="phead__title serif">
            Three AI Analysts, <em>and the people who publish calls.</em>
          </h1>
        </div>
        <p className="phead__note">The AI Analysts test every NSE share each evening and list the ones that pass. Only people publish calls, with an entry, a stop and targets.</p>
      </header>

      <section className="ans__sec" aria-labelledby="ai-h">
        <header>
          <h2 id="ai-h" className="serif">
            <Bot size={19} aria-hidden="true" /> AI Analysts
          </h2>
          {d?.ai && (
            <p className="t2">
              {d.ai.scanned.toLocaleString("en-IN")} shares tested after the close on {fmtDate(d.ai.date)}. Each analyst is stricter than the one before. {pricesNote(d.ai.prices, d.ai.date)}.
            </p>
          )}
        </header>
        {d?.ai ? (
          <>
            <div className="ans__ai">
              {d.ai.tiers.map((t) => (
                <AiCard key={t.id} t={t} hold={d.ai!.hold} />
              ))}
            </div>
            <HowMeasured ai={d.ai} />
          </>
        ) : (
          <div className="panel">
            {q.error && !d ? (
              <EmptyState title="The analysts couldn't be loaded." action={<button type="button" className="btn" onClick={() => void q.reload()}>Try again</button>} />
            ) : !d ? (
              <EmptyState title="Loading the analysts…" />
            ) : (
              <EmptyState title="The first lists arrive this evening.">They're made after NSE publishes the day's prices.</EmptyState>
            )}
          </div>
        )}
      </section>

      {d && (
        <section className="ans__sec" aria-labelledby="ppl-h">
          <header>
            <h2 id="ppl-h" className="serif">
              <UserRound size={19} aria-hidden="true" /> Research analysts
            </h2>
            <p className="t2">People who study a stock and put their name on a call. Every result counts towards their record.</p>
          </header>
          {d.people.length ? (
            <div className="ans__people">
              {d.people.map((p) => (
                <PersonCard key={p.id} p={p} />
              ))}
            </div>
          ) : (
            <div className="panel">
              <EmptyState title="No analyst has published yet.">When one does, their name, registration number and full record appear here.</EmptyState>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

function AiCard({ t, hold }: { t: AiTier; hold: number }) {
  const a = AI[t.id];
  const [all, setAll] = useState(false);
  const r = t.record;
  return (
    <article className="panel ancard" aria-label={`AI Analyst ${a.name}`}>
      <header>
        <h3>{a.name}</h3>
        <span className="mono ancard__n">
          <b>{t.count}</b> {t.count === 1 ? "stock" : "stocks"}
        </span>
      </header>
      <p className="ancard__line serif">{a.line}</p>
      <ul className="plan__list">
        {a.checks.map((x) => (
          <li key={x}>
            <Check size={14} aria-hidden="true" /> {x}
          </li>
        ))}
      </ul>
      {r && (
        <dl className="ancard__rec" aria-label={`Past results, ${hold} trading days after listing`}>
          <div>
            <dt>Average after {hold} days</dt>
            <dd className={`mono ${r.avgPct >= 0 ? "c-long" : "c-short"}`}>{fmtSignedPct(r.avgPct)}</dd>
          </div>
          <div>
            <dt>Average stock, same days</dt>
            <dd className={`mono ${r.marketPct >= 0 ? "c-long" : "c-short"}`}>{fmtSignedPct(r.marketPct)}</dd>
          </div>
          <div>
            <dt>Ended higher</dt>
            <dd className="mono">{r.winPct}%</dd>
          </div>
        </dl>
      )}
      {t.access ? (
        t.rows.length ? (
          <>
            <ul className="ancard__list">
              {(all ? t.rows : t.rows.slice(0, FIRST)).map((x) => (
                <li key={x.symbol}>
                  <span>
                    {isCovered(x.symbol) ? (
                      <Link to={`/app/i/${x.symbol}`} className="mono u-link">
                        {x.symbol}
                      </Link>
                    ) : (
                      <b className="mono">{x.symbol}</b>
                    )}
                    <small className="t3">{x.name}</small>
                  </span>
                  <span className="mono">
                    {x.price === null ? UPDATING : inr(x.price)}
                    <small className={upDown(x.changePct)}>{x.changePct === null ? "" : fmtSignedPct(x.changePct)}</small>
                  </span>
                </li>
              ))}
            </ul>
            <div className="ancard__foot">
              {t.rows.length > FIRST && (
                <button type="button" className="btn btn--sm" aria-expanded={all} onClick={() => setAll((x) => !x)}>
                  {all ? "Show fewer" : `Show all ${t.rows.length}`}
                </button>
              )}
              {t.id === "elite" && (
                <Link to="/app/opportunities" className="btn btn--sm">
                  See the details
                </Link>
              )}
            </div>
          </>
        ) : (
          <p className="t2">No stock passed today. That happens in weak markets.</p>
        )
      ) : (
        <div className="ancard__lock">
          <p className="t2">
            The {count(t.count, "stock")} on this list {t.count === 1 ? "comes" : "come"} with the {a.name} plan.
          </p>
          <PlanButton plan={t.id === "elite" ? "elite" : "pro"} from="analysts" className="btn--primary" />
        </div>
      )}
    </article>
  );
}

function HowMeasured({ ai }: { ai: NonNullable<AnalystsRes["ai"]> }) {
  const r = ai.tiers.find((t) => t.record)?.record;
  if (!r) return null;
  return (
    <p className="t3 ans__fine">
      Results are worked out from past prices for lists made between {fmtDate(r.from)} and {fmtDate(r.to)}: bought at the next open, sold after {ai.hold} trading days or at the exit level, less {ai.costPct.toFixed(2)}% costs. Nobody traded these. In some
      earlier months the stricter lists did no better than the simpler ones, and the future can differ. A stock on a list is something to research, not a call to buy.
    </p>
  );
}

function PersonCard({ p }: { p: Person }) {
  const flat = p.closed - p.wins - p.losses;
  return (
    <article className="panel pcard" aria-label={p.name}>
      <header>
        <span className="pcard__ini serif" aria-hidden="true">
          {p.name
            .split(/\s+/)
            .slice(0, 2)
            .map((x) => x[0]?.toUpperCase())
            .join("")}
        </span>
        <div>
          <h3>{p.name}</h3>
          <p className="t3">{p.regNo ? <span className="mono">{p.regNo}</span> : "No registration number given"}</p>
        </div>
        {!p.active && <span className="chip">No longer publishing</span>}
      </header>
      {p.focus && <p className="pcard__focus">{p.focus}</p>}
      {p.bio && <p className="t2">{p.bio}</p>}
      <dl className="ancard__rec">
        <div>
          <dt>Calls</dt>
          <dd className="mono">{p.calls}</dd>
        </div>
        <div>
          <dt>Won / lost{flat ? " / flat" : ""}</dt>
          <dd className="mono">{p.closed ? `${p.wins} / ${p.losses}${flat ? ` / ${flat}` : ""}` : "—"}</dd>
        </div>
        <div>
          <dt title="In multiples of the risk taken on each call">Total result</dt>
          <dd className={`mono ${p.totalR === null ? "" : p.totalR >= 0 ? "c-long" : "c-short"}`}>{p.totalR === null ? "—" : `${p.totalR < 0 ? MINUS : p.totalR > 0 ? "+" : ""}${Math.abs(p.totalR).toFixed(2)}R`}</dd>
        </div>
      </dl>
      <p className="t3 pcard__note">{p.closed === 0 ? "No closed calls yet, so there's no record to judge." : p.closed < 30 ? "Too few closed calls to judge." : "R is the result in multiples of the risk taken."}</p>
      {p.open.length > 0 && (
        <ul className="pcard__open" aria-label="Open calls">
          {p.open.map((o) => (
            <li key={o.symbol}>
              <Link to={`/app/i/${o.symbol}`} className="chip">
                <span className={o.direction === "LONG" ? "c-long" : "c-short"} aria-hidden="true">
                  {o.direction === "LONG" ? "▲" : "▼"}
                </span>{" "}
                {o.symbol} {o.direction === "LONG" ? "long" : "short"}
              </Link>
            </li>
          ))}
        </ul>
      )}
      {(p.lastCallAt || p.ideas > 0) && (
        <p className="t3">
          {p.lastCallAt && `Last call ${fmtDate(p.lastCallAt.slice(0, 10))}`}
          {p.lastCallAt && p.ideas > 0 && " · "}
          {p.ideas > 0 && (
            <Link className="u-link" to="/app/invest">
              {count(p.ideas, "long-term idea")}
            </Link>
          )}
        </p>
      )}
    </article>
  );
}
