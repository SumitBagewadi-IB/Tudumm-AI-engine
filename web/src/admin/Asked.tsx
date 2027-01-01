// What people thought of Tudumm's answers: this is how the owner learns what to teach it next.
import { int } from "./format";
import { useApi } from "./hooks";
import { Async, Section } from "./ui";

interface AskedData { ai: boolean; usedToday: number; perDay: number; items: { id: number; at: string; good: boolean; question: string; answer: string; topics: string }[] }
export function Asked() {
  const q = useApi<AskedData>("/api/admin/ask");
  return (
    <Section title="Tudumm, the guide">
      <Async q={q} label="Reading feedback">
        {(d) => (
          <>
            <p className="t2">
              {d.ai ? `AI answers today: ${int(d.usedToday)} of ${int(d.perDay)}. After that, people get the plain facts until 5:30 am.` : "AI is off, so people get the plain facts."} {int(d.items.filter((i) => i.good).length)} of the last {int(d.items.length)} ratings were good.
            </p>
            {d.items.length > 0 && (
              <div className="scroll-x">
                <table className="dtable adm-table">
                  <thead>
                    <tr>
                      <th>Rating</th>
                      <th>Question</th>
                      <th>Answer</th>
                      <th>Day</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...d.items].sort((a, b) => Number(a.good) - Number(b.good) || b.id - a.id).slice(0, 50).map((i) => (
                      <tr key={i.id}>
                        <td>{i.good ? "Good" : "Bad"}</td>
                        <td>{i.question}</td>
                        <td>{i.answer}</td>
                        <td className="mono">{i.at.slice(0, 10)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </Async>
    </Section>
  );
}
