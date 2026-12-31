// What search engines, WhatsApp and other apps read about a page: its title, description, picture and address.
// Everyone gets the page's own words. Only their bots also get an instrument's latest price, which costs a read.
import { SAFE, sideFull } from "./words";
import { BY_SYMBOL, INSTRUMENTS } from "../market/instruments";
import type { InstrumentDef } from "../market/types";
import { stmt, type MarketDb } from "../market/store";
import { instrumentTitle, pageText, PAGES } from "./pages";

const BOTS = /whatsapp|facebookexternalhit|twitterbot|telegrambot|linkedinbot|slackbot|discordbot|skypeuripreview|googlebot|bingbot/i;
export const isPreviewBot = (ua: string | null): boolean => !!ua && BOTS.test(ua);

export interface Preview {
  title: string;
  description: string;
  image: string;
  /** Path of the page itself, without anything a shared link adds. */
  canonical: string;
}
const num = (n: number) => n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const NOTE = "Not investment advice.";

function instrumentOf(path: string): InstrumentDef | null {
  const sym = /^\/app\/i\/([A-Za-z0-9&%-]{1,30})\/?$/.exec(path)?.[1];
  if (!sym) return null;
  try {
    return BY_SYMBOL.get(decodeURIComponent(sym).toUpperCase()) ?? null;
  } catch {
    return null;
  }
}

/** Null for pages that aren't public (an account, the admin portal) or don't exist: those are kept out of search. */
export function pageOf(url: URL): Preview | null {
  const i = instrumentOf(url.pathname);
  if (i) return { title: instrumentTitle(i.symbol, i.name), description: `${i.name} on one page: price, chart, trend, futures and options, and the reasons for or against a consideration. ${NOTE}`, image: `i/${i.symbol}`, canonical: `/app/i/${encodeURIComponent(i.symbol)}` };
  const seg = url.searchParams.get("segment");
  const p = pageText(url.pathname, seg);
  // never names a stock from the link: anyone could put any name there
  return p && { ...p, canonical: `${url.pathname.replace(/(.)\/+$/, "$1")}${p !== pageText(url.pathname) ? `?segment=${seg}` : ""}` };
}

export async function previewFor(db: MarketDb, url: URL): Promise<Preview | null> {
  const page = pageOf(url);
  const inst = page && instrumentOf(url.pathname);
  if (!page || !inst) return page;
  const [q, s] = await db.read([
    stmt("SELECT price, as_of FROM quotes_now WHERE symbol = ?", inst.symbol),
    stmt("SELECT direction, entry_low, entry_high, stop FROM live_signals WHERE symbol = ? AND status IN ('pending', 'active', 't1_hit') AND held = 0 AND published = 1 LIMIT 1", inst.symbol),
  ]);
  const quote = q?.[0];
  const call = s?.[0];
  const price = quote ? `${inst.assetClass === "index" ? "" : "₹"}${num(Number(quote.price))} on ${new Date(String(quote.as_of)).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" })}. ` : "";
  return {
    ...page,
    title: call ? `${inst.symbol}: ${sideFull(String(call.direction))} consideration open · Tudumm` : page.title,
    description: call ? `${inst.name}. ${price}Entry ${num(Number(call.entry_low))} to ${num(Number(call.entry_high))}, ${SAFE} ${num(Number(call.stop))}. ${NOTE}` : `${price}${page.description}`,
  };
}

const attr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

export function withPreview(res: Response, v: Preview, origin: string): Response {
  const set = (value: string) => ({ element: (e: Element) => void e.setAttribute("content", value) });
  const url = attr(origin + v.canonical);
  return new HTMLRewriter()
    .on("title", { element: (e) => void e.setInnerContent(v.title) })
    .on('meta[property="og:title"]', set(v.title))
    .on('meta[property="og:description"]', set(v.description))
    .on('meta[name="description"]', set(v.description))
    .on('meta[property="og:image"]', set(`${origin}/og/${encodeURI(v.image)}.png`))
    .on("head", { element: (e) => void e.append(`<meta property="og:url" content="${url}" /><link rel="canonical" href="${url}" />`, { html: true }) })
    .transform(res);
}

export const sitemapPaths = (): string[] => [...Object.keys(PAGES), ...INSTRUMENTS.map((i) => `/app/i/${encodeURIComponent(i.symbol)}`)];

export function sitemap(origin: string): Response {
  const urls = sitemapPaths().map((p) => `<url><loc>${attr(origin + p)}</loc></url>`);
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`, { headers: { "content-type": "application/xml; charset=utf-8", "cache-control": "public, max-age=3600" } });
}

/** Private pages are left open here on purpose: they answer "noindex", which a blocked page can't. */
export const robots = (origin: string): Response =>
  new Response(`User-agent: *\nDisallow: /api/\nDisallow: /extension/\nAllow: /\n\nSitemap: ${origin}/sitemap.xml\n`, { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=3600" } });
