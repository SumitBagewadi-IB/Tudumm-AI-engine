// What a sit-out still needs before it becomes a call.
import { Check, Circle } from "lucide-react";
import { NEED, readiness } from "../engine/readiness";
import type { Instrument } from "../engine/types";

export function ReadyMeter({ inst }: { inst: Instrument }) {
  const r = readiness(inst.signal);
  if (!r) return null;
  const on = (r.trend ? 1 : 0) + (r.momentum ? 1 : 0) + Math.min(r.agree, NEED);
  return (
    <span className="ready" role="img" aria-label={`${on} of 5 conditions met`}>
      {[0, 1, 2, 3, 4].map((i) => (
        <i key={i} className={i < on ? "is-on" : ""} />
      ))}
    </span>
  );
}

export function WhatItNeeds({ inst }: { inst: Instrument }) {
  const s = inst.signal;
  const r = readiness(s);
  const daily = ((s as { timeframe?: string }).timeframe ?? "1D") === "1D";
  if (!r) return null;
  const steps: [boolean, string][] = [
    [r.trend, "A clear trend"],
    [r.momentum, "Momentum that agrees with it"],
    [r.agree >= NEED, r.momentum ? `At least ${NEED} layers agreeing (${r.agree} now)` : `At least ${NEED} layers agreeing`],
  ];
  return (
    <section className="panel needs" aria-label="What a call needs">
      <p className="eyebrow">What a call needs</p>
      <ol>
        {steps.map(([on, text]) => (
          <li key={text} className={on ? "is-on" : ""}>
            {on ? <Check size={15} aria-label="Met" /> : <Circle size={13} aria-label="Not met" />} {text}
          </li>
        ))}
      </ol>
      <p className="t2">
        {r.next}. {daily ? "It's checked again after each day's close." : "It's checked again after each completed bar."}
      </p>
    </section>
  );
}
