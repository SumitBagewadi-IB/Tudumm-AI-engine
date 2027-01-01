// What Tudumm knows about the words of the market and about Tudumm itself. Add an entry to teach it something new.
import { PLANS } from "../lib/plans";

export interface Note {
  id: string;
  /** Matched against the question in lower case. */
  re: RegExp;
  text: string;
  link?: [label: string, to: string];
}
const price = (i: number) => `₹${(PLANS[i]!.priceInrPaise / 100).toLocaleString("en-IN")}`;

export const NOTES: Note[] = [
  // Tudumm
  { id: "hello", re: /^\W*(hi+|hello|hey+|namaste|namaskar|hola|good (morning|evening|afternoon)|नमस्ते|नमस्कार|हाय)\b.{0,20}$/u, text: "Hi, I'm Tudumm. Ask me how the market is, how a stock is doing, or what a market word means." },
  { id: "thanks", re: /^\W*(thanks?|thank you|dhanyavaad|shukriya|great|cool|ok(ay)?|धन्यवाद|शुक्रिया)\b.{0,20}$/u, text: "Happy to help. Ask me anything else about the market." },
  { id: "who", re: /who are you|your name|what can you do|what do you do|(tum|aap) kaun|kaun ho|तुम कौन|आप कौन/, text: "I'm Tudumm, the guide on Tudumm. I can read you live prices, moods, volume, volatility, futures and options and the nightly scan, explain market words, and show you around the site. I'm a computer program, not an adviser." },
  { id: "tudumm", re: /what is tudumm|about tudumm|tudumm kya/, text: "Tudumm checks NSE stocks and indices in five ways: trend, volume, futures and options, value and the wider market. It turns them into one reading: bull, neutral or bear." },
  { id: "reading", re: /\bmood|reading|what is (a )?(bull|bear|neutral)|bullish mean|bearish mean|five checks|how (do|does) (you|tudumm|it) (decide|work|judge)/, text: "A reading puts five checks together: trend, volume, futures and options, value and the wider market. Trend counts the most. Bull means they lean up, bear means they lean down, neutral means they're mixed. It describes today's data and isn't a forecast.", link: ["See every mood", "/app"] },
  { id: "consideration", re: /consideration|what is (a )?(pick|drop)\b/, text: "A consideration is a setup that a research analyst has reviewed and published, with an entry, a Safe price and two targets. Pick is for a rising price and Drop is for a falling one. It can lose money." },
  { id: "safe", re: /stop.?loss|safe price|what is safe\b|\bsl\b/, text: "The Safe price (stop-loss) is where you get out if a trade goes wrong, so one mistake stays small. A fast market can still close a trade at a worse price than planned.", link: ["Work out your size", "/app/size"] },
  { id: "confidence", re: /confidence|score mean|57%|percent.*chance/, text: "Confidence ranks considerations against each other. It isn't the chance of making a profit." },
  { id: "change", re: /what would change|flip/, text: "Each stock page shows which single check would be enough to change its reading, and how the mood has moved over time." },
  { id: "size", re: /how (much|many).*(buy|shares|quantity|lots?)|position siz|kitna (kharid|lena)|risk per trade/, text: "Start from what you can afford to lose, not from what you hope to make. Divide that by the gap between your price and your Safe price, and you get the number of shares. The position size page does it for you.", link: ["Open position size", "/app/size"] },
  { id: "wake", re: /hey tudumm?|wake (you|word)|call you by name/i, text: "People can turn on “Hey Tudumm” with the ear button at the top of this window. Then saying “Hey Tudumm” while the site is open on their screen starts a conversation. Their own device listens for the name; nothing is recorded or sent." },
  { id: "journal", re: /journal|write down|track my trades?/, text: "The journal keeps each trade with your reason, and shows your results after charges.", link: ["Open my journal", "/app/journal"] },
  { id: "practice", re: /practi[cs]e|pretend money|paper trad|virtual (money|trad)|without (real )?(money|risk)/, text: "You can buy and sell real shares with pretend money, at real prices and with real charges. Pick an amount, place an order, and see how you do next to NIFTY 50. Nothing is really bought.", link: ["Start practising", "/app/practice"] },
  { id: "portfolio", re: /portfolio|my holdings|my stocks|mere (stocks?|shares?)/, text: "Add the shares you own and Portfolio shows how much of your money reads bull, neutral or bear. I can't see your holdings from here.", link: ["Open Portfolio", "/app/portfolio"] },
  { id: "tax", re: /\btax\b|stcg|ltcg|capital gain/, text: "Shares sold within 12 months are taxed at 20% on the gain. Held longer, it's 12.5% on gains above ₹1.25 lakh a year. Same-day trades and futures and options are added to your income. Check with an accountant.", link: ["Open Tax", "/app/tax"] },
  { id: "charges", re: /brokerage|\bstt\b|stamp duty|charges|break.?even/, text: "Every trade pays brokerage, STT, exchange charges, GST and stamp duty, even a losing one. The Charges page adds them up and shows the price where you break even.", link: ["Open Charges", "/app/charges"] },
  { id: "alerts", re: /\balerts?\b|notif|tell me when|quiet hours/, text: "You can set a price alert on any stock page. In Account you can also turn on an evening note for mood changes, and set quiet hours for your phone.", link: ["Open Account", "/app/account"] },
  { id: "plans", re: /\bplans?\b|subscription|pricing|how much.*(cost|pay|tudumm)|free or paid|upgrade|trial/, text: `Basic is free. Intermediate is ${price(1)} and Pro is ${price(2)}, each for 30 days with one payment. It never renews by itself.`, link: ["Compare plans", "/app/plans"] },
  { id: "support", re: /refund|complain|contact|support|talk to (a )?(human|person)|problem with/, text: "For payments, account problems or anything I can't solve, write to the support team and a person will reply.", link: ["Open Support", "/app/support"] },
  { id: "install", re: /\binstall|home ?screen|android|iphone|\bios\b|download.*app|mobile app/, text: "Tudumm works as an app: open your browser's menu and choose Install or Add to Home Screen. Account has the steps for your phone.", link: ["Open Account", "/app/account"] },
  { id: "chart", re: /\bcharts?\b|candle|trend ?line|supertrend|bollinger|ichimoku/, text: "Every stock page has a live chart from 15 minutes to weekly, with drawing tools, averages, key levels and a rewind button. On a stock with a consideration, its prices are drawn on the chart." },
  { id: "compare", re: /\bcompare\b|\bversus\b|\bvs\b/, text: "Compare puts up to four stocks next to each other.", link: ["Open Compare", "/app/compare"] },
  { id: "scan", re: /how.*(scan|opportunit)|what is.*(scan|opportunit)/, text: "Each evening every NSE share is tested: enough trading, rising, stronger than most, and close to its yearly high. What passes is a list to research, not advice to buy.", link: ["Open Opportunities", "/app/opportunities"] },
  { id: "source", re: /where.*(data|price).*from|real.?time|is (this|it) live|delayed/, text: "Prices are live during market hours, and every price shows its time. If a live price is more than a minute old, Tudumm stops showing it as live." },
  // market words
  { id: "pcr", re: /\bpcr\b|put.?call ratio/, text: "The put-call ratio compares open put options with open call options. Above 1 means more puts are open, below 1 means more calls. Traders read it in different ways, so it's a clue and not an answer.", link: ["See it for every stock", "/app/segments?segment=fno"] },
  { id: "maxpain", re: /max.?pain/, text: "Max pain is the price at which option buyers as a group would lose the most on expiry day. Prices sometimes drift towards it near expiry, but often don't.", link: ["See futures and options", "/app/segments?segment=fno"] },
  { id: "oi", re: /open interest|\boi\b|build.?up|short covering|unwinding/, text: "Open positions count the futures and options contracts still running. Price up with positions up means buyers are adding. Price down with positions up means sellers are adding. Positions falling means people are leaving.", link: ["See futures and options", "/app/segments?segment=fno"] },
  { id: "iv", re: /implied vol|\biv\b/, text: "Implied volatility is how big a move option prices are expecting, in either direction. When it's high, options cost more." },
  { id: "vix", re: /what.*\bvix\b|vix (kya|mean)|volatility (mean|kya)|what.*volatility/, text: "India VIX shows how big a move NIFTY options are expecting over the next 30 days. Higher means a more nervous market. It says nothing about direction." },
  { id: "rsi", re: /\brsi\b/, text: "RSI goes from 0 to 100 and shows how one-sided recent moves were. Many traders read above 70 as stretched up and below 30 as stretched down, but a strong trend can stay there for weeks." },
  { id: "ema", re: /\bema\b|moving average|\bsma\b|20.?day average|50.?day average|200.?day average/, text: "A moving average is the average closing price over recent days. Price above a rising average points to an up trend, and below a falling one to a down trend." },
  { id: "macd", re: /\bmacd\b/, text: "MACD compares a faster and a slower average of the price. When the gap between them grows, the move is gaining speed." },
  { id: "support", re: /support (and|or|level)|resistance/, text: "Support is a price where buyers have stepped in before. Resistance is where sellers have. Both can break.", link: undefined },
  { id: "volume", re: /what.*\bvolume (mean|is)|what is volume|volume kya/, text: "Volume is how many shares changed hands. A price move with heavy volume has more people behind it than a quiet one." },
  { id: "futures", re: /what.*\bfutures?\b (mean|is)|what (is|are) (a )?futures?|futures? kya/, text: "A futures contract is a deal to buy or sell later at a price fixed today, in fixed lots. You put down only part of the value, so gains and losses are both magnified." },
  { id: "options", re: /what (is|are) (an? )?(option|call|put)|options? kya|(ce|pe) (mean|kya)/, text: "An option gives the right, not the duty, to buy (a call option, CE) or sell (a put option, PE) at a fixed price until expiry. A buyer can lose all they paid. A seller can lose far more." },
  { id: "lot", re: /lot size|what is a lot/, text: "Futures and options trade in fixed bundles called lots. The size differs for each stock or index and is shown in Futures & Options.", link: ["See lot sizes", "/app/segments?segment=fno"] },
  { id: "hours", re: /market (open|close|timing|hours)|when.*(open|close)|holiday|kab (khul|band)/, text: "NSE trades from 9:15 am to 3:30 pm India time, Monday to Friday, except holidays." },
  { id: "begin", re: /beginner|how (do i|to) (start|begin|invest)|new to|naya|shuru/, text: "Learn first, then start small. Use only money you won't need soon, decide where you'd get out before you get in, and write down why you took each trade. Most people who trade futures and options every day lose money.", link: ["Try the position size page", "/app/size"] },
];

export const notesFor = (q: string): Note[] => NOTES.filter((n) => n.re.test(q)).slice(0, 2);

/** A few names as people write them, beyond the official ones. */
export const NICKNAMES: Record<string, string> = {
  nifty50: "NIFTY", "nifty 50": "NIFTY", "निफ्टी": "NIFTY", "निफ़्टी": "NIFTY", "bank nifty": "BANKNIFTY", "बैंक निफ्टी": "BANKNIFTY", ril: "RELIANCE", "रिलायंस": "RELIANCE", "टीसीएस": "TCS", "इंफोसिस": "INFY", "इन्फोसिस": "INFY", infosys: "INFY",
  sbi: "SBIN", "state bank": "SBIN", "एसबीआई": "SBIN", "hdfc": "HDFCBANK", "एचडीएफसी": "HDFCBANK", icici: "ICICIBANK", "आईसीआईसीआई": "ICICIBANK", airtel: "BHARTIARTL", "एयरटेल": "BHARTIARTL", zomato: "ETERNAL", "आईटीसी": "ITC", kotak: "KOTAKBANK", "टाटा स्टील": "TATASTEEL",
};
