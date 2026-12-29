import { Link } from "react-router-dom";
import { ArrowRight, Radar } from "lucide-react";
import { useOpps } from "../api/opps";

/** One line on the Signals page: there's something to look at even when no call is open. */
export function OppsStrip() {
  const o = useOpps(300_000).data;
  if (!o?.available || !o.funnel.listed) return null;
  const fresh = o.rows.filter((r) => r.days === 1).length;
  return (
    <Link to="/app/opportunities" className="panel oppstrip">
      <Radar size={18} aria-hidden="true" />
      <span>
        <b>{o.funnel.listed} stocks passed the latest scan</b>
        <span className="t2">
          {" "}
          of {o.scanned.toLocaleString("en-IN")} NSE shares{o.access && fresh ? `, ${fresh} of them new` : ""}. Stocks to research, not calls.
        </span>
      </span>
      <ArrowRight size={16} aria-hidden="true" />
    </Link>
  );
}
