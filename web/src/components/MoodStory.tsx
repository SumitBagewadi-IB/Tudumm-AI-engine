// The case for each side, what would change the reading, and how it has moved over time.
import { marketApi, type MoodDay } from "../api/market";
import { useApi } from "../api/useApi";
import { fmtDate } from "../engine/format";
import { mood, type Side } from "../engine/mood";
import { cases, whatWouldChange, type Point } from "../engine/moodView";
import { isTrade, type Instrument } from "../engine/types";
import { MoodIcon } from "./Mood";

export const SIDE_WORD: Record<Side, string> = { bull: "Bull", neutral: "Neutral", bear: "Bear" };

function Case({ side, points }: { side: "bull" | "bear"; points: Point[] }) {
  return (
    <div className={`cases__side is-${side}`}>
      <h3>
        <MoodIcon side={side} size={20} /> {SIDE_WORD[side]} case
      </h3>
      {points.length ? (
        <ul>
          {points.map((p) => (
            <li key={p.id}>
              {p.text}. {p.clear && <b>Strongly.</b>}
            </li>
          ))}
        </ul>
      ) : (
        <p className="t3">Nothing points this way today.</p>
      )}
    </div>
  );
}

const and = (n: string[]) => (n.length < 2 ? n.join("") : `${n.slice(0, -1).join(", ")} and ${n[n.length - 1]}`);
export function BothSides({ inst }: { inst: Instrument }) {
  const s = inst.signal;
  const m = mood(s);
  if (m.side === null) return null;
  const c = cases(m);
  const w = whatWouldChange(m, !isTrade(s) && s.sitOutReason === "no_trend");
  return (
    <section className="panel story" aria-label="Both sides">
      <h2 className="eyebrow">Both sides</h2>
      <div className="cases">
        <Case side="bull" points={c.bull} />
        <Case side="bear" points={c.bear} />
      </div>
      {(c.undecided.length > 0 || c.missing.length > 0) && (
        <p className="t3 story__small">
          {c.undecided.length > 0 && `No clear side: ${and(c.undecided)}. `}
          {c.missing.length > 0 && `No data: ${and(c.missing)}.`}
        </p>
      )}
      <h2 className="eyebrow story__next">What would change this view</h2>
      {w.note ? (
        <p className="t2">{w.note}</p>
      ) : (
        <>
          <p className="t2">Any one of these would be enough, if the rest stays the same:</p>
          <ul className="story__list">
            {w.changes.map((x) => (
              <li key={`${x.id}${x.to}`}>
                <span>{x.text}</span>
                <span className={`story__to is-${x.to}`}>
                  <MoodIcon side={x.to} size={16} /> {SIDE_WORD[x.to]}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

const DAYS = 60;
const HALF = 22;
export function MoodHistory({ symbol }: { symbol: string }) {
  const r = useApi(`moods:${symbol}`, () => marketApi.moodDays(symbol), { staleMs: 600_000 });
  const all = r.data?.days ?? [];
  if (!all.length) return null;
  const days = all.slice(-DAYS);
  const changes = all.map((d, i) => [d, all[i - 1]] as const).filter((x): x is readonly [MoodDay, MoodDay] => !!x[1] && x[0][1] !== x[1][1]).reverse();
  const count = (s: Side) => days.filter((d) => d[1] === s).length;
  const w = 300 / Math.max(days.length, 20);
  return (
    <section className="panel story" aria-label="Mood over time">
      <h2 className="eyebrow">Mood over time</h2>
      {days.length > 1 && (
        <figure className="mhist">
          <svg viewBox="0 0 300 48" preserveAspectRatio="none" role="img" aria-label={`Last ${days.length} trading days: ${count("bull")} bull, ${count("neutral")} neutral, ${count("bear")} bear.`}>
            <line x1="0" x2="300" y1="24" y2="24" />
            {days.map(([day, side, , score], i) => {
              const h = side === "neutral" ? 4 : Math.max(5, (Math.abs(score) / 100) * HALF);
              return (
                <rect key={day} className={`is-${side}`} x={i * w + w * 0.12} width={w * 0.76} y={side === "neutral" ? 22 : side === "bull" ? 24 - h : 24} height={h}>
                  <title>{`${fmtDate(day)}: ${SIDE_WORD[side]}`}</title>
                </rect>
              );
            })}
          </svg>
          <figcaption className="t3">
            <span>{fmtDate(days[0]![0])}</span>
            <span>{fmtDate(days[days.length - 1]![0])}</span>
          </figcaption>
        </figure>
      )}
      {changes.length > 0 ? (
        <ul className="story__list">
          {changes.slice(0, 4).map(([now, was]) => (
            <li key={now[0]}>
              <span>
                {SIDE_WORD[was[1]]} to <b className={`mcard__side--in is-${now[1]}`}>{SIDE_WORD[now[1]]}</b>
              </span>
              <span className="t3">{fmtDate(now[0])}</span>
            </li>
          ))}
        </ul>
      ) : (
        days.length > 1 && <p className="t2">{SIDE_WORD[days[days.length - 1]![1]]} on every one of these days.</p>
      )}
      {all.length < 20 && <p className="t3 story__small">Tudumm started keeping this on {fmtDate(all[0]![0])}, so there isn't much to see yet.</p>}
    </section>
  );
}
