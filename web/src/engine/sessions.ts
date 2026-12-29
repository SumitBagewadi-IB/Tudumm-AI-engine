export type SessionState = "open" | "closed" | "pre";

export interface SessionInfo {
  label: string;
  state: SessionState;
  time: string;
  /** Short human status, e.g. "Open", "Closed", "Pre-open". */
  status: string;
  hours: string;
}

/** Weekdays NSE doesn't trade (the same list as worker/src/market/instruments.ts). */
export const NSE_HOLIDAYS = new Set(["2027-01-26", "2027-03-10", "2027-03-22", "2027-03-26", "2027-04-14", "2027-04-15", "2027-04-19", "2027-05-17", "2027-06-16", "2027-10-29"]);
export const NSE_HOURS = "Mon–Fri 09:15–15:30 IST";

/** NSE cash session, from the clock in India. */
export function nseSession(at: number = Date.now()): SessionInfo {
  const ist = new Date(at + 19_800_000); // IST is UTC+5:30 all year
  const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  const holiday = NSE_HOLIDAYS.has(ist.toISOString().slice(0, 10));
  const weekday = ist.getUTCDay() >= 1 && ist.getUTCDay() <= 5 && !holiday;
  const state: SessionState = weekday && mins >= 555 && mins < 930 ? "open" : weekday && mins >= 540 && mins < 555 ? "pre" : "closed";
  return {
    label: "NSE",
    state,
    time: ist.toISOString().slice(11, 16),
    status: state === "open" ? "Open" : state === "pre" ? "Pre-open" : holiday ? "Holiday" : "Closed",
    hours: NSE_HOURS,
  };
}

/** The trading day whose close is the newest one there is: today once the market has shut, else the one before. */
export function lastCloseDay(at: number): string {
  const d = new Date(at + 19_800_000);
  const shut = () => d.getUTCDay() === 0 || d.getUTCDay() === 6 || NSE_HOLIDAYS.has(d.toISOString().slice(0, 10));
  if (shut() || d.getUTCHours() * 60 + d.getUTCMinutes() < 930) do d.setUTCDate(d.getUTCDate() - 1);
  while (shut());
  return d.toISOString().slice(0, 10);
}

const istClock = (at: number) => {
  const d = new Date(at + 19_800_000);
  const weekday = d.getUTCDay() >= 1 && d.getUTCDay() <= 5;
  return { mins: d.getUTCHours() * 60 + d.getUTCMinutes(), weekday, trading: weekday && !NSE_HOLIDAYS.has(d.toISOString().slice(0, 10)) };
};

/** How long to wait before asking for data again: `ms` while NSE trades, 20 s just before the open (and never past
 *  it) and while the closing prices settle, a minute when nothing can change faster than that. */
export function pace(ms: number, at: number = Date.now()): number {
  const { mins, trading } = istClock(at);
  if (!trading || mins < 535 || mins >= 945) return Math.max(ms, 60_000);
  if (mins >= 555 && mins <= 930) return ms;
  const opens = 555 * 60_000 - ((at + 19_800_000) % 86_400_000);
  return Math.max(ms, opens > 0 ? Math.min(20_000, opens) : 20_000);
}
/** The same for the Segments data: commodities trade until late evening, and their prices arrive every 15 s. */
export function segmentPace(ms: number, at: number = Date.now()): number {
  const { mins, weekday } = istClock(at);
  return weekday && mins >= 535 && mins < 1440 ? Math.min(pace(ms, at), Math.max(ms, 15_000)) : pace(ms, at);
}
