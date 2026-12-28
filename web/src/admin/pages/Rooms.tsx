import { useState } from "react";
import { api } from "../api";
import { ago, dateTime } from "../format";
import { useApi, useMutation, useNow } from "../hooks";
import { Async, ConfirmDialog, Empty, PageHead, Pill, Refreshed, Section } from "../ui";

interface Post {
  kind: "idea" | "idea_update" | "call_update";
  id: string;
  symbol: string;
  analyst: string;
  title: string | null;
  body: string;
  at: string;
  hidden: boolean;
}
const KIND: Record<Post["kind"], string> = { idea: "Idea", idea_update: "Idea update", call_update: "Call note" };

export default function Rooms() {
  const q = useApi<{ items: Post[] }>("/api/admin/rooms");
  const now = useNow(60_000);
  const [target, setTarget] = useState<Post | null>(null);
  const act = useMutation(async (p: Post, reason: string) => api("/api/admin/rooms/visibility", { method: "POST", body: { kind: p.kind, id: p.id, hidden: !p.hidden, reason } }));
  return (
    <>
      <PageHead eyebrow="Research" title="Room posts" actions={<Refreshed fetchedAt={q.fetchedAt} refreshing={q.refreshing} onRefresh={q.reload} />}>
        <p className="t2">What analysts posted in the trade room and invest room. Hiding a post removes it for users; it's never deleted, and you can show it again.</p>
      </PageHead>
      <Section title="Latest posts" meta="up to 100 of each kind" flush>
        <Async q={q} label="Loading posts">
          {(d) =>
            d.items.length === 0 ? (
              <Empty title="Nothing has been posted yet." />
            ) : (
              <div className="scroll-x">
                <table className="dtable adm-table">
                  <thead>
                    <tr>
                      <th>Post</th>
                      <th>Text</th>
                      <th>Analyst</th>
                      <th>Posted</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {d.items.map((p) => (
                      <tr key={p.id}>
                        <td>
                          <b className="mono">{p.symbol}</b> {KIND[p.kind]} {p.hidden && <Pill tone="warn">hidden</Pill>}
                        </td>
                        <td style={{ whiteSpace: "normal", minWidth: 280, overflowWrap: "anywhere" }}>
                          {p.kind !== "call_update" && p.title && <b>{p.title}. </b>}
                          {p.body.length > 260 ? `${p.body.slice(0, 260)}…` : p.body}
                        </td>
                        <td>{p.analyst}</td>
                        <td className="t2" title={dateTime(p.at)}>
                          {ago(p.at, now)}
                        </td>
                        <td className="r">
                          <button type="button" className={`btn btn--sm ${p.hidden ? "" : "adm-btn-danger"}`} onClick={() => (act.reset(), setTarget(p))}>
                            {p.hidden ? "Show" : "Hide"}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          }
        </Async>
      </Section>
      <ConfirmDialog
        open={target !== null}
        title={target ? `${target.hidden ? "Show" : "Hide"} this ${target.symbol} post?` : ""}
        tone={target?.hidden ? "primary" : "danger"}
        confirmLabel={target?.hidden ? "Show to users" : "Hide from users"}
        reason={{ required: true, label: "Reason, kept in the audit log" }}
        onConfirm={async (reason) => {
          if (target && (await act.run(target, reason))) {
            setTarget(null);
            q.reload();
          }
        }}
        onClose={() => setTarget(null)}
        pending={act.pending}
        error={act.error}
      >
        <p>{target?.hidden ? "Users with the right plan can read it again." : "Notifications already sent can't be recalled."}</p>
      </ConfirmDialog>
    </>
  );
}
