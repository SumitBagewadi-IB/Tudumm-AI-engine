import { useState } from "react";
import { Download } from "lucide-react";
import { api, errorText } from "../api/client";
import { track } from "../api/events";
import { useSession } from "../api/session";
import { openUpgrade } from "./plans";
import { toast } from "./ui";

/** Every published call as a spreadsheet, with the five layer scores behind it (Pro plan). */
export function ExportCalls() {
  const s = useSession();
  const [busy, setBusy] = useState(false);
  const run = async () => {
    if (s.me?.plan.id !== "elite") return openUpgrade({ plan: "elite", from: "export", title: "Download every consideration, with its layer scores" });
    setBusy(true);
    try {
      const text = await api<string>("/api/v1/calls/export");
      const url = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = `tudumm-considerations-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
      track("calls_export");
    } catch (e) {
      toast(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <button type="button" className="btn" disabled={busy} onClick={() => void run()}>
      <Download size={15} aria-hidden="true" /> {busy ? "Preparing…" : "Download considerations"}
    </button>
  );
}
