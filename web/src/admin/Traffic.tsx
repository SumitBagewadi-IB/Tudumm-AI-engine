// Where visitors come from, and what became of them.
import { qs } from "./api";
import { int } from "./format";
import { useApi } from "./hooks";
import { Async, Section } from "./ui";

interface Row { source: string; campaign: string | null; visitors: number; started: number; nightly: number; accounts: number; trials: number; payers: number; paise: number }
interface TrafficData { days: number; sources: Row[]; brokers: { broker: string; wishes: number; links: number }[]; nightly: { open: boolean; confirmed: number; unconfirmed: number; seats: number; lastSent: string | null } }
const NAMES: Record<string, string> = { direct: "Typed or unknown", "shared-link": "Shared Tudumm link", google: "Google", whatsapp: "WhatsApp", "ai-assistant": "AI assistants", unknown: "Before tracking began", "nightly-email": "Nightly email", x: "X" };

export function Traffic({ days }: { days: number }) {
  const q = useApi<TrafficData>(`/api/admin/traffic${qs({ days })}`);
  return (
    <Section title="Where people come from">
      <Async q={q} label="Counting visits">
        {(d) => (
          <>
            {d.sources.length === 0 ? (
              <p className="t2">No visits counted yet.</p>
            ) : (
              <div className="scroll-x">
                <table className="dtable adm-table">
                  <thead>
                    <tr>
                      <th>Source</th>
                      <th className="r">Visitors</th>
                      <th className="r">Started sign-up</th>
                      <th className="r">Accounts</th>
                      <th className="r">Trials</th>
                      <th className="r">Paid</th>
                      <th className="r">Money</th>
                      <th className="r">Nightly list</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.sources.map((s) => (
                      <tr key={`${s.source}|${s.campaign}`}>
                        <td>
                          {NAMES[s.source] ?? s.source}
                          {s.campaign && <span className="t3"> · {s.campaign}</span>}
                        </td>
                        {[s.visitors, s.started, s.accounts, s.trials, s.payers].map((n, i) => (
                          <td key={i} className="r mono">{int(n)}</td>
                        ))}
                        <td className="r mono">₹{int(Math.round(s.paise / 100))}</td>
                        <td className="r mono">{int(s.nightly)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {d.brokers.length > 0 && <p className="t2">Brokers people want: {d.brokers.map((b) => `${b.broker} ${int(b.wishes)} waiting, ${int(b.links)} connected`).join("; ")}.</p>}
            <p className="t3">
              Nightly email is {d.nightly.open ? "on" : "off"}: {int(d.nightly.confirmed)} confirmed, {int(d.nightly.unconfirmed)} not confirmed, {d.nightly.seats} places a day.{d.nightly.lastSent ? ` Last sent ${d.nightly.lastSent}.` : ""} To track a link, add ?utm_source=name&utm_campaign=name to it.
            </p>
          </>
        )}
      </Async>
    </Section>
  );
}
