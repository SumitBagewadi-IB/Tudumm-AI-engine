// Bindings, vars and secrets available to the Worker. Every secret is OPTIONAL at runtime:
// features whose secret is missing must report themselves as unavailable (capability-gated),
// never crash and never pretend to work. See /api/v1/config `capabilities`.
export interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
  /** Open visitor connections (hub.ts). Optional: without it pages simply ask for prices. */
  HUB?: DurableObjectNamespace<import("./hub").PriceHub>;

  /** Open AI models on Cloudflare, for Tudu (api/ask.ts). Optional: without it answers are the plain facts. */
  AI?: Ai;

  /** Database reads per visitor per minute (market/routes.ts). Optional: without it there is no limit. */
  READS?: RateLimit;

  // vars (wrangler.jsonc)
  APP_ENV: string; // "production" | "development"
  AUTH_DEV_CODES?: string; // "on" => if no email provider, OTP codes are returned to the client (UAT only)
  SITE_URL?: string;

  // secrets (set by the owner with scripts/set-secrets.sh — never committed)
  ADMIN_PASSWORD?: string; // admin portal login; absent => admin login disabled
  SESSION_PEPPER?: string; // extra HMAC key for token/OTP hashing (optional hardening)
  UAT_PASSWORD?: string; // optional Basic-auth gate for /app, /extension, /downloads
  INGEST_TOKEN?: string; // bearer token for runner -> /api/internal/ingest
  EMAIL?: SendEmail; // Cloudflare Email Sending (tudumm.in)
  RESEND_API_KEY?: string; // fallback email delivery
  EMAIL_FROM?: string; // e.g. "Tudumm <hello@tudumm.in>"
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  RAZORPAY_KEY_ID?: string;
  RAZORPAY_KEY_SECRET?: string;
  RAZORPAY_WEBHOOK_SECRET?: string;
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  /** Dodo Payments: hosted checkout. Product ids are created by scripts/dodo-setup.mjs. */
  DODO_API_KEY?: string;
  DODO_WEBHOOK_SECRET?: string;
  DODO_PRODUCT_PRO?: string;
  DODO_PRODUCT_ELITE?: string;

  // Zerodha Kite Connect (owner's own account, manual confirmation of every order). See
  // worker/src/broker/*, relay/kite-relay.mjs and scripts/set-kite-secrets.sh. Login + read APIs need KITE_API_KEY + KITE_API_SECRET;
  // order placement additionally needs RELAY_TOKEN and the static-IP relay process.
  KITE_API_KEY?: string;
  KITE_API_SECRET?: string; // also the HKDF input for the AES-GCM key that encrypts the access token
  RELAY_TOKEN?: string; // Bearer for /api/internal/relay/* (>= 32 chars, e.g. `openssl rand -hex 32`)
  /** Dedicated AES-GCM key material for broker credentials (>= 32 chars). Preferred over KITE_API_SECRET. */
  BROKER_VAULT_KEY?: string;
  /** "Connect your broker" (worker/src/broker/connect.ts): apps the broker has approved for many users. Not the owner's own KITE_* app. */
  CONNECT_KITE_KEY?: string;
  CONNECT_KITE_SECRET?: string;
  CONNECT_FYERS_ID?: string;
  CONNECT_FYERS_SECRET?: string;
  CONNECT_DHAN_ID?: string;
  CONNECT_DHAN_SECRET?: string;
  /** Tests only: honoured ONLY when APP_ENV=development and it is http://127.0.0.1:<port>. */
  KITE_API_BASE?: string;
  /** ntfy.sh topic for the owner's phone alerts (feed down/recovered, daily Kite login reminder). A long random name. */
  NTFY_TOPIC?: string;
  VAPID_PRIVATE_KEY?: string; // phone notifications: an EC P-256 private key as JWK JSON (scripts/set-push-key.sh)
  EMAILS_PER_DAY?: string; // what the email service allows in a day (100 when unset)
  ALERT_EMAIL?: string; // the owner's address, for "live prices have stopped"
}
