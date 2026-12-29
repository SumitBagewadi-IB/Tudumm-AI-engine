// The title and line WhatsApp and other apps show under a shared link. Only their link-preview bots get
// this; people get the ordinary page.
import { BY_SYMBOL } from "../market/instruments";
import { stmt, type MarketDb } from "../market/store";

const BOTS = /whatsapp|facebookexternalhit|twitterbot|telegrambot|linkedinbot|slackbot|discordbot|skypeuripreview|googlebot|bingbot/i;
export const isPreviewBot = (ua: string | null): boolean => !!ua && BOTS.test(ua);

export interface Preview {
  title: string;
  description: string;
}
const num = (n: number) => n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const NOTE = "Not investment advice.";
const SEGMENT: Record<string, string> = { fno: "Futures and options", commodity: "MCX commodities", currency: "NSE currency futures" };

export async function previewFor(db: MarketDb, url: URL): Promise<Preview | null> {
  const p = url.pathname;
  // never names the stock from the link: anyone could put any name there
  if (p === "/app/opportunities") return { title: "Stocks from the nightly NSE scan · Tudumm", description: `Every NSE share, tested after each close. A list to research, not calls to buy. ${NOTE}` };
  if (p === "/app/segments") return { title: `${SEGMENT[url.searchParams.get("segment") ?? ""] ?? "NSE stocks"} · Tudumm`, description: `Latest prices and trends on one page. ${NOTE}` };
  if (p === "/app/invest") return { title: "Long-term ideas from named analysts · Tudumm", description: `Each idea stays on the page with its result, good or bad. ${NOTE}` };
  const sym = /^\/app\/i\/([A-Za-z0-9&%-]{1,30})$/.exec(p)?.[1];
  if (!sym) return null;
  let key: string;
  try {
    key = decodeURIComponent(sym).toUpperCase();
  } catch {
    return null;
  }
  const inst = BY_SYMBOL.get(key);
  if (!inst) return null;
  const [q, s] = await db.read([
    stmt("SELECT price, as_of FROM quotes_now WHERE symbol = ?", inst.symbol),
    stmt("SELECT direction, entry_low, entry_high, stop FROM live_signals WHERE symbol = ? AND status IN ('pending', 'active', 't1_hit') AND held = 0 AND published = 1 LIMIT 1", inst.symbol),
  ]);
  const quote = q?.[0];
  const call = s?.[0];
  const price = quote ? `${inst.assetClass === "index" ? "" : "₹"}${num(Number(quote.price))} on ${new Date(String(quote.as_of)).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" })}. ` : "";
  return {
    title: `${inst.symbol}: ${call ? `${call.direction === "LONG" ? "long" : "short"} call open` : "what the checks say"} · Tudumm`,
    description: `${inst.name}. ${price}${call ? `Entry ${num(Number(call.entry_low))} to ${num(Number(call.entry_high))}, stop ${num(Number(call.stop))}. ` : ""}${NOTE}`,
  };
}

export function withPreview(res: Response, v: Preview, url: string): Response {
  const set = (value: string) => ({ element: (e: Element) => void e.setAttribute("content", value) });
  return new HTMLRewriter()
    .on("title", { element: (e) => void e.setInnerContent(v.title) })
    .on('meta[property="og:title"]', set(v.title))
    .on('meta[property="og:description"]', set(v.description))
    .on('meta[name="description"]', set(v.description))
    .on("head", { element: (e) => void e.append(`<meta property="og:url" content="${encodeURI(url).replace(/"/g, "%22")}" />`, { html: true }) })
    .transform(res);
}
