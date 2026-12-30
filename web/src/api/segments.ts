import { useMemo } from "react";
import { segmentPace } from "../engine/sessions";
import { ageSegments, pushOntoSegments } from "../engine/livePush";
import { segmentsFlow, usePushed } from "./live";
import { marketApi } from "./market";
import { useAged, useApi } from "./useApi";

/** NSE futures are up to 40 s old when sent, commodities and currencies 30 s (worker/src/market), and the edge keeps an
 *  answer 4 s: a minute in all. */
const FNO_KEEP_MS = 16_000;
const REST_KEEP_MS = 26_000;
const always = () => true; // `live` only counts while the server says that market is open

/** Futures of every instrument, commodities and currencies, kept current by the live connection. */
export function useSegments(wanted = true) {
  const q = useApi(wanted ? "market:segments" : null, marketApi.segments, { refreshMs: 5_000, pace: segmentPace, pushed: segmentsFlow });
  const { p, s } = usePushed();
  const [c, f] = [s[0], s[1]];
  const fnoOld = useAged(q.at, FNO_KEEP_MS);
  const restOld = useAged(q.at, REST_KEEP_MS, always);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const data = useMemo(() => q.data && pushOntoSegments(ageSegments(q.data, fnoOld, restOld), p, s), [q.data, p, c, f, fnoOld, restOld]);
  return { ...q, data };
}
