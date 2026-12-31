import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Check, Minus } from "lucide-react";
import { useCaps, usePlans } from "../../api/config";
import { track } from "../../api/events";
import { openSignIn, refreshMe, useSession } from "../../api/session";
import { usePageTitle } from "../../components/hooks";
import { daysLeft, paymentLanded, PlanCards, StaySignedIn } from "../../components/plans";
import { InviteCard, InvitedNote } from "../../components/Invite";
import { fmtDate } from "../../engine/format";

type Cell = boolean | string;
const ROWS: [string, Cell, Cell, Cell][] = [
  ["Every consideration, with entry, Safe price and targets", true, true, true],
  ["Evidence for each consideration, and why others have none", true, true, true],
  ["AI Analysts", "Basic", "Basic and Intermediate", "All three"],
  ["Chart tools", "Basic", "Basic and Intermediate", "All of them"],
  ["Opportunities from the nightly scan", "5 stocks", "5 stocks", "Every stock"],
  ["Position sizer", true, true, true],
  ["Alerts", "5", "100", "500"],
  ["New-consideration alerts", "Instruments you pick", "Whole watchlist", "Whole watchlist"],
  ["Told when a consideration fills, hits a target or closes", false, true, true],
  ["Download every consideration with layer scores", false, false, true],
];

type Return = "success" | "failed" | "cancelled";
/** The provider comes back to the success address even when the payment failed; `status` tells them apart. */
function returnState(q: URLSearchParams): Return | null {
  const b = q.get("billing");
  if (!b) return null;
  if (b !== "success") return "cancelled";
  const st = q.get("status");
  return st === "failed" ? "failed" : st === "cancelled" ? "cancelled" : "success";
}

export default function Plans() {
  usePageTitle("/app/plans");
  const [params, setParams] = useSearchParams();
  const picked = params.get("plan");
  const [billing, setBilling] = useState(() => returnState(params));
  const caps = useCaps();
  const plans = usePlans();
  useEffect(() => track("plan_view", { from: "app" }), []);
  // The payment page adds the buyer's email and payment id to the address: take them out at once.
  useEffect(() => {
    if (params.has("billing")) setParams(picked ? { plan: picked } : {}, { replace: true });
  }, [params, picked, setParams]);

  return (
    <div className="plansp">
      <header className="phead">
        <div>
          <p className="eyebrow phead__eyebrow">Plans</p>
          <h1 className="phead__title serif">
            The considerations are free. <em>Pay to be told in time.</em>
          </h1>
        </div>
        <p className="phead__note">Every paid plan is one payment for 30 days. It never renews by itself, so there's nothing to cancel.</p>
      </header>
      {billing && <PaymentStatus state={billing} onDone={() => setBilling(null)} />}
      <InvitedNote />
      <Current />
      <PlanCards from="plans" picked={picked} />
      <InviteCard from="plans" />
      <StaySignedIn />
      {!caps.payments && <p className="t2 plansp__note">Payments aren't open yet, so nobody can be charged. Ask to be told and you'll get a notification when they open.</p>}

      <section className="panel" aria-label="Compare plans">
        <div className="scroll-x">
          <table className="dtable cmp">
            <thead>
              <tr>
                <th>What you get</th>
                {plans.map((p) => (
                  <th key={p.id}>{p.name}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {ROWS.map(([name, ...cells]) => (
                <tr key={name}>
                  <th scope="row">{name}</th>
                  {cells.map((c, i) => (
                    <td key={i}>
                      {c === true ? <Check size={15} aria-label="Yes" className="c-brand" /> : c === false ? <Minus size={15} aria-label="No" className="t3" /> : c}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="faq" aria-label="Questions">
        <Q q="What happens when the free trial ends?">You go back to Basic. No card is taken, so nothing can be charged. Your watchlist, alerts and tracked list stay in your account, but only your 5 oldest alerts keep working, and you're no longer told when a consideration changes.</Q>
        <Q q="Can I take the free trial again?">No. It's once per email inbox. You can still earn free Intermediate days by inviting friends.</Q>
        <Q q="What if I pay before my days run out?">On the same plan, the new 30 days are added to what's left. Moving from Intermediate to Pro, the unused value of the days you paid for is turned into extra Pro days.</Q>
        <Q q="My UPI app declined the payment. Why?">Each UPI app runs its own safety checks and can stop a payment another app allows. Nothing is charged when that happens. Try another UPI app or a card. If money left your account, <Link className="u-link" to="/app/support">tell support</Link>.</Q>
        <Q q="How good are the considerations?">
          There are still too few closed considerations to judge. The latest results, wins and losses, are on <Link className="u-link" to="/app">Momentum</Link>, and each analyst's total is on <Link className="u-link" to="/app/analysts">Analysts</Link>. Look at them before you pay.
        </Q>
        <Q q="Will a paid plan make me money?">Nobody can promise that. A plan gets you told sooner and lets you see more of the reasoning. Any consideration can lose money.</Q>
        <Q q="Which markets are covered?">Considerations cover four NSE indices and 49 heavily traded NSE stocks. The AI Analysts read every NSE share each evening. Commodity and currency prices and trends are shown, without considerations.</Q>
      </section>
    </div>
  );
}

function Q({ q, children }: { q: string; children: React.ReactNode }) {
  return (
    <details className="panel">
      <summary>{q}</summary>
      <p className="t2">{children}</p>
    </details>
  );
}

function Current() {
  const p = useSession().me?.plan;
  if (p?.id === "free" && p.ended)
    return (
      <p className="plansp__cur" role="status">
        <b>{p.ended.trial ? "Your free trial ended" : `Your ${p.ended.name} plan ended`} on {fmtDate(p.ended.at)}.</b> You're on Basic now. Nothing was deleted: your {p.limits.alerts} oldest alerts keep working, and the rest stay in your account. If you get a plan again, check in Account that the ones you want are on.
      </p>
    );
  if (!p || p.id === "free") return null;
  return (
    <p className="plansp__cur" role="status">
      <b>{p.trial?.active ? "You're trying Intermediate." : `You're on ${p.name}.`}</b>{" "}
      {p.expiresAt ? `It runs until ${fmtDate(p.expiresAt)} (${daysLeft(p.expiresAt) <= 1 ? "last day" : `${daysLeft(p.expiresAt)} days left`}).` : "It has no end date."}
    </p>
  );
}

/** Back from the payment page. The provider confirms to the server, usually within seconds. */
function PaymentStatus({ state, onDone }: { state: Return; onDone: () => void }) {
  const [phase, setPhase] = useState<"wait" | "ok" | "slow">("wait");
  const guest = useSession().status === "signed_out";
  useEffect(() => {
    if (state !== "success" || guest) return;
    let stop = false;
    void (async () => {
      for (const wait of [0, 2, 3, 5, 10, 20, 20]) {
        await new Promise((r) => window.setTimeout(r, wait * 1000));
        if (stop) return;
        await refreshMe();
        if (paymentLanded()) return setPhase("ok");
      }
      setPhase("slow");
    })();
    return () => {
      stop = true;
    };
  }, [state, guest]);
  // Some payment apps come back in a different browser, where this person isn't signed in.
  if (state === "success" && guest)
    return (
      <div className="plansp__cur" role="status">
        You're back from the payment page, but not signed in on this browser. Your plan goes to the account you paid from: open Tudumm in the browser you started in to see it.{" "}
        <button type="button" className="u-link" onClick={() => openSignIn("Sign in with the account you paid from.")}>
          Sign in here
        </button>
      </div>
    );
  return (
    <div className="plansp__cur" role="status">
      {state === "cancelled" ? "The payment was cancelled. Nothing was charged. If your payment app stopped it, try another UPI app or a card." : state === "failed" ? "The payment didn't go through and your plan hasn't changed. UPI apps run their own safety checks, so if one declines it, try another app or a card." : phase === "wait" ? "Checking your payment…" : phase === "ok" ? "Payment received. Your plan is active." : (
        <>
          Your payment hasn't reached us yet. If money left your account and the plan hasn't changed in 15 minutes, <Link className="u-link" to="/app/support">tell support</Link>.
        </>
      )}{" "}
      {(state !== "success" || phase !== "wait") && (
        <button type="button" className="u-link" onClick={onDone}>
          Dismiss
        </button>
      )}
    </div>
  );
}
