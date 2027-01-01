// The look and the shared parts of the public pages. They carry no scripts: the words are in the page itself, so
// every search engine, AI assistant and slow phone can read them.
export const esc = (x: string | number): string => String(x).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export type Lang = "en" | "hi";
export interface Crumb { name: string; path: string }
export interface Page {
  lang?: Lang;
  path: string;
  title: string;
  description: string;
  crumbs: Crumb[];
  body: string;
  /** og picture: web/public/og/<image>.png */
  image?: string;
  /** Same page in the other language. */
  alternate?: { lang: Lang; path: string };
  /** Extra facts for search engines, schema.org. */
  data?: Record<string, unknown>[];
  /** Too little to say: readable, but not offered to search engines. */
  hidden?: boolean;
  modified?: string;
}

const CSS = `@font-face{font-family:T;src:url(/assets/fonts/text.woff2) format("woff2");font-weight:100 900;font-display:swap}@font-face{font-family:H;src:url(/assets/fonts/title.woff2) format("woff2");font-display:swap}
*{box-sizing:border-box}html{color-scheme:dark;-webkit-text-size-adjust:100%}body{margin:0;background:#0A0B0D;color:#EEEAE0;font:16px/1.6 T,system-ui,-apple-system,"Segoe UI",Roboto,"Noto Sans Devanagari",sans-serif}
a{color:#F5B841;text-underline-offset:3px}a:focus-visible{outline:2px solid #F5B841;outline-offset:3px;border-radius:4px}
.w{max-width:960px;margin:0 auto;padding:0 20px}header{border-bottom:1px solid #232833}header .w{display:flex;align-items:center;gap:8px 22px;min-height:64px;flex-wrap:wrap;padding-top:10px;padding-bottom:10px}
.logo{display:inline-flex;align-items:center;gap:8px;font:400 27px/1 H,Georgia,serif;color:#EEEAE0;text-decoration:none;margin-right:auto}nav a{color:#A9A69A;text-decoration:none;padding:10px 0;display:inline-block}nav a:hover{color:#EEEAE0}header nav{display:flex;gap:0 18px;flex-wrap:wrap;font-size:15px}
.btn{display:inline-block;background:#F5B841;color:#1A1305;font-weight:600;text-decoration:none;padding:11px 18px;border-radius:8px}.btn.q{background:none;color:#EEEAE0;border:1px solid #323946}
.cr{font-size:14px;color:#A9A69A;padding:20px 0 0}.cr a{color:#A9A69A}h1{font:400 clamp(32px,6vw,48px)/1.1 H,Georgia,serif;margin:12px 0 8px;text-wrap:balance}h2{font-size:21px;line-height:1.3;margin:40px 0 10px;font-weight:600}h3{font-size:16px;margin:20px 0 4px}p{margin:0 0 14px;max-width:68ch}ul,ol{padding-left:22px;max-width:66ch}li{margin:6px 0}
.t2{color:#A9A69A}.s{font-size:14px}.px{font-size:clamp(34px,7vw,46px);font-weight:600;line-height:1.15;font-variant-numeric:tabular-nums}.up{color:#3DD68C}.dn{color:#FF5C4D}.lead{font-size:18px}
.g{display:grid;grid-template-columns:repeat(3,1fr);gap:1px;background:#232833;border:1px solid #232833;border-radius:10px;overflow:hidden;margin:18px 0}.g.f{grid-template-columns:repeat(4,1fr)}.g>div{background:#13161B;padding:13px 16px}.g b{display:block;font-size:18px;font-weight:600;font-variant-numeric:tabular-nums}.g span{font-size:13px}.g span:not(.up):not(.dn){color:#A9A69A}
.tb{overflow-x:auto;border:1px solid #232833;border-radius:10px;margin:14px 0}table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums;font-size:15px}th,td{padding:10px 14px;text-align:right;white-space:nowrap;border-bottom:1px solid #232833}tr:last-child td{border-bottom:0}th{font-weight:500;color:#A9A69A;font-size:13px;background:#13161B}th:first-child,td:first-child{text-align:left}td:first-child{white-space:normal;min-width:118px}td a{text-decoration:none;color:#EEEAE0;font-weight:500}td a:hover{text-decoration:underline}td small{display:block;color:#A9A69A}
.ch{background:#13161B;border:1px solid #232833;border-radius:10px;padding:14px 14px 8px;margin:18px 0}.ch svg{display:block;width:100%;height:auto}.cta{background:#13161B;border:1px solid #323946;border-radius:10px;padding:20px;margin:34px 0}.cta h2{margin-top:0}.cta .btn{margin:4px 8px 4px 0}
.ls{list-style:none;padding:0;max-width:none;display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:4px 20px}.ls a{display:block;padding:9px 0;text-decoration:none;color:#EEEAE0;border-bottom:1px solid #232833}.ls a:hover{color:#F5B841}.ls small{display:block;color:#A9A69A}.az a{display:inline-block;min-width:42px;text-align:center;padding:9px;margin:0 4px 6px 0;border:1px solid #323946;border-radius:8px;text-decoration:none;color:#EEEAE0}
footer{border-top:1px solid #232833;margin-top:60px;padding:28px 0 50px;font-size:14px;color:#A9A69A}footer a{color:#A9A69A;margin-right:16px;display:inline-block;padding:7px 0}@media(max-width:640px){.g,.g.f{grid-template-columns:1fr 1fr}header nav{order:3;width:100%}header .btn{padding:9px 14px}table{font-size:14px}th,td{padding:10px 8px}th{white-space:normal}.ch text{font-size:30px}.ch .pv{display:none}}`;

const MARK = `<svg width="26" height="26" viewBox="0 0 32 32" aria-hidden="true"><circle cx="9.6" cy="20.6" r="3.3" fill="#F5B841" opacity=".78"/><circle cx="20.2" cy="12.8" r="6.4" fill="#F5B841"/></svg>`;
const WORDS = {
  en: { nav: [["/stocks", "Shares"], ["/lists", "Lists"], ["/market", "Market today"], ["/sectors", "Sectors"], ["/learn", "Learn"]], open: "Open Tudumm", home: "Home", skip: "You are here", other: "हिन्दी में पढ़ें", note: "Tudumm is in beta. It shows data and analysis, not investment advice. Trading involves risk of loss. Prices on these pages are the day's closing prices, not live ones, and can contain mistakes: check with your broker before you act.", legal: [["/terms", "Terms"], ["/privacy", "Privacy"], ["/risk", "Risks"], ["/app/support", "Support"], ["/app/plans", "Plans"]] },
  hi: { nav: [["/hi/learn", "सीखें"], ["/stocks", "शेयर"], ["/market", "आज का बाज़ार"]], open: "Tudumm खोलें", home: "होम", skip: "आप यहाँ हैं", other: "Read in English", note: "Tudumm अभी बीटा में है। यहाँ जानकारी और विश्लेषण दिया जाता है, निवेश की सलाह नहीं। ट्रेडिंग में नुकसान का जोखिम होता है।", legal: [["/terms", "शर्तें (अंग्रेज़ी)"], ["/privacy", "निजता (अंग्रेज़ी)"], ["/risk", "जोखिम (अंग्रेज़ी)"]] },
} as const;

const ld = (x: unknown) => `<script type="application/ld+json">${JSON.stringify(x).replace(/</g, "\\u003c")}</script>`;

export function layout(p: Page, origin: string): string {
  const lang = p.lang ?? "en";
  const w = WORDS[lang];
  const url = origin + p.path;
  const crumbs = [{ name: w.home, path: "/" }, ...p.crumbs];
  const list = { "@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement: crumbs.map((c, i) => ({ "@type": "ListItem", position: i + 1, name: c.name, item: origin + c.path })) };
  const alt = p.alternate ? [{ lang, path: p.path }, p.alternate] : [];
  const links = (x: readonly (readonly [string, string] | readonly string[])[]) => x.map(([h, t]) => `<a href="${h}">${t}</a>`).join("");
  return `<!doctype html>
<html lang="${lang === "hi" ? "hi" : "en-IN"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(p.title)}</title>
<meta name="description" content="${esc(p.description)}"><meta name="robots" content="${p.hidden ? "noindex,follow" : "index,follow,max-image-preview:large"}"><link rel="canonical" href="${esc(url)}">
${alt.map((a) => `<link rel="alternate" hreflang="${a.lang}" href="${esc(origin + a.path)}">`).join("")}${alt.length ? `<link rel="alternate" hreflang="x-default" href="${esc(origin + (alt.find((a) => a.lang === "en")?.path ?? p.path))}">` : ""}
<meta property="og:type" content="website"><meta property="og:site_name" content="Tudumm"><meta property="og:title" content="${esc(p.title)}"><meta property="og:description" content="${esc(p.description)}"><meta property="og:url" content="${esc(url)}"><meta property="og:image" content="${origin}/og/${encodeURI(p.image ?? "home")}.png"><meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#0A0B0D"><link rel="icon" type="image/svg+xml" href="/favicon.svg"><link rel="apple-touch-icon" href="/icons/apple-touch-icon.png"><link rel="preload" href="/assets/fonts/text.woff2" as="font" type="font/woff2" crossorigin>
<style>${CSS}</style>${ld(list)}${(p.data ?? []).map((d) => ld({ "@context": "https://schema.org", ...d })).join("")}</head>
<body><header><div class="w"><a class="logo" href="/">${MARK}tudumm</a><nav aria-label="Main">${links(w.nav)}</nav><a class="btn" href="/app">${w.open}</a></div></header>
<main class="w"><nav class="cr" aria-label="${w.skip}">${crumbs.map((c, i) => (i === crumbs.length - 1 ? `<span aria-current="page">${esc(c.name)}</span>` : `<a href="${esc(c.path)}">${esc(c.name)}</a> › `)).join("")}</nav>
${p.body}${p.alternate ? `<p><a href="${esc(p.alternate.path)}" hreflang="${p.alternate.lang}" lang="${p.alternate.lang}">${w.other}</a></p>` : ""}</main>
<footer><div class="w"><nav aria-label="Footer">${links(w.nav)}${links(w.legal)}</nav><p>${w.note}</p><p>© 2026 Tudumm · beta</p></div></footer></body></html>`;
}

/* ---------- numbers and dates ---------- */
export const price = (n: number): string => n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const rs = (n: number): string => `₹${price(n)}`;
export const count = (n: number): string => Math.round(n).toLocaleString("en-IN");
export const crore = (n: number): string => `₹${n >= 100 ? count(n) : n.toLocaleString("en-IN", { maximumFractionDigits: 1 })} crore`;
/** +1.20%, −0.50%. The sign is always written, so colour is never the only clue. */
export const signed = (n: number, d = 2): string => `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n).toLocaleString("en-IN", { minimumFractionDigits: d, maximumFractionDigits: d })}%`;
export const chg = (n: number | null, d = 2): string => (n === null ? `<span class="t2">–</span>` : `<span class="${n > 0 ? "up" : n < 0 ? "dn" : "t2"}">${signed(n, d)}</span>`);
const M = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const day = (iso: string): string => `${Number(iso.slice(8, 10))} ${M[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
export const dayShort = (iso: string): string => `${Number(iso.slice(8, 10))} ${(M[Number(iso.slice(5, 7)) - 1] ?? "").slice(0, 3)} ${iso.slice(0, 4)}`;
export const stockPath = (symbol: string): string => `/stocks/${encodeURIComponent(symbol)}`;

export function table(head: string[], rows: string[][]): string {
  return `<div class="tb"><table><thead><tr>${head.map((h) => `<th scope="col">${h}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
}

/** A year of weekly closes, with the 200-day average as a dashed line. */
export function chart(closes: number[], from: string, to: string, name: string, avg200: number | null): string {
  if (closes.length < 8) return "";
  const [W, H, B] = [900, 260, 26];
  const show = avg200 !== null && avg200 > Math.min(...closes) * 0.9 && avg200 < Math.max(...closes) * 1.1 ? avg200 : null;
  const [lo, hi] = [Math.min(...closes, show ?? Infinity), Math.max(...closes, show ?? -Infinity)];
  const y = (v: number) => (10 + (1 - (v - lo) / (hi - lo || 1)) * (H - B - 20)).toFixed(1);
  const x = (i: number) => ((i / (closes.length - 1)) * (W - 90)).toFixed(1);
  const last = closes[closes.length - 1] as number;
  const col = last >= (closes[0] as number) ? "#3DD68C" : "#FF5C4D";
  const pts = closes.map((c, i) => `${x(i)},${y(c)}`).join(" ");
  const label = (v: number, text: string, fill = "#A9A69A") => `<text class="pv" x="${W - 84}" y="${Number(y(v)) + 5}" fill="${fill}" font-size="15">${text}</text>`;
  return `<figure class="ch" style="margin-left:0;margin-right:0"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(`${name}: weekly closing prices from ${day(from)} to ${day(to)}, from ${rs(closes[0] as number)} to ${rs(last)}. Lowest ${rs(Math.min(...closes))}, highest ${rs(Math.max(...closes))}.`)}"><polygon points="0,${H - B} ${pts} ${W - 90},${H - B}" fill="${col}" opacity=".09"/><polyline points="${pts}" fill="none" stroke="${col}" stroke-width="2.5" stroke-linejoin="round"/>${show !== null ? `<line x1="0" x2="${W - 90}" y1="${y(show)}" y2="${y(show)}" stroke="#F5B841" stroke-dasharray="6 6" opacity=".7"/>` : ""}<circle cx="${W - 90}" cy="${y(last)}" r="5" fill="${col}"/>${label(last, price(last), "#EEEAE0")}<text x="0" y="${H - 5}" fill="#A9A69A" font-size="15">${dayShort(from)}</text><text x="${W - 90}" y="${H - 5}" fill="#A9A69A" font-size="15" text-anchor="end">${dayShort(to)}</text></svg><figcaption class="s t2">Weekly closing prices${show !== null ? `. The dashed line is today's 200-day average, ${rs(show)}` : ""}.</figcaption></figure>`;
}

export function cta(title: string, text: string, links: [href: string, label: string][]): string {
  return `<section class="cta"><h2>${title}</h2><p>${text}</p>${links.map(([h, l], i) => `<a class="btn${i ? " q" : ""}" href="${esc(h)}">${l}</a>`).join("")}</section>`;
}
