// The Tudumm reading: a bull, an owl (watching, no side) or a bear, inside a ring with one arc per check.
import type { CSSProperties } from "react";
import { mood, type Mood, type Side, type Way } from "../engine/mood";
import type { Signal } from "../engine/types";

/* Drawn on a 48 by 48 grid; holes show whatever is behind. */
const FACE: Record<Side, string> = {
  // horns, ears, long face, eyes, nostrils
  bull: "M6.4 7.2c-1.6 6.6.9 12.4 7.6 14.5-3-.2-5.9.5-8.4 2.2 1.7 3.4 4.8 5.1 8.6 4.8l2.3 7.6c.5 4 3.600 6.700 7.500 6.700s7-2.700 7.500-6.700l2.300-7.600c3.800.3 6.900-1.400 8.600-4.800-2.500-1.700-5.400-2.400-8.400-2.200 6.700-2.100 9.200-7.900 7.600-14.500-1.700 4.900-5.300 7.400-10.500 7.600-2.200-1.200-4.600-1.800-7.100-1.800s-4.900.6-7.100 1.800c-5.200-.2-8.800-2.700-10.500-7.600ZM18.200 24.600a1.900 1.900 0 1 1 0 3.800 1.900 1.900 0 0 1 0-3.800Zm11.600 0a1.900 1.900 0 1 1 0 3.800 1.900 1.900 0 0 1 0-3.800ZM21.300 36a1.300 1.300 0 1 1 0 2.600 1.300 1.300 0 0 1 0-2.600Zm5.400 0a1.300 1.300 0 1 1 0 2.600 1.300 1.300 0 0 1 0-2.600Z",
  // round ears, wide head, eyes, muzzle with a nose in it
  bear: "M12 7.500a6.300 6.300 0 0 0-4.900 10.200C6 19.900 5.400 22.300 5.400 25c0 9.600 8.100 16.500 18.600 16.500S42.600 34.600 42.600 25c0-2.700-.6-5.100-1.700-7.300A6.300 6.300 0 1 0 30.800 10.300a23 23 0 0 0-13.600 0A6.300 6.300 0 0 0 12 7.500ZM15.800 20.700a2 2 0 1 1 0 4 2 2 0 0 1 0-4Zm16.400 0a2 2 0 1 1 0 4 2 2 0 0 1 0-4ZM24 25.200c4.800 0 8.300 2.700 8.300 6.300S28.800 37.700 24 37.700s-8.300-2.600-8.300-6.200 3.500-6.300 8.300-6.300Zm0 2.400c-2.300 0-3.700.9-3.700 2.200 0 1.400 1.700 2.900 3.700 2.900s3.700-1.500 3.700-2.900c0-1.300-1.400-2.200-3.700-2.200Z",
  // ear tufts, body, two big eyes with pupils, beak
  neutral: "M8.200 6.300c0 4.300.3 7.700 1 10.400A17.600 17.600 0 0 0 7.300 25c0 9.600 7.200 16.700 16.700 16.700S40.700 34.600 40.700 25c0-3-.7-5.800-1.900-8.300.7-2.700 1-6.100 1-10.400-3.500.4-6.700 1.500-9.400 3.200a18.500 18.500 0 0 0-12.800 0C14.900 7.800 11.700 6.700 8.200 6.300ZM16.700 15.700a6.700 6.700 0 1 1 0 13.400 6.700 6.700 0 0 1 0-13.400Zm14.600 0a6.700 6.700 0 1 1 0 13.400 6.700 6.700 0 0 1 0-13.400ZM16.700 19.500a2.900 2.900 0 1 0 0 5.800 2.900 2.900 0 0 0 0-5.800Zm14.600 0a2.900 2.900 0 1 0 0 5.800 2.900 2.900 0 0 0 0-5.800ZM24 27.300l2.800 3.300L24 35.200l-2.800-4.600L24 27.300Z",
};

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
