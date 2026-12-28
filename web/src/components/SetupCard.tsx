// Three first steps, shown on Signals until they're done or dismissed.
import { useState } from "react";
import { Link } from "react-router-dom";
import { Check, Circle, X } from "lucide-react";
import { useSession } from "../api/session";
import { storage, useProfile } from "../engine/profile";
import { useCallAlert } from "./callAlerts";

const HIDE = "tudumm.setup-hidden.v1";
const PROVED = "tudumm.proof-seen.v1";
export const markProofSeen = () => storage.set(PROVED, "1");

export function SetupCard({ onSetup, symbol }: { onSetup: () => void; symbol: string }) {
  const profile = useProfile();
  const me = useSession().me;
  const alert = useCallAlert(symbol, "setup");
  const [hidden, setHidden] = useState(() => storage.get(HIDE) === "1");
  const steps = [
    { done: profile.onboarded, title: "Set your capital and risk", sub: "Sizes every call for you", go: onSetup },
    { done: (me?.counts.alerts ?? 0) > 0, title: `Get told about new calls on ${symbol}`, sub: "Free, needs a sign-in", go: () => void alert.toggle() },
    { done: storage.get(PROVED) === "1", title: "Check the record yourself", sub: "Every closed call, wins and losses", to: "/app/proof" },
  ];
  const left = steps.filter((s) => !s.done).length;
  if (hidden || !left) return null;
  return (
    <section className="panel setup" aria-label="Get started">
      <header>
        <span className="eyebrow">Get started · {steps.length - left} of {steps.length} done</span>
        <button
          type="button"
          className="btn btn--ghost btn--icon btn--sm"
          aria-label="Hide these steps"
          onClick={() => {
            storage.set(HIDE, "1");
            setHidden(true);
          }}
        >
          <X size={14} />
        </button>
      </header>
      <ul>
        {steps.map((s) => {
          const body = (
            <>
              {s.done ? <Check size={15} aria-label="Done" /> : <Circle size={14} aria-hidden="true" />}
              <div>
                <b>{s.title}</b>
                <span>{s.sub}</span>
              </div>
            </>
          );
          const cls = `setup__step ${s.done ? "is-done" : ""}`;
          return <li key={s.title}>{s.to ? <Link className={cls} to={s.to}>{body}</Link> : <button type="button" className={cls} disabled={s.done} onClick={s.go}>{body}</button>}</li>;
        })}
      </ul>
    </section>
  );
}
