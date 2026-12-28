// Pieces shared by the trade room and the invest room.
import { STANCE_LABEL, type RoomUpdate, type Stance } from "../api/rooms";
import { errorText } from "../api/client";
import type { Instrument } from "../engine/types";
import { fmtAgo, fmtDate } from "../engine/format";
import { useNow } from "../engine/live";

export function StancePill({ stance }: { stance: Stance }) {
  return <span className={`stance stance--${stance}`}>{STANCE_LABEL[stance]}</span>;
}

/** Set when the last price is too old to act on: a stopped feed, not a weekend. */
export function oldPrice(inst: Instrument | undefined, now: number): string | null {
  if (!inst?.asOf) return null;
  const age = now - Date.parse(inst.asOf);
  return age > 4.5 * 86_400_000 ? fmtDate(inst.asOf) : null;
}

export function Tabs<K extends string>({ value, onChange, tabs, label }: { value: K; onChange: (k: K) => void; tabs: { key: K; label: string; count?: number }[]; label: string }) {
  return (
    <div className="room__tabs" role="group" aria-label={label}>
      {tabs.map((t) => (
        <button key={t.key} type="button" className="fchip" aria-pressed={value === t.key} onClick={() => onChange(t.key)}>
          {t.label} {t.count !== undefined && <span className="count">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function Updates({ items, title }: { items: RoomUpdate[]; title: string }) {
  const now = useNow(60_000);
  if (!items.length) return null;
  return (
    <section className="room__ups">
      <h3 className="eyebrow">{title}</h3>
      <ol>
        {[...items].reverse().map((u) => (
          <li key={u.id}>
            <p className="room__upm">
              <b>{u.by}</b> {u.stance && <StancePill stance={u.stance} />}
              <time className="t3" dateTime={u.at} title={new Date(u.at).toLocaleString()}>
                {fmtAgo((now - Date.parse(u.at)) / 60_000)}
              </time>
            </p>
            <p className="room__text">{u.body}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

export function RoomError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  return (
    <div className="panel room__gate" role="alert">
      <div>
        <b>The room couldn't load.</b>
        <p className="t2">{errorText(error)}</p>
      </div>
      <button type="button" className="btn btn--sm" onClick={onRetry}>
        Try again
      </button>
    </div>
  );
}
