// A financial year's closed journal trades, grouped the way Indian income tax treats them.
import { useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Download, FileText } from "lucide-react";
import { journalApi } from "../../api/journal";
import { openSignIn, useSession } from "../../api/session";
import { useApi } from "../../api/useApi";
import { usePageTitle } from "../../components/hooks";
import { TradeTabs } from "../../components/trading";
import { arrow, fmtMoney, upDown } from "../../engine/format";
import { BUCKET, taxCsv, taxYear, yearName, years, type Bucket, type Part, type TaxYear } from "../../engine/tax";

const money = (v: number) => (
  <span className={upDown(v)}>
    {arrow(v)} {fmtMoney(Math.abs(v))}
  </span>
);
const HOW: Record<Bucket, string> = {
  short: "Taxed at 20%, whatever your income.",
  long: "Taxed at 12.5%, after the first ₹1.25 lakh of gains in the year.",
  intraday: "Added to your income and taxed at your slab rate. A loss can only be set against same-day share profits, for up to 4 years.",
  fno: "Added to your income and taxed at your slab rate. A loss carries forward for up to 8 years if you file on time.",
};

export default function Tax() {
  usePageTitle("/app/tax");
  const session = useSession();
  const signedIn = session.status === "signed_in";
  const j = useApi(signedIn ? `journal:${session.me?.user.id ?? ""}` : null, journalApi.list, { staleMs: 30_000 });
  const list = useMemo(() => (signedIn ? (j.data?.items ?? []) : []), [signedIn, j.data]);
  const all = years(list);
  const [picked, setPicked] = useState<number | null>(null);
  const year = picked !== null && all.includes(picked) ? picked : (all[0] ?? null);
  const y = useMemo(() => (year === null ? null : taxYear(list, year)), [list, year]);
  const download = () => {
    if (!y) return;
    const url = URL.createObjectURL(new Blob([taxCsv(y)], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `tudumm-tax-${yearName(y.year)}.csv`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };
  return (
    <div className="tr">
      <TradeTabs />
      <header className="tr__head tr__head--row">
        <div>
          <h1 className="serif">Tax summary</h1>
          <p className="t2">Your closed trades for a financial year, sorted the way income tax sorts them. Hand it to your accountant.</p>
        </div>
        {y && (
          <div className="tr__acts">
            {all.length > 1 && (
              <label className="field tax__year">
                <span>Year, April to March</span>
                <select className="select" value={y.year} onChange={(e) => setPicked(Number(e.target.value))}>
                  {all.map((n) => (
                    <option key={n} value={n}>
                      {yearName(n)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <button type="button" className="btn btn--primary" onClick={download}>
              <Download size={15} aria-hidden="true" /> Download {yearName(y.year)}
            </button>
          </div>
        )}
      </header>
      {!signedIn ? (
        session.status === "unknown" ? <Wait /> : (
          <Empty title="Your year, ready for your accountant" text="Sign in and write your trades in the journal. They're sorted for tax here as you close them.">
            <button type="button" className="btn btn--primary" onClick={() => openSignIn("Sign in to see your tax summary.")}>
              Sign in
            </button>
          </Empty>
        )
      ) : j.error && !j.data ? (
        <p className="panel tr__msg" role="alert">
          Your journal didn't load.{" "}
          <button type="button" className="u-link" onClick={() => void j.reload()}>
            Try again
          </button>
        </p>
      ) : !j.data ? (
        <Wait />
      ) : !y ? (
        <Empty title="No closed trades yet" text="Close a trade in your journal and it appears here, in the right group.">
          <Link className="btn btn--primary" to="/app/journal">
            Open my journal
          </Link>
        </Empty>
      ) : (
        <Year y={y} />
      )}
      <p className="t3 tr__fine">
        This is an estimate from what you typed in your journal, not a tax return. It covers ordinary NSE and BSE shares, futures and options. It leaves out cess, surcharge, dividends, earlier years' losses, and gold or debt funds, which are taxed differently. Check it with an accountant and your broker's tax report before you file.
      </p>
    </div>
  );
}
const Wait = () => (
  <p className="panel tr__msg t2" role="status">
    Loading your trades…
  </p>
);
const Empty = ({ title, text, children }: { title: string; text: string; children: ReactNode }) => (
  <section className="panel tr__empty">
    <FileText size={30} aria-hidden="true" />
    <h2 className="serif">{title}</h2>
    <p className="t2">{text}</p>
    <div className="tr__acts">{children}</div>
  </section>
);

function Year({ y }: { y: TaxYear }) {
  const g = y.gains;
  const has = (b: Bucket) => y.parts[b].trades > 0;
  const kept = has("short") || has("long");
  return (
    <>
      {kept && (
        <section className="panel tr__sum" aria-label="Shares you kept">
          <h2 className="serif">Shares you kept</h2>
          <div className="tax__parts">
            {has("short") && <Group b="short" p={y.parts.short} />}
            {has("long") && <Group b="long" p={y.parts.long} />}
          </div>
          {g ? (
            <div className="tax__due">
              <p>
                Estimated tax on these <b className="mono">{fmtMoney(g.tax)}</b>
              </p>
              <ul className="tr__tells t2">
                {g.free > 0 && <li>{fmtMoney(g.free)} of your longer-held gains is tax free.</li>}
                {y.parts.short.gross < 0 && y.parts.long.gross > 0 && <li>Your short-held loss was taken off your longer-held gain first.</li>}
                {g.carryShort > 0 && <li>{fmtMoney(g.carryShort)} of short-held loss can be used in the next 8 years, if you file on time.</li>}
                {g.carryLong > 0 && <li>{fmtMoney(g.carryLong)} of longer-held loss can be used in the next 8 years, only against longer-held gains, if you file on time.</li>}
                <li>Worked out before charges. Some, such as STT, can't be taken off these gains; your accountant can take off the rest.</li>
              </ul>
            </div>
          ) : (
            <p className="t2">Tax rates were different in {yearName(y.year)}, so there's no estimate for it. The totals are still right for your accountant.</p>
          )}
        </section>
      )}
      {(has("intraday") || has("fno")) && (
        <section className="panel tr__sum" aria-label="Trading income">
          <h2 className="serif">Trading income</h2>
          <div className="tax__parts">
            {has("intraday") && <Group b="intraday" p={y.parts.intraday} income />}
            {has("fno") && <Group b="fno" p={y.parts.fno} income />}
          </div>
          <p className="t2 tr__fine">There's no tax figure here because it depends on the rest of your income. Turnover is every profit and loss added together as positive numbers; it helps decide whether you need an audit.</p>
        </section>
      )}
    </>
  );
}
function Group({ b, p, income = false }: { b: Bucket; p: Part; income?: boolean }) {
  return (
    <div className="tax__part">
      <h3>
        {BUCKET[b]} <small className="t3">{p.trades === 1 ? "1 trade" : `${p.trades} trades`}</small>
      </h3>
      <dl className="tr__nums tr__nums--small mono">
        <div>
          <dt>Profits</dt>
          <dd>{fmtMoney(p.profit)}</dd>
        </div>
        <div>
          <dt>Losses</dt>
          <dd>{fmtMoney(p.loss)}</dd>
        </div>
        <div>
          <dt>Before charges</dt>
          <dd>{money(p.gross)}</dd>
        </div>
        <div>
          <dt>Charges</dt>
          <dd>{fmtMoney(p.charges)}</dd>
        </div>
        <div>
          <dt>After charges</dt>
          <dd>{money(p.net)}</dd>
        </div>
        {income && (
          <div>
            <dt>Turnover</dt>
            <dd>{fmtMoney(p.turnover)}</dd>
          </div>
        )}
      </dl>
      <p className="t2">{HOW[b]}</p>
    </div>
  );
}
