#!/usr/bin/env node
// Creates what Tudumm needs in Dodo Payments: two 30-day products and one webhook. Safe to run again:
// anything that already exists is reused (and renamed if the name
// changed), and a product with the wrong price stops the run.
//
//   NODE_USE_SYSTEM_CA=1 node scripts/dodo-setup.mjs            show what exists and what would be created
//   NODE_USE_SYSTEM_CA=1 node scripts/dodo-setup.mjs --apply    create what's missing
//
// Reads the API key from ~/.config/tudumm/dodo-api-key. Writes the Worker secrets to
// ~/.config/tudumm/dodo-secrets.json (mode 600); upload them with
//   wrangler secret bulk ~/.config/tudumm/dodo-secrets.json
// This doesn't open payments: that's the "payments_open" switch in Admin, Content.
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const dir = join(homedir(), ".config", "tudumm");
const key = readFileSync(join(dir, "dodo-api-key"), "utf8").trim();
const base = key.startsWith("dodo_live_") ? "https://live.dodopayments.com" : "https://test.dodopayments.com";
const apply = process.argv.includes("--apply");
const HOOK = "https://tudumm.in/api/v1/billing/webhook/dodo";
const EVENTS = ["payment.succeeded", "refund.succeeded", "dispute.lost"];
// Prices must match worker/src/lib/plans.ts: the webhook refuses a payment below the plan's price.
const PLANS = {
  pro: { name: "Tudumm Intermediate, 30 days", price: 19900, description: "30 days of Tudumm Intermediate: the Intermediate AI Analyst list and chart tools, follow trading calls on Indian markets, get notified when they change, and read analyst notes. One payment, no auto-renewal. Information only, not investment advice." },
  elite: { name: "Tudumm Pro, 30 days", price: 199900, description: "30 days of Tudumm Pro: everything in Intermediate, plus the full nightly stock list, Pro chart tools, long-term stock ideas, a holdings tracker and a download of every trading call. One payment, no auto-renewal. Information only, not investment advice." },
};

async function call(method, path, body) {
  const r = await fetch(base + path, {
    method,
    headers: { authorization: `Bearer ${key}`, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20_000),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`${method} ${path}: HTTP ${r.status} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

console.log(`Dodo ${base.includes("live") ? "LIVE" : "test"} mode${apply ? "" : " (dry run)"}`);
const out = { DODO_API_KEY: key };
const secretsFile = join(dir, "dodo-secrets.json");
// Products are recognised by the ids saved on the first run: names have moved between plans before.
const saved = existsSync(secretsFile) ? JSON.parse(readFileSync(secretsFile, "utf8")) : {};
const products = (await call("GET", "/products?page_size=100")).items ?? [];
for (const [plan, p] of Object.entries(PLANS)) {
  let id;
  const known = saved[`DODO_PRODUCT_${plan.toUpperCase()}`];
  const found = products.filter((x) => (known ? x.product_id === known : x.name === p.name));
  if (known && !found.length) throw new Error(`The saved ${plan} product isn't in this Dodo account. Check dodo-secrets.json.`);
  if (found.length > 1) throw new Error(`Two products are called "${p.name}". Archive one in the Dodo dashboard first.`);
  if (found.length) {
    id = found[0].product_id;
    const full = await call("GET", `/products/${id}`);
    const pr = full.price ?? {};
    if (pr.type !== "one_time_price" || pr.currency !== "INR" || pr.price !== p.price || pr.tax_inclusive !== true) throw new Error(`"${p.name}" exists with a different price or tax setting. Fix or archive it in the Dodo dashboard.`);
    if (full.name === p.name && full.description === p.description) console.log(`  ${p.name}: already there`);
    else if (apply) {
      await call("PATCH", `/products/${id}`, { name: p.name, description: p.description });
      const now = await call("GET", `/products/${id}`);
      if (now.name !== p.name || now.price?.price !== p.price) throw new Error(`"${full.name}" wasn't renamed as expected. Look at it in the Dodo dashboard.`);
      console.log(`  ${full.name} -> ${p.name}: renamed`);
    } else console.log(`  ${full.name}: would be renamed to ${p.name}`);
  } else if (apply) {
    const made = await call("POST", "/products", {
      name: p.name,
      description: p.description,
      tax_category: "saas",
      price: { type: "one_time_price", currency: "INR", price: p.price, discount_bps: 0, purchasing_power_parity: false, tax_inclusive: true },
      metadata: { plan },
    });
    id = made.product_id;
    console.log(`  ${p.name}: created`);
  } else console.log(`  ${p.name}: would be created at ₹${p.price / 100}, tax included`);
  if (id) out[`DODO_PRODUCT_${plan.toUpperCase()}`] = id;
}

const hooks = (await call("GET", "/webhooks?limit=100")).data ?? [];
let hook = hooks.find((h) => h.url === HOOK);
if (hook) console.log(`  webhook: already there${hook.disabled ? " but DISABLED in Dodo" : ""}`);
else if (apply) {
  hook = await call("POST", "/webhooks", { url: HOOK, description: "Tudumm plan payments", filter_types: EVENTS });
  console.log("  webhook: created");
} else console.log(`  webhook: would be created for ${EVENTS.join(", ")}`);
if (hook) out.DODO_WEBHOOK_SECRET = (await call("GET", `/webhooks/${hook.id}/secret`)).secret;

if (Object.keys(out).length === 4) {
  writeFileSync(secretsFile, JSON.stringify(out), { mode: 0o600 });
  chmodSync(secretsFile, 0o600);
  console.log(`Saved the four Worker secrets to ${secretsFile}`);
}
