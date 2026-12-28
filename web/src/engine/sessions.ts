export type SessionState = "open" | "closed" | "pre";

export interface SessionInfo {
  label: string;
  state: SessionState;
  time: string;
  /** Short human status, e.g. "Open", "Closed", "Pre-open". */
  status: string;
  hours: string;
}

export const NSE_HOURS = "Mon–Fri 09:15–15:30 IST";

/** NSE cash session, from the clock in India (exchange holidays aren't known here). */
export function nseSession(at: number = Date.now()): SessionInfo {
  const ist = new Date(at + 19_800_000); // IST is UTC+5:30 all year
  const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  const weekday = ist.getUTCDay() >= 1 && ist.getUTCDay() <= 5;
  const state: SessionState = weekday && mins >= 555 && mins < 930 ? "open" : weekday && mins >= 540 && mins < 555 ? "pre" : "closed";
  return {
    label: "NSE",
    state,
    time: ist.toISOString().slice(11, 16),
    status: state === "open" ? "Open" : state === "pre" ? "Pre-open" : "Closed",
    hours: NSE_HOURS,
  };
}
