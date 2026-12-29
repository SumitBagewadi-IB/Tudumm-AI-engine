// Pictures for shared links: web/public/og/*.png, 1200 by 630. No prices on them, so they never go out of date.
// Run again after adding an instrument or changing the wording:
//   npm i --no-save playwright-core && node --experimental-strip-types scripts/make-previews.mjs
// (set PLAYWRIGHT to the path of an installed playwright-core to skip the install). Needs Google Chrome.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { INSTRUMENTS } from "../worker/src/market/instruments.ts";

const { chromium } = await import(process.env.PLAYWRIGHT ?? "playwright-core");
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const font = (p) => `data:font/woff2;base64,${readFileSync(join(ROOT, "web/node_modules", p)).toString("base64")}`;
const mood = readFileSync(join(ROOT, "web/src/components/Mood.tsx"), "utf8");
const face = (side) => `<svg class="${side}" viewBox="0 0 48 48"><path fill="currentColor" fill-rule="evenodd" d="${mood.match(new RegExp(`\\n  ${side}: "([^"]+)"`))[1]}"/></svg>`;
const FACES = face("bull") + face("neutral") + face("bear");
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

const CARDS = {
  home: ["Bull or bear?", "See what the data says.", "NSE stocks and indices, read from live and end-of-day data"],
  momentum: ["Momentum", "Bull, neutral or bear.", "Five checks on every stock and index, with the reasons"],
  portfolio: ["Is your own money", "in bulls or bears?", "Add what you own from any broker"],
  opportunities: ["Every NSE share,", "tested after the close.", "The ones that passed, to research yourself"],
  analysts: ["AI and human analysts,", "side by side.", "Every record is public"],
  segments: ["The whole market,", "on one page.", "Stocks, futures and options, commodity and currency"],
  trade: ["Follow a call", "to the end.", "Stop, targets and result as the price moves"],
  invest: ["Long-term ideas,", "with their results.", "Good or bad, each one stays on the page"],
  proof: ["Every call.", "Every result.", "Wins and losses, open for anyone to check"],
  plans: ["Start free.", "Pay for 30 days at a time.", "It never renews by itself"],
  nightly: ["Tonight's list,", "in your inbox.", "Five NSE shares that passed every test, free"],
};
const jobs = Object.entries(CARDS).map(([file, [a, b, c]]) => ({ file, a, b, c, size: 92 }));
for (const i of INSTRUMENTS) jobs.push({ file: `i/${i.symbol}`, a: i.symbol, b: "Bull or bear today?", c: i.name, size: 104 });

const html = `<style>
@font-face{font-family:S;src:url(${font("@fontsource/instrument-serif/files/instrument-serif-latin-400-normal.woff2")})}
@font-face{font-family:G;font-weight:100 900;src:url(${font("@fontsource-variable/geist/files/geist-latin-wght-normal.woff2")})}
body{margin:0;width:1200px;height:630px;box-sizing:border-box;padding:70px 76px;background:#0A0B0D;color:#EEEAE0;font-family:G;display:flex;flex-direction:column;justify-content:space-between}
.top{display:flex;justify-content:space-between;align-items:center}.w{display:flex;align-items:center;gap:18px;font:64px S}
.f{display:flex;gap:26px}.f svg{width:92px;height:92px}.bull{color:#3DD68C}.neutral{color:#F5B841}.bear{color:#FF5A4F}
h1{font:400 92px/1.06 S;margin:0}em{color:#F5B841;font-style:normal}p{font-size:32px;color:#A9A69A;margin:0}</style>
<div class=top><div class=w><svg width=70 height=70 viewBox="0 0 32 32"><circle cx=9.6 cy=20.6 r=3.3 fill=#F5B841 opacity=.78 /><circle cx=20.2 cy=12.8 r=6.4 fill=#F5B841 /></svg>tudumm</div><div class=f>${FACES}</div></div>
<h1></h1><p></p>`;

const out = join(ROOT, "web/public/og");
mkdirSync(join(out, "i"), { recursive: true });
const browser = await chromium.launch({ channel: "chrome", headless: true });
await Promise.all([0, 1, 2, 3].map(async (n) => {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  await page.setContent(html);
  for (const j of jobs.filter((_, i) => i % 4 === n)) {
    const fits = await page.evaluate(async ({ h, c, size }) => {
      const t = document.querySelector("h1");
      t.innerHTML = h;
      t.style.fontSize = `${size}px`;
      document.querySelector("p").textContent = c;
      await document.fonts.ready;
      return document.body.scrollWidth <= 1200 && document.body.scrollHeight <= 630;
    }, { h: `${esc(j.a)}<br><em>${esc(j.b)}</em>`, c: j.c, size: j.size });
    if (!fits) throw new Error(`${j.file} does not fit`);
    writeFileSync(join(out, `${j.file}.png`), await page.screenshot());
  }
}));
await browser.close();
console.log(`${jobs.length} pictures -> web/public/og`);
