// Account: the evening mood note and quiet hours for phone and browser notifications.
import { useEffect, useState } from "react";
import { errorText } from "../api/client";
import { alertPrefsApi, type AlertPrefs } from "../api/endpoints";
import { useApi } from "../api/useApi";
import { Switch, toast } from "./ui";

const clock = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const minutes = (x: string) => (/^\d\d:\d\d/.test(x) ? Number(x.slice(0, 2)) * 60 + Number(x.slice(3, 5)) : null);
const NIGHT = { from: 22 * 60, to: 7 * 60 };

export function EveningAlerts({ userId }: { userId: string }) {
  const p = useApi(`alert-prefs:${userId}`, alertPrefsApi.get, { staleMs: 30_000 });
  const [busy, setBusy] = useState(false);
  const quiet = p.data?.quiet ?? null;
  const [t, setT] = useState({ from: "", to: "" });
  useEffect(() => {
    if (quiet) setT({ from: clock(quiet.from), to: clock(quiet.to) });
  }, [quiet?.from, quiet?.to]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async (change: Partial<AlertPrefs>, said: string) => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await alertPrefsApi.put(change);
      p.mutate(() => r);
      toast(said);
    } catch (e) {
      toast(errorText(e));
      if (quiet) setT({ from: clock(quiet.from), to: clock(quiet.to) });
    } finally {
      setBusy(false);
    }
  };
  // saved when leaving the box, so half-typed times aren't
  const leave = () => {
    const [from, to] = [minutes(t.from), minutes(t.to)];
    if (!quiet || from === null || to === null || (from === quiet.from && to === quiet.to)) return;
    void save({ quiet: { from, to } }, "Quiet hours saved");
  };
  if (p.error && !p.data)
    return (
      <p className="acct__hint acct__row" role="alert">
        Two of your notification settings didn't load.{" "}
        <button type="button" className="u-link" onClick={() => void p.reload()}>
          Try again
        </button>
      </p>
    );
  if (!p.data) return null;
  return (
    <>
      <div className="acct__row acct__row--switch">
        <Switch checked={p.data.mood} onChange={(v) => void save({ mood: v }, v ? "You'll hear about mood changes in the evening" : "Mood change notes turned off")}>
          A stock I watch or own changes mood
        </Switch>
        <p className="acct__hint">One note in the evening, after 8 pm, and only when something changed. Free on every plan.</p>
      </div>
      <div className="acct__row acct__row--switch">
        <Switch checked={quiet !== null} onChange={(v) => void save({ quiet: v ? NIGHT : null }, v ? "Quiet hours are on, 10 pm to 7 am" : "Quiet hours turned off")}>
          Quiet hours
        </Switch>
        {quiet && (
          <div className="quiet">
            <label className="field">
              <span>From</span>
              <input className="input mono" type="time" value={t.from} onChange={(e) => setT({ ...t, from: e.target.value })} onBlur={leave} />
            </label>
            <label className="field">
              <span>To</span>
              <input className="input mono" type="time" value={t.to} onChange={(e) => setT({ ...t, to: e.target.value })} onBlur={leave} />
            </label>
          </div>
        )}
        <p className="acct__hint">No notifications on your phone or browser during these hours, India time. They still appear in the bell, and emails still arrive.</p>
      </div>
    </>
  );
}
