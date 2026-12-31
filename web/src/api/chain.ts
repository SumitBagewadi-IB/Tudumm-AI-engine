import { useEffect } from "react";
import { withoutChainPrices } from "../engine/livePush";
import { chainFlows, usePushed, watchChain } from "./live";
import { marketApi, type DerivativesRes } from "./market";
import { useAged, useApi } from "./useApi";

/** Option prices are up to 40 s old when sent and the edge keeps an answer 5 s: a minute in all. */
const CHAIN_KEEP_MS = 15_000;
/** Their options have live prices. Everyone else's come from the evening files. */
export const liveOptions = (symbol: string) => symbol === "NIFTY" || symbol === "BANKNIFTY";

/** Every strike near the price of one name, kept current by the live connection where there is one. */
export function useChain(symbol: string, wanted = true) {
  const live = wanted && liveOptions(symbol);
  const api = useApi<DerivativesRes>(wanted ? `mkt:deriv:${symbol}` : null, () => marketApi.derivatives(symbol), { refreshMs: live ? 5_000 : 60_000, staleMs: 5_000, pushed: () => chainFlows(symbol) });
  useEffect(() => (live ? watchChain(symbol) : undefined), [live, symbol]);
  const sent = usePushed().chain(symbol);
  const old = useAged(api.at, CHAIN_KEEP_MS);
  const own = old && api.data ? withoutChainPrices(api.data) : api.data;
  return { ...api, data: wanted && sent && (!own?.available || own.stale || Date.parse(sent.at) > Date.parse(own.asOf ?? "")) ? sent.view : own };
}
