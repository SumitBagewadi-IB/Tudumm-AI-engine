// Why there is no call, and what would change it.
import { Check, Circle } from "lucide-react";
import { NEED, verdict } from "../engine/readiness";
import type { Instrument } from "../engine/types";

export function WhatItNeeds({ inst }: { inst: Instrument }) {
  const r = verdict(inst.signal);
  if (!r) return null;
  const steps: [boolean, string][] = [
    [r.trend, "A clear trend"],
    [r.momentum, "Recent moves that match it"],
    [r.agree >= NEED, `At least ${NEED} checks agreeing${r.momentum ? ` (${r.agree} now)` : ""}`],
  ];
  return (
    <section className="panel needs" aria-label="Why there's no consideration">
      <p className="eyebrow">Why there's no consideration</p>
      <p className="t2">{r.why}</p>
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
      <summary>What the icons mean</summary>
      <ol>
        <li>
          <b>The symbol</b> is the reading: a bull when the data leans up, a bear when it leans down, and two triangles with a level bar when it's mixed or the price has no trend.
        </li>
        <li>
          <b>The ring</b> has five parts, one for each check: trend, volume, F&O positions, value and the wider market. Green points up, red points down, grey has no clear side.
        </li>
        <li>
          <b>A filled face</b> is a strong reading: the checks lean the same way and by a lot. Trend counts the most.
        </li>
        <li>
          <b>A consideration is separate.</b> When the trend, recent moves and at least {NEED} checks line up, a research analyst reviews it. If they agree, you get an entry, a Safe price and two targets.
        </li>
      </ol>
      <p className="t3">A reading describes the data today. It isn't a forecast or advice.</p>
    </details>
  );
}
