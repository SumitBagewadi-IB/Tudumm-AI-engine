import { useMemo } from "react";
import { segmentPace } from "../engine/sessions";
import { pushOntoSegments } from "../engine/livePush";
import { segmentsFlow, usePushed } from "./live";
import { marketApi } from "./market";
import { useApi } from "./useApi";

/** Futures of every instrument, commodities and currencies, kept current by the live connection. */
export function useSegments(wanted = true) {
  const q = useApi(wanted ? "market:segments" : null, marketApi.segments, { refreshMs: 5_000, pace: segmentPace, pushed: segmentsFlow });
  const { p, s } = usePushed();
  const [c, f] = [s[0], s[1]];
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const data = useMemo(() => q.data && pushOntoSegments(q.data, p, s), [q.data, p, c, f]);
  return { ...q, data };
}
