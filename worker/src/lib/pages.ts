// Title and description of every public page, for search engines, shared links and the browser tab. The website
// imports this file too (web/src/components/hooks.ts), so a page has one title everywhere. Data only.
export interface PageText {
  title: string;
  description: string;
  /** Picture for shared links: web/public/og/<image>.png */
  image: string;
}
const NOTE = "Not investment advice.";
export const PAGES: Record<string, PageText> = {
  "/": { title: "Tudumm: Indian stock market calls with a public record", description: `NSE stocks, indices, futures and options, commodities and currency on one screen. Every call has an entry, a stop and targets, and its result stays public. ${NOTE}`, image: "home" },
  "/app": { title: "Open calls on NSE stocks and indices · Tudumm", description: `Calls from named analysts, each with an entry, a stop, two targets and the reasons behind it. See which are open now. ${NOTE}`, image: "signals" },
  "/app/opportunities": { title: "Stocks from the nightly NSE scan · Tudumm", description: `Every NSE share, tested after each close. A list to research, not calls to buy. ${NOTE}`, image: "opportunities" },
  "/app/analysts": { title: "AI Analysts and research analysts · Tudumm", description: `Three AI Analysts list the NSE shares that pass their tests each evening. People publish the calls. Every record is public. ${NOTE}`, image: "analysts" },
  "/app/segments": { title: "NSE stocks: live prices and trends · Tudumm", description: `Latest prices and trends on one page. ${NOTE}`, image: "segments" },
  "/app/segments?segment=fno": { title: "Futures and options: positions, PCR and max pain · Tudumm", description: `Futures price, buyers or sellers adding, put-call ratio and max pain for 53 NSE instruments. ${NOTE}`, image: "segments" },
  "/app/segments?segment=commodity": { title: "MCX commodity prices: gold, silver, crude oil · Tudumm", description: `Live MCX futures prices with the 20-day trend. ${NOTE}`, image: "segments" },
  "/app/segments?segment=currency": { title: "NSE currency futures: USDINR, EURINR and more · Tudumm", description: `Live currency futures prices with the 20-day trend. ${NOTE}`, image: "segments" },
  "/app/trade": { title: "Trade room: follow open calls to the end · Tudumm", description: `Follow a call and see its stop, targets and result as the price moves. ${NOTE}`, image: "trade" },
  "/app/invest": { title: "Long-term ideas from named analysts · Tudumm", description: `Each idea stays on the page with its result, good or bad. ${NOTE}`, image: "invest" },
  "/app/proof": { title: "Every call and its result, wins and losses · Tudumm", description: "The full record of closed calls. Nothing can be edited or removed without it showing, and you can check that yourself.", image: "proof" },
  "/app/plans": { title: "Plans: Basic free, Intermediate ₹199, Pro ₹1,999 · Tudumm", description: "One payment for 30 days. It never renews by itself, so there's nothing to cancel.", image: "plans" },
  "/app/support": { title: "Support · Tudumm", description: "Ask a question or report a problem.", image: "home" },
  "/nightly": { title: "Tonight's NSE scan in your inbox, free · Tudumm", description: `Every NSE share is tested after the close. Get five that passed every test, each trading evening. Stocks to research, not calls. ${NOTE}`, image: "nightly" },
  "/terms": { title: "Terms of use · Tudumm", description: "The terms for using Tudumm.", image: "home" },
  "/privacy": { title: "Privacy notice · Tudumm", description: "What Tudumm stores about you, why, for how long, and how to export or delete it.", image: "home" },
  "/risk": { title: "Risk disclosure · Tudumm", description: "What can go wrong when you act on a market call.", image: "home" },
};
export const instrumentTitle = (symbol: string, name: string) => `${symbol} (${name}): price, trend and checks · Tudumm`;

/** The page's words, or null when there is no such public page. */
export function pageText(path: string, segment?: string | null): PageText | null {
  const p = path.length > 1 ? path.replace(/\/+$/, "") : path;
  return (p === "/app/segments" && segment && PAGES[`${p}?segment=${segment}`]) || PAGES[p] || null;
}
