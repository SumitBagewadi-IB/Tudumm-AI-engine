// How many shares or lots to trade, so that being wrong costs no more than the person chose.
import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { NotebookPen } from "lucide-react";
import { track } from "../../api/events";
import { usePageTitle } from "../../components/hooks";
import { useLot } from "../../components/Strikes";
import { Field, KindPicker, kindFrom, numberFrom, SymbolInput, symbolFrom, TradeTabs, withValues } from "../../components/trading";
import { toast } from "../../components/ui";
import { fmtMoney, fmtNum } from "../../engine/format";
import { useAllTicks } from "../../engine/live";
import { updateProfile, useProfile } from "../../engine/profile";
import { amount, sizeOf, type Kind } from "../../engine/size";
import { getInstrument, useDataset } from "../../engine/universe";

const n = (x: number) => x.toLocaleString("en-IN");

export default function Size() {
  usePageTitle("/app/size");
  useDataset();
  const profile = useProfile();
  const [params] = useSearchParams();
  const [kind, setKind] = useState<Kind>(() => kindFrom(params));
  const [symbol, setSymbol] = useState(() => symbolFrom(params));
  const [contract, setContract] = useState(() => (params.get("contract") ?? "").slice(0, 60));
  const [entry, setEntry] = useState(() => numberFrom(params, "entry"));
  const [stop, setStop] = useState(() => numberFrom(params, "stop"));
  const [target, setTarget] = useState(() => numberFrom(params, "target"));
  const [lotText, setLot] = useState(() => numberFrom(params, "lot"));
  const [margin, setMargin] = useState(false);
  const [capital, setCapital] = useState(String(profile.capital));
  const [risk, setRisk] = useState(String(profile.riskPct));
  useEffect(() => {
    setCapital(String(profile.capital));
    setRisk(String(profile.riskPct));
  }, [profile.capital, profile.riskPct]);

  const inst = getInstrument(symbol);
  const live = useAllTicks()[symbol]?.price ?? NaN;
  const knownLot = useLot(symbol);
  const lot = amount(lotText) ?? knownLot;
  const cap = amount(capital) ?? NaN;
  const pct = amount(risk) ?? NaN;
  const r = sizeOf({ kind, capital: cap, riskPct: pct, entry: amount(entry) ?? NaN, stop: amount(stop), target: amount(target), lot, margin });
  const started = entry !== "" && (stop !== "" || kind === "option");
  const bad = (f: string) => (!r.ok && r.field === f && started ? r.why : null);
  const s = r.ok ? r.size : null;

  const used = useRef(false);
  useEffect(() => {
    if (!s || used.current) return;
    used.current = true;
    track("sizer_use", { from: "page", kind });
  }, [s, kind]);

  const pick = (k: Kind) => {
    if (k === kind) return;
    // an option's price has nothing to do with the share's price
    if (k === "option" || kind === "option") (setEntry(""), setStop(""), setTarget(""), setContract(""));
    setKind(k);
  };
  const choose = (x: string) => {
    if (x === symbol) return;
    setSymbol(x);
    setLot("");
    setContract("");
  };
  const changed = cap !== profile.capital || pct !== profile.riskPct;
  const okProfile = cap > 0 && cap <= 1e12 && pct >= 0.1 && pct <= 5;
  const unit = kind === "share" ? (s?.qty === 1 ? "share" : "shares") : s?.lots === 1 ? "lot" : "lots";
  const verb = s?.side === "sell" ? "Sell" : "Buy";

  return (
    <div className="tr">
      <TradeTabs />
      <header className="tr__head">
        <h1 className="serif">How much should you trade?</h1>
        <p className="t2">Decide what you can afford to lose first. The right quantity follows from that.</p>
      </header>
      <div className="tr__cols">
        <form className="panel tr__form" onSubmit={(e) => e.preventDefault()} aria-label="Your trade">
          <KindPicker kind={kind} set={pick} />
          <div className="tr__two">
            <Field label="Trading capital (₹)" bad={bad("capital")}>
              <input className="input mono" inputMode="decimal" value={capital} onChange={(e) => setCapital(e.target.value)} aria-invalid={!!bad("capital")} />
            </Field>
            <Field label="Most you'll lose on this trade (%)" bad={bad("riskPct")} hint={cap > 0 && pct > 0 && pct <= 10 ? `That is ${fmtMoney((cap * pct) / 100)}` : undefined}>
              <input className="input mono" inputMode="decimal" value={risk} onChange={(e) => setRisk(e.target.value)} aria-invalid={!!bad("riskPct")} />
            </Field>
          </div>
          {changed && okProfile && (
            <button type="button" className="u-link tr__keep" onClick={() => (updateProfile({ capital: cap, riskPct: pct }), toast("Saved to your profile"))}>
              Remember this capital and risk
            </button>
          )}
          <div className="tr__two">
            <Field label="Share or index" hint={contract || inst?.name || "Optional"}>
              <SymbolInput value={symbol} set={choose} />
            </Field>
            {kind !== "share" && (
              <Field label="Units in one lot" bad={bad("lot")} hint={knownLot && !lotText ? "Filled in for you. Check it in your broker's app." : "Your broker's app shows it"}>
                <input className="input mono" inputMode="numeric" value={lotText} placeholder={knownLot ? String(knownLot) : ""} onChange={(e) => setLot(e.target.value)} aria-invalid={!!bad("lot")} />
              </Field>
            )}
          </div>
          <Field label={kind === "option" ? "Option price you'll pay (₹)" : "Price you'll trade at (₹)"} bad={bad("entry")}>
            <input className="input mono" inputMode="decimal" value={entry} onChange={(e) => setEntry(e.target.value)} aria-invalid={!!bad("entry")} />
          </Field>
          {kind === "share" && inst && inst.assetClass !== "index" && Number.isFinite(live) && (
            <button type="button" className="u-link tr__keep" onClick={() => setEntry(live.toFixed(2))}>
              Use the latest price, ₹{fmtNum(live, 2)}
            </button>
          )}
          <div className="tr__two">
            <Field label="Safe (stop-loss) (₹)" bad={bad("stop")} hint={kind === "option" ? "Leave empty if you'd hold it to zero" : "Below your price for a Pick (buy), above it for a Drop (sell)"}>
              <input className="input mono" inputMode="decimal" value={stop} onChange={(e) => setStop(e.target.value)} aria-invalid={!!bad("stop")} />
            </Field>
            <Field label="Target (₹)" bad={bad("target")} hint="Optional">
              <input className="input mono" inputMode="decimal" value={target} onChange={(e) => setTarget(e.target.value)} aria-invalid={!!bad("target")} />
            </Field>
          </div>
          {kind === "share" && (
            <label className="tr__check">
              <input type="checkbox" checked={margin} onChange={(e) => setMargin(e.target.checked)} /> My broker lends me part of the money (intraday margin)
            </label>
          )}
        </form>

        <section className="panel tr__out" aria-live="polite" aria-label="Result">
          {!s ? (
            <p className="tr__wait t2">{!r.ok && started ? r.why : kind === "option" ? "Enter the option's price to see how many lots fit." : "Enter your price and Safe (stop-loss) to see how much fits."}</p>
          ) : s.qty === 0 ? (
            <div className="tr__zero">
              <h2 className="serif">Skip this one, or change the plan</h2>
              <p className="t2">
                {s.capped
                  ? `One ${kind === "share" ? "share" : "lot"} costs ${fmtMoney((amount(entry) ?? 0) * (kind === "share" ? 1 : (lot ?? 1)))}, which is more than your capital.`
                  : `One ${kind === "share" ? "share" : "lot"} would lose ${fmtMoney(s.oneLoses)} ${kind === "option" && amount(stop) === null ? "if it ends at zero" : "at your Safe price"}. You chose to risk at most ${fmtMoney(s.budget)}.`}
              </p>
            </div>
          ) : (
            <>
              <p className="tr__big">
                <span className="eyebrow">{verb} at most</span>
                <b className="mono">
                  {n(s.lots)} <small>{unit}</small>
                </b>
                {kind !== "share" && <span className="t2 mono">{n(s.qty)} units</span>}
              </p>
              <dl className="tr__nums mono">
                <div>
                  <dt>{kind === "option" && amount(stop) === null ? "Lost if it ends at zero" : "Lost if the Safe price is hit"}</dt>
                  <dd className="c-short">{fmtMoney(s.loss)}</dd>
                </div>
                <div>
                  <dt>{kind === "future" ? "Contract value" : s.side === "sell" ? "Value sold" : "You pay"}</dt>
                  <dd>{fmtMoney(s.value)}</dd>
                </div>
                {s.gain !== null && (
                  <div>
                    <dt>Made if the target is hit</dt>
                    <dd className="c-long">{fmtMoney(s.gain)}</dd>
                  </div>
                )}
                {s.ratio !== null && (
                  <div>
                    <dt>For each ₹1 risked</dt>
                    <dd>₹{fmtNum(s.ratio, 2)}</dd>
                  </div>
                )}
              </dl>
              {s.capped && <p className="t2">Your capital sets the limit here. Your risk alone would allow more.</p>}
              {s.ratio !== null && s.ratio < 1 && <p className="c-short">You'd risk more than you stand to make.</p>}
              {kind === "share" && s.side === "sell" && <p className="t2">Shares can't be sold short overnight, so this has to be closed the same day.</p>}
              {kind === "future" && <p className="t2">Your broker asks for a margin deposit. Check in its app that you have enough.</p>}
              {kind === "share" && margin && s.value > cap && <p className="t2">This is {fmtNum(s.value / cap, 1)} times your capital. Check that your broker allows it.</p>}
              <Link className="btn btn--primary" to={withValues("/app/journal", { new: 1, kind, symbol, contract, side: s.side, qty: s.qty, entry: amount(entry), stop: amount(stop), target: amount(target) })}>
                <NotebookPen size={15} aria-hidden="true" /> Write it in my journal
              </Link>
            </>
          )}
          <p className="t3 tr__fine">Before brokerage and taxes. A Safe price isn't a guarantee: when prices jump, you can lose more than planned.</p>
        </section>
      </div>
    </div>
  );
}
