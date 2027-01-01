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
  "/": { title: "Tudumm: bull or bear? See what the market data says", description: `One clear reading for NSE stocks and indices from trend, volume, futures and options, value and the wider market, with the reasons. ${NOTE}`, image: "home" },
  "/app": { title: "Momentum: which NSE stocks read bull or bear today · Tudumm", description: `Bull, neutral or bear for NSE stocks and indices, from five checks on live and end-of-day data, plus considerations from named analysts. ${NOTE}`, image: "momentum" },
  "/app/portfolio": { title: "Your portfolio, read: bull, neutral or bear · Tudumm", description: `Add the shares you own from any broker and see how much of your money reads bull, neutral or bear today. ${NOTE}`, image: "portfolio" },
  "/app/size": { title: "Position size calculator: how many shares or lots · Tudumm", description: `Enter your price, your Safe price and what you can afford to lose. See how many NSE shares, futures or option lots fit. ${NOTE}`, image: "home" },
  "/app/journal": { title: "Trade journal: what you made, lost and learned · Tudumm", description: `Write down each trade and why you took it. See your results after charges. ${NOTE}`, image: "home" },
  "/app/practice": { title: "Practice trading with pretend money, free · Tudumm", description: `Buy and sell real NSE shares with pretend money at real prices, with real charges. Learn before you risk your own. ${NOTE}`, image: "portfolio" },
  "/app/charges": { title: "Brokerage and tax calculator for NSE trades · Tudumm", description: `STT, exchange charges, GST and stamp duty on shares, futures and options, and the price where you break even. ${NOTE}`, image: "home" },
  "/app/tax": { title: "Tax summary for your NSE trades, by year · Tudumm", description: `Your closed trades for an Indian financial year, sorted for tax: same-day shares, shares you kept, and futures and options. An estimate, not a tax return.`, image: "home" },
  "/app/compare": { title: "Compare NSE stocks side by side · Tudumm", description: `Put up to four stocks next to each other: price, reading and what each check shows. ${NOTE}`, image: "momentum" },
  "/app/opportunities": { title: "Stocks from the nightly NSE scan · Tudumm", description: `Every NSE share, tested after each close. A list to research, not advice to buy. ${NOTE}`, image: "opportunities" },
  "/app/analysts": { title: "AI Analysts and research analysts · Tudumm", description: `Three AI Analysts list the NSE shares that pass their tests each evening. People publish the considerations. ${NOTE}`, image: "analysts" },
  "/app/segments": { title: "NSE stocks: live prices and trends · Tudumm", description: `Latest prices and trends on one page. ${NOTE}`, image: "segments" },
  "/app/segments?segment=fno": { title: "Futures and options: positions, PCR and max pain · Tudumm", description: `Futures price, buyers or sellers adding, put-call ratio and max pain for 53 NSE instruments. ${NOTE}`, image: "segments" },
  "/app/segments?segment=commodity": { title: "MCX commodity prices: gold, silver, crude oil · Tudumm", description: `Live MCX futures prices with the 20-day trend. ${NOTE}`, image: "segments" },
  "/app/segments?segment=currency": { title: "NSE currency futures: USDINR, EURINR and more · Tudumm", description: `Live currency futures prices with the 20-day trend. ${NOTE}`, image: "segments" },
  "/app/plans": { title: "Plans: Basic free, Intermediate ₹199, Pro ₹1,999 · Tudumm", description: "One payment for 30 days. It never renews by itself, so there's nothing to cancel.", image: "plans" },
  "/app/support": { title: "Support · Tudumm", description: "Ask a question or report a problem.", image: "home" },
  "/nightly": { title: "Tonight's NSE scan in your inbox, free · Tudumm", description: `Every NSE share is tested after the close. Get five that passed every test, each trading evening. Stocks to research, not advice to buy. ${NOTE}`, image: "nightly" },
  "/terms": { title: "Terms of use · Tudumm", description: "The terms for using Tudumm.", image: "home" },
  "/privacy": { title: "Privacy notice · Tudumm", description: "What Tudumm stores about you, why, for how long, and how to export or delete it.", image: "home" },
  "/risk": { title: "Risk disclosure · Tudumm", description: "What can go wrong when you act on a market consideration.", image: "home" },
};
export const instrumentTitle = (symbol: string, name: string) => `${symbol} (${name}): price, trend and checks · Tudumm`;

/** The page's words, or null when there is no such public page. */
export function pageText(path: string, segment?: string | null): PageText | null {
  const p = path.length > 1 ? path.replace(/\/+$/, "") : path;
  return (p === "/app/segments" && segment && PAGES[`${p}?segment=${segment}`]) || PAGES[p] || null;
}
