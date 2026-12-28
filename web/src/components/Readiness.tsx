// "No call" at a glance: the verdict, the checks behind it, and what would change it.
import { Check, Circle, Minus, X } from "lucide-react";
import { NEED, checks, verdict, type Check as CheckRow, type Tone } from "../engine/readiness";
import type { Instrument, Signal } from "../engine/types";

const ARROW: Record<Tone, string> = { up: "↗", down: "↘", flat: "→", wait: "" };
export function VerdictTag({ s }: { s: Signal }) {
  const v = verdict(s);
  if (!v) return null;
  return (
    <span className={`vtag vtag--${v.tone}`}>
      {ARROW[v.tone] && <i aria-hidden="true">{ARROW[v.tone]}</i>}
      {v.label}
    </span>
  );
}

const WORD: Record<CheckRow["state"], string> = { for: "agrees", against: "disagrees", neutral: "neutral", none: "no data" };
export function CheckStrip({ s }: { s: Signal }) {
  const list = checks(s);
  if (!list.length) return null;
  return (
    <ul className="checks" aria-label="Checks">
      {list.map((c) => (
        <li key={c.id} className={`is-${c.state}`} title={`${c.name}: ${WORD[c.state]}`}>
          {c.state === "for" ? <Check size={12} aria-hidden="true" /> : c.state === "against" ? <X size={12} aria-hidden="true" /> : <Minus size={12} aria-hidden="true" />}
          {c.name}
          <span className="sr-only"> {WORD[c.state]}</span>
        </li>
      ))}
    </ul>
  );
}

export function WhatItNeeds({ inst }: { inst: Instrument }) {
  const r = verdict(inst.signal);
  if (!r) return null;
  const steps: [boolean, string][] = [
    [r.trend, "A clear trend"],
    [r.momentum, "Recent moves that match it"],
    [r.agree >= NEED, `At least ${NEED} checks agreeing${r.momentum ? ` (${r.agree} now)` : ""}`],
  ];
  return (
    <section className="panel needs" aria-label="Why there's no call">
      <p className="eyebrow">Why there's no call</p>
      <VerdictTag s={inst.signal} />
      <p className="t2">{r.why}</p>
      <CheckStrip s={inst.signal} />
      {r.tone !== "wait" && (
        <ol>
          {steps.map(([on, text]) => (
            <li key={text} className={on ? "is-on" : ""}>
              {on ? <Check size={15} aria-label="Met" /> : <Circle size={13} aria-label="Not met" />} {text}
            </li>
          ))}
        </ol>
      )}
      <p className="t3">{r.next ? `Still needed: ${r.next}. ` : ""}Checked again after each day's close.</p>
    </section>
  );
}

/** Opens in place, so nobody has to leave the feed to learn what the words mean. */
export function HowItDecides() {
  return (
    <details className="howto">
      <summary>How Tudumm decides</summary>
      <ol>
        <li>
          <b>Trend.</b> Is the price clearly moving up or down? If not, it's marked Sideways.
        </li>
        <li>
          <b>Strength.</b> Do the latest moves match that trend? If not, it's marked slowing.
        </li>
        <li>
          <b>Proof.</b> Do at least {NEED} of 5 checks agree: trend, volume, F&O positions, value and the wider market? If not, it's only leaning.
        </li>
        <li>
          <b>Call.</b> When all three hold, a research analyst reviews it. If they agree, you get an entry, a stop and two targets.
        </li>
      </ol>
    </details>
  );
}
