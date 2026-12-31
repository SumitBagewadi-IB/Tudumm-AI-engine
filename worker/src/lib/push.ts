// Web Push: notifications on a phone or computer while Tudumm is closed. RFC 8291 (encryption), RFC 8188
// (aes128gcm) and RFC 8292 (VAPID), with Web Crypto only. The browser maker delivers them and can't read them.
import type { Env } from "../env";
import { b64url } from "./crypto";
import { logError } from "./log";

const enc = new TextEncoder();
type B = Uint8Array<ArrayBuffer>;

export function b64urlBytes(s: string): B {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
function join(...parts: Uint8Array[]): B {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/* ---------------- this site's key ---------------- */
interface Vapid { x: string; y: string; d: string }
function vapid(env: Pick<Env, "VAPID_PRIVATE_KEY">): Vapid | null {
  try {
    const k = JSON.parse(env.VAPID_PRIVATE_KEY ?? "") as Partial<Vapid>;
    return k.x && k.y && k.d ? { x: k.x, y: k.y, d: k.d } : null;
  } catch {
    return null;
  }
}
/** What a browser needs to subscribe. Null = notifications aren't set up. */
export function pushKey(env: Pick<Env, "VAPID_PRIVATE_KEY">): string | null {
  const k = vapid(env);
  return k ? b64url(join(new Uint8Array([4]), b64urlBytes(k.x), b64urlBytes(k.y))) : null;
}

const JWT_MS = 12 * 3_600_000;
const jwts = new Map<string, { until: number; token: string }>();
async function vapidHeader(env: Env, endpoint: string, now: number): Promise<string> {
  const k = vapid(env)!;
  const aud = new URL(endpoint).origin;
  let hit = jwts.get(`${aud}|${k.x}`);
  if (!hit || hit.until - now < 3_600_000) {
    const until = now + JWT_MS;
    const part = (o: unknown) => b64url(enc.encode(JSON.stringify(o)));
    const body = `${part({ typ: "JWT", alg: "ES256" })}.${part({ aud, exp: Math.floor(until / 1000), sub: (env.SITE_URL ?? "https://tudumm.in").replace(/\/+$/, "") })}`;
    const key = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", ...k }, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
    const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(body));
    hit = { until, token: `${body}.${b64url(new Uint8Array(sig))}` };
    jwts.set(`${aud}|${k.x}`, hit);
  }
  return `vapid t=${hit.token}, k=${pushKey(env)}`;
}

/* ---------------- a browser's address ---------------- */
/** Only the browser makers' own servers: anything else would let someone aim our requests. */
const HOSTS = [/^fcm\.googleapis\.com$/, /^([a-z0-9-]+\.)*push\.apple\.com$/, /^([a-z0-9-]+\.)*push\.services\.mozilla\.com$/, /^([a-z0-9-]+\.)*notify\.windows\.com$/];
export function pushEndpointOk(s: unknown): s is string {
  if (typeof s !== "string" || s.length > 1024) return false;
  try {
    const u = new URL(s);
    return u.protocol === "https:" && !u.port && !u.username && !u.password && HOSTS.some((h) => h.test(u.hostname));
  } catch {
    return false;
  }
}
export function pushKeysOk(p256dh: unknown, auth: unknown): boolean {
  try {
    if (typeof p256dh !== "string" || typeof auth !== "string" || p256dh.length > 100 || auth.length > 40) return false;
    const p = b64urlBytes(p256dh);
    return p.length === 65 && p[0] === 4 && b64urlBytes(auth).length === 16;
  } catch {
    return false;
  }
}

/* ---------------- one message ---------------- */
async function hkdf(salt: B, ikm: B, info: B, bytes: number): Promise<B> {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, bytes * 8));
}
/** `own` and `salt` are fixed only by the test, which checks the example in RFC 8291. */
export async function encryptPush(text: string, p256dh: string, auth: string, own?: CryptoKeyPair, salt: B = crypto.getRandomValues(new Uint8Array(16))): Promise<B> {
  const pair = own ?? ((await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair);
  const mine = new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer);
  const theirs = b64urlBytes(p256dh);
  const pub = await crypto.subtle.importKey("raw", theirs, { name: "ECDH", namedCurve: "P-256" }, false, []);
  // the Workers types call this field $public; the runtime and Node both read `public`
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: pub } as unknown as Parameters<SubtleCrypto["deriveBits"]>[0], pair.privateKey, 256));
  const ikm = await hkdf(b64urlBytes(auth), shared, join(enc.encode("WebPush: info\0"), theirs, mine), 32);
  const cek = await hkdf(salt, ikm, join(enc.encode("Content-Encoding: aes128gcm\0")), 16);
  const nonce = await hkdf(salt, ikm, join(enc.encode("Content-Encoding: nonce\0")), 12);
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, join(enc.encode(text), new Uint8Array([2]))));
  return join(salt, new Uint8Array([0, 0, 16, 0, mine.length]), mine, sealed);
}

export interface PushTarget { endpoint: string; p256dh: string; auth: string }
export interface PushText { title: string; body: string; link: string; tag: string }
export type PushResult = "sent" | "gone" | "failed";
export interface PushJob { to: PushTarget; text: PushText; ttl: number }
export const sendPushes = (env: Env, jobs: PushJob[]): Promise<PushResult[]> => Promise.all(jobs.map((j) => sendPush(env, j.to, j.text, j.ttl)));
/** "gone" = the browser no longer wants them; forget the address. */
export async function sendPush(env: Env, to: PushTarget, m: PushText, ttlSec: number, now = Date.now()): Promise<PushResult> {
  try {
    const body = await encryptPush(JSON.stringify({ t: m.title.slice(0, 120), b: m.body.slice(0, 300), l: m.link, g: m.tag.slice(0, 120) }), to.p256dh, to.auth);
    const res = await fetch(to.endpoint, {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(8_000),
      headers: { authorization: await vapidHeader(env, to.endpoint, now), "content-encoding": "aes128gcm", "content-type": "application/octet-stream", ttl: String(ttlSec), urgency: "high" },
      body,
    });
    await res.body?.cancel();
    if (res.status === 404 || res.status === 410) return "gone";
    if (res.status >= 200 && res.status < 300) return "sent";
    logError("push.send", new Error(`${new URL(to.endpoint).hostname} answered ${res.status}`));
    return "failed";
  } catch (e) {
    logError("push.send", e);
    return "failed";
  }
}
