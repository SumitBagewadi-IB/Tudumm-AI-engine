// The Tudumm reading: a bull, an owl (watching, no side) or a bear, inside a ring with one arc per check.
import type { CSSProperties } from "react";
import { mood, type Mood, type Side, type Way } from "../engine/mood";
import type { Signal } from "../engine/types";
import { FACE } from "./faces";


const R = 34;
/** Five arcs with small gaps, clockwise from the top. */
const ARCS = Array.from({ length: 5 }, (_, i) => {
  const a = (k: number) => ((k * 72 - 90) * Math.PI) / 180;
  const [s, e] = [a(i + 0.06), a(i + 0.94)];
  const p = (x: number) => `${(36 + R * Math.cos(x)).toFixed(2)} ${(36 + R * Math.sin(x)).toFixed(2)}`;
  return `M${p(s)}A${R} ${R} 0 0 1 ${p(e)}`;
});

export function MoodIcon({ side, size = 24 }: { side: Side; size?: number }) {
  return (
    <svg className={`mface mface--${side}`} width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
      <path fill="currentColor" fillRule="evenodd" d={FACE[side]} />
    </svg>
  );
}

const WAY_WORD: Record<Way, string> = { up: "points up", down: "points down", flat: "no clear side", none: "no data" };
/** The face inside its ring. Each arc is one check: green up, red down, grey undecided, faint no data. */
export function MoodRing({ m, size = 64 }: { m: Mood; size?: number }) {
  return (
    <svg className={`mring mring--${m.side ?? "none"} ${m.strong ? "is-strong" : ""}`} width={size} height={size} viewBox="0 0 72 72" role="img" aria-label={`${m.label}. ${m.checks.map((c) => `${c.name} ${WAY_WORD[c.way]}`).join(", ")}.`}>
      <circle className="mring__disc" cx="36" cy="36" r="27.500" />
      {m.checks.map((c, i) => (
        <path key={c.id} className={`mring__arc is-${c.way}`} d={ARCS[i]}>
          <title>{`${c.name}: ${WAY_WORD[c.way]}`}</title>
        </path>
      ))}
      <svg x="17" y="16.500" width="38" height="38" viewBox="0 0 48 48">
        <path className="mring__face" fillRule="evenodd" d={FACE[m.side ?? "neutral"]} />
      </svg>
    </svg>
  );
}

/** Icon and word, for rows and tables. */
export function MoodTag({ s }: { s: Signal }) {
  const m = mood(s);
  return (
    <span className={`mtag mtag--${m.side ?? "none"}`} title={m.why}>
      {m.side && <MoodIcon side={m.side} size={18} />}
      {m.label}
    </span>
  );
}

/** Bear to bull, with a marker at the reading. */
export function MoodScale({ m }: { m: Mood }) {
  if (m.side === null) return null;
  return (
    <div className="mscale" style={{ "--at": `${(m.score + 100) / 2}%` } as CSSProperties} role="img" aria-label={`${m.score} on a scale from minus 100, all down, to plus 100, all up`}>
      <span aria-hidden="true">Bear</span>
      <i aria-hidden="true">
        <b />
      </i>
      <span aria-hidden="true">Bull</span>
    </div>
  );
}

/** One line per check: an arrow and its name. */
export function MoodChecks({ m }: { m: Mood }) {
  return (
    <ul className="mchecks" aria-label="What each check shows">
      {m.checks.map((c) => (
        <li key={c.id} className={`is-${c.way}`} title={`${c.name}: ${WAY_WORD[c.way]}`}>
          <i aria-hidden="true">{c.way === "up" ? "▲" : c.way === "down" ? "▼" : c.way === "flat" ? "●" : "○"}</i>
          {c.name}
          <span className="sr-only"> {WAY_WORD[c.way]}</span>
        </li>
      ))}
    </ul>
  );
}
