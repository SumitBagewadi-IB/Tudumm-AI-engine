// Phone notifications and refer a friend, against the real migrations.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeD1 } from "./d1.mjs";
const push = await import("../src/lib/push.ts");
const { handleApi } = await import("../src/api/router.ts");
const { planNotices } = await import("../src/api/billing.ts");
const { grantRewards, invite, attachReferral } = await import("../src/api/referrals.ts");
const { systemNotes } = await import("../src/api/hooks.ts");
const { createSession } = await import("../src/lib/session.ts");
const { b64url } = await import("../src/lib/crypto.ts");
const bytes = push.b64urlBytes;
const DAY = 86_400_000;

const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const { x, y, d } = await crypto.subtle.exportKey("jwk", pair.privateKey);
const VAPID = JSON.stringify({ x, y, d });
const phone = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
const p256dh = b64url(new Uint8Array(await crypto.subtle.exportKey("raw", phone.publicKey)));
const auth = b64url(crypto.getRandomValues(new Uint8Array(16)));
const sub = (n = 1, host = "fcm.googleapis.com") => ({ endpoint: `https://${host}/fcm/send/${n}`, keys: { p256dh, auth } });

async function setup(vars = {}) {
  const d1 = makeD1();
  const env = { DB: d1, SITE_URL: "https://tudumm.in", APP_ENV: "production", VAPID_PRIVATE_KEY: VAPID, ...vars };
  const waits = [];
  const exec = { waitUntil: (p) => waits.push(p), passThroughOnException() {} };
  const add = async (id, email = `${id}@example.com`, x = {}) => {
    d1.raw.prepare("INSERT INTO users (id, email, email_verified, plan, plan_source, plan_expires_at, created_at) VALUES (?, ?, 1, ?, ?, ?, ?)").run(id, email, x.plan ?? "free", x.source ?? "default", x.ends ? new Date(Date.now() + x.ends * DAY).toISOString() : null, new Date().toISOString());
    const s = await createSession(env, id, "web", "test");
    const call = async (method, path, body) => {
      const r = await handleApi(new Request(`https://tudumm.in${path}`, { method, headers: { cookie: `__Host-tdm_s=${s.token}`, origin: "https://tudumm.in", "content-type": "application/json", "cf-connecting-ip": "203.0.113.9" }, body: body ? JSON.stringify(body) : undefined }), env, exec);
      await Promise.all(waits.splice(0));
      return { status: r.status, json: await r.json().catch(() => null) };
    };
    return { id, call, row: () => d1.raw.prepare("SELECT * FROM users WHERE id = ?").get(id), left: () => (Date.parse(d1.raw.prepare("SELECT plan_expires_at AS e FROM users WHERE id = ?").get(id).e) - Date.now()) / DAY };
  };
  const all = (sql, ...a) => d1.raw.prepare(sql).all(...a).map((r) => ({ ...r }));
  return { d1, env, add, all };
}
async function withFetch(answer, run) {
  const real = globalThis.fetch;
  const sent = [];
  globalThis.fetch = async (url, init) => (sent.push({ url: String(url), init }), new Response(null, { status: answer(String(url)) }));
  try {
    return [await run(), sent];
  } finally {
    globalThis.fetch = real;
  }
}
async function open(body) {
  const salt = body.slice(0, 16);
  const theirs = body.slice(21, 86);
  const enc = new TextEncoder();
  const cat = (...a) => Uint8Array.from(a.flatMap((x) => [...x]));
  const hk = async (s, ikm, info, n) => new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: s, info }, await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]), n * 8));
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: await crypto.subtle.importKey("raw", theirs, { name: "ECDH", namedCurve: "P-256" }, false, []) }, phone.privateKey, 256));
  const ikm = await hk(bytes(auth), shared, cat(enc.encode("WebPush: info\0"), bytes(p256dh), theirs), 32);
  const key = await crypto.subtle.importKey("raw", await hk(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16), "AES-GCM", false, ["decrypt"]);
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: await hk(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12) }, key, body.slice(86)));
  assert.equal(plain.at(-1), 2);
  return JSON.parse(new TextDecoder().decode(plain.slice(0, -1)));
}

test("encryption gives the exact bytes of the example in RFC 8291", async () => {
  const pub = bytes("BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8");
  const jwk = { kty: "EC", crv: "P-256", x: b64url(pub.slice(1, 33)), y: b64url(pub.slice(33)), ext: true };
  const own = {
    publicKey: await crypto.subtle.importKey("jwk", jwk, { name: "ECDH", namedCurve: "P-256" }, true, []),
    privateKey: await crypto.subtle.importKey("jwk", { ...jwk, d: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw" }, { name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]),
  };
  const out = await push.encryptPush("When I grow up, I want to be a watermelon", "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", "BTBZMqHH6r4Tts7J_aSIgg", own, bytes("DGv6ra1nlYgDCS1FRnbzlw"));
  assert.equal(b64url(out), "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN");
});

test("only the browser makers' delivery servers are ever called", () => {
  for (const ok of ["https://fcm.googleapis.com/fcm/send/a", "https://web.push.apple.com/Q", "https://updates.push.services.mozilla.com/wpush/v2/x", "https://db5p.notify.windows.com/w/?t=1"]) assert.ok(push.pushEndpointOk(ok), ok);
  for (const bad of ["http://fcm.googleapis.com/x", "https://fcm.googleapis.com.evil.com/x", "https://evil.com/fcm.googleapis.com", "https://fcm.googleapis.com:8443/x", "https://a:b@fcm.googleapis.com/", "https://evilpush.apple.com/x", "https://169.254.169.254/", "https://tudumm.in/api", "javascript:1", "", null, 5, `https://fcm.googleapis.com/${"a".repeat(1100)}`]) assert.ok(!push.pushEndpointOk(bad), String(bad));
  assert.ok(push.pushKeysOk(p256dh, auth));
  for (const [a, b] of [[auth, auth], [p256dh, p256dh], ["***", auth], [null, null], [p256dh, ""]]) assert.ok(!push.pushKeysOk(a, b));
});

test("a note reaches the phone encrypted and signed, and the phone can read it", async () => {
  const s = await setup();
  const u = await s.add("u1");
  assert.equal((await u.call("POST", "/api/v1/push", sub())).status, 201);
  const [, sent] = await withFetch(() => 201, () => systemNotes(s.env, [{ user: "u1", title: "Hello", body: "World", link: "/app/plans", dedupe: "k1" }]));
  assert.equal(sent.length, 1);
  assert.deepEqual(await open(new Uint8Array(sent[0].init.body)), { t: "Hello", b: "World", l: "/app/plans", g: "k1" });
  const [, token, key] = /^vapid t=([^,]+), k=(.+)$/.exec(sent[0].init.headers.authorization);
  const [h, c, sig] = token.split(".");
  const claims = JSON.parse(new TextDecoder().decode(bytes(c)));
  assert.equal(claims.aud, "https://fcm.googleapis.com");
  assert.equal(claims.sub, "https://tudumm.in");
  assert.ok(claims.exp * 1000 - Date.now() <= DAY && claims.exp * 1000 > Date.now());
  assert.equal(key, push.pushKey(s.env));
  assert.ok(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pair.publicKey, bytes(sig), new TextEncoder().encode(`${h}.${c}`)));
  const [, again] = await withFetch(() => 201, () => systemNotes(s.env, [{ user: "u1", title: "Hello", body: "World", link: "/app/plans", dedupe: "k1" }]));
  assert.equal(again.length, 0, "the same note is sent once");
});

test("signing out, a dead address or another account stops the notifications", async () => {
  const s = await setup();
  const u = await s.add("u1");
  const v = await s.add("u2");
  let n = 0;
  const note = (user = "u1") => systemNotes(s.env, [{ user, title: "x", body: "y", link: "/app", dedupe: `d${n++}` }]);
  await u.call("POST", "/api/v1/push", sub(1));
  await v.call("POST", "/api/v1/push", sub(1));
  assert.equal((await withFetch(() => 201, () => note("u1")))[1].length, 0, "the browser belongs to whoever is signed in");
  assert.equal((await withFetch(() => 201, () => note("u2")))[1].length, 1);
  assert.equal((await u.call("DELETE", "/api/v1/push", { endpoint: sub(1).endpoint })).status, 200);
  assert.equal(s.all("SELECT * FROM push_subs").length, 1, "nobody can switch off someone else's");
  await withFetch(() => 410, () => note("u2"));
  assert.equal(s.all("SELECT * FROM push_subs").length, 0);
  await u.call("POST", "/api/v1/push", sub(2));
  await withFetch(() => 500, () => note());
  assert.equal(s.all("SELECT * FROM push_subs").length, 1, "a passing fault keeps it");
  s.d1.raw.prepare("UPDATE sessions SET revoked_at = 'x' WHERE user_id = 'u1'").run();
  assert.equal((await withFetch(() => 201, () => note()))[1].length, 0);
});

test("limits: ten browsers a person, small groups, a bad address refused, nothing without a key", async () => {
  const s = await setup();
  const u = await s.add("u1");
  for (let i = 0; i < 12; i++) assert.equal((await u.call("POST", "/api/v1/push", sub(i))).status, 201);
  assert.equal(s.all("SELECT * FROM push_subs").length, 10);
  assert.equal((await u.call("POST", "/api/v1/push", sub(1, "evil.example"))).status, 400);
  const [, sent] = await withFetch(() => 201, () => systemNotes(s.env, Array.from({ length: 5 }, (_, i) => ({ user: "u1", title: "t", body: "b", link: "/app", dedupe: `n${i}` }))));
  assert.equal(sent.length, 8, "without the hub, one group");
  const groups = [];
  s.env.HUB = { idFromName: (n) => n, get: (n) => ({ sendPushes: async (g) => (groups.push([n, g.length]), g.map((_, i) => (i ? "sent" : "gone"))) }) };
  const again = (n) => systemNotes(s.env, Array.from({ length: 3 }, (_, i) => ({ user: "u1", title: "t", body: "b", link: "/app", dedupe: `${n}${i}` })));
  await again("h");
  assert.deepEqual(groups, [["push", 8], ["push", 8], ["push", 8], ["push", 6]]);
  assert.ok(s.all("SELECT * FROM push_subs").length < 10, "addresses that are gone are forgotten");
  s.env.HUB.get = () => ({ sendPushes: async () => { throw new Error("down"); } });
  assert.equal(await again("x"), 3, "a fault there never breaks the rest");
  delete s.env.HUB;
  const off = await setup({ VAPID_PRIVATE_KEY: undefined });
  const w = await off.add("u1");
  assert.equal((await w.call("POST", "/api/v1/push", sub())).status, 503);
  assert.equal((await w.call("GET", "/api/v1/config")).json.pushKey, null);
  assert.equal((await setup({ VAPID_PRIVATE_KEY: "{broken" })) && push.pushKey({ VAPID_PRIVATE_KEY: "{broken" }), null);
  const cfg = JSON.stringify((await u.call("GET", "/api/v1/config")).json);
  assert.ok(cfg.includes(push.pushKey(s.env)) && !cfg.includes(d), "only the public half is shown");
});

/* ---------------- refer a friend ---------------- */
const cookie = (code) => new Request("https://tudumm.in/", { headers: { cookie: `__Host-tdm_ref=${code}` } });
async function invited(s, by, id, email, isNew = true) {
  const code = (await by.call("GET", "/api/v1/referrals")).json.link.split("/r/")[1];
  const f = await s.add(id, email);
  await attachReferral(s.env, cookie(code), f.row(), isNew);
  return f;
}
const near = (a, b, w) => assert.ok(Math.abs(a - b) < 0.01, `${w}: ${a} vs ${b}`);

test("the link remembers the invite and nothing else gets through it", async () => {
  const s = await setup();
  const a = await s.add("ann");
  const code = (await a.call("GET", "/api/v1/referrals")).json.link.split("/r/")[1];
  const ok = await invite(s.env, `/r/${code.toLowerCase()}`);
  assert.equal(ok.headers.get("location"), "/?utm_source=friend");
  assert.equal(ok.headers.get("set-cookie"), `__Host-tdm_ref=${code}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=2592000`);
  const plain = async (p) => {
    const r = await invite(s.env, p);
    assert.deepEqual([r.status, r.headers.get("location"), r.headers.get("set-cookie")], [302, "/", null], p);
  };
  for (const p of ["/r/", "/r/short", "/r//evil.com", "/r/ABCDEFG%0d%0aX", "/r/ABCDEFGHJ", "/r/ABCDEFG0", "/r/ABCDEFGH"]) await plain(p);
  s.d1.raw.prepare("UPDATE users SET status = 'deleted' WHERE id = 'ann'").run();
  await plain(`/r/${code}`); // nobody's link promises nothing
});

test("a friend's trial lasts 14 days and earns 7, once", async () => {
  const s = await setup();
  const a = await s.add("ann");
  const f = await invited(s, a, "fay");
  assert.equal((await f.call("POST", "/api/v1/billing/trial", {})).status, 201);
  near(f.left(), 14, "friend");
  near(a.left(), 7, "inviter");
  assert.equal(a.row().plan, "pro");
  assert.equal(await grantRewards(s.env), 0, "not twice");
  const me = (await a.call("GET", "/api/v1/referrals")).json;
  assert.deepEqual([me.joined, me.started, me.earnedDays, me.waitingDays, me.left], [1, 1, 7, 0, 9]);
  const n = s.all("SELECT title, body FROM notifications WHERE user_id = 'ann'");
  assert.equal(n.length, 1);
  assert.equal(await planNotices(s.env), 0, "a week just earned isn't followed by 'your plan ends in 7 days'");
  assert.ok(!/fay/i.test(JSON.stringify(n)), "the friend isn't named");
  const g = await invited(s, a, "gus");
  await g.call("POST", "/api/v1/billing/trial", {});
  near(a.left(), 14, "days add up");
});

test("no days for inviting yourself, an old account, or a mailbox that had a trial", async () => {
  const s = await setup();
  const a = await s.add("ann", "ann.b@gmail.com");
  await invited(s, a, "same", "annb+2@gmail.com");
  await invited(s, a, "old", "old@example.com", false);
  const t = await s.add("t0", "had@example.com");
  await t.call("POST", "/api/v1/billing/trial", {});
  s.d1.raw.prepare("UPDATE users SET email = 'gone@invalid' WHERE id = 't0'").run();
  await invited(s, a, "again", "had+x@example.com");
  s.d1.raw.prepare("INSERT INTO feature_flags (key, enabled, updated_at, updated_by) VALUES ('referrals', 0, '', '')").run();
  const f = await s.add("off");
  await attachReferral(s.env, cookie(s.all("SELECT code FROM ref_codes")[0].code), f.row(), true);
  assert.deepEqual(s.all("SELECT * FROM referrals"), []);
  assert.equal((await a.call("GET", "/api/v1/referrals")).status, 404);
});

test("ten a year; Pro keeps the days for later; a running trial or paid plan just gets longer", async () => {
  const s = await setup();
  const a = await s.add("ann", undefined, { plan: "elite", source: "billing", ends: 20 });
  for (let i = 0; i < 11; i++) {
    const f = await invited(s, a, `f${i}`);
    assert.equal((await f.call("POST", "/api/v1/billing/trial", {})).status, 201);
    near(f.left(), 14, "friend past the limit still gets it");
  }
  let me = (await a.call("GET", "/api/v1/referrals")).json;
  assert.deepEqual([me.joined, me.waitingDays, me.earnedDays, me.left], [11, 70, 0, 0]);
  near(a.left(), 20, "Pro untouched");
  s.d1.raw.prepare("UPDATE users SET plan_expires_at = ? WHERE id = 'ann'").run(new Date(Date.now() - 1000).toISOString());
  // a few at a time, and two runs at once never add one twice
  for (let i = 0; i < 12; i++) await Promise.all([grantRewards(s.env), grantRewards(s.env)]);
  near(a.left(), 70, "all of them once Pro ended");
  assert.equal(a.row().plan, "pro");

  const b = await s.add("ben");
  await b.call("POST", "/api/v1/billing/trial", {});
  await (await invited(s, b, "g1")).call("POST", "/api/v1/billing/trial", {});
  near(b.left(), 14, "trial made longer");
  assert.equal(s.all("SELECT ends_at FROM plan_trials WHERE user_id = 'ben'")[0].ends_at, b.row().plan_expires_at, "still a trial");
  const c = await s.add("cat", undefined, { plan: "pro", source: "billing", ends: 10 });
  await (await invited(s, c, "g2")).call("POST", "/api/v1/billing/trial", {});
  near(c.left(), 17, "paid plan");
  assert.equal(c.row().plan_source, "billing");
  const e = await s.add("eve", undefined, { plan: "pro", source: "admin_grant" });
  await (await invited(s, e, "g3")).call("POST", "/api/v1/billing/trial", {});
  assert.equal(e.row().plan_expires_at, null, "a plan without an end stays that way");
});

test("deleting an account removes its devices and invites, and the inviter keeps the count", async () => {
  const s = await setup();
  const a = await s.add("ann");
  const f = await invited(s, a, "fay");
  await f.call("POST", "/api/v1/billing/trial", {});
  await f.call("POST", "/api/v1/push", sub());
  const out = await f.call("GET", "/api/v1/me/export");
  assert.equal(out.json.notificationDevices.length, 1);
  assert.ok(out.json.joinedByInvite.joined_at && !JSON.stringify(out.json).includes("ann"), "the export doesn't say who invited them");
  assert.equal((await f.call("DELETE", "/api/v1/me", { confirm: "DELETE" })).status, 200);
  assert.equal(s.all("SELECT * FROM push_subs").length, 0);
  assert.equal((await a.call("GET", "/api/v1/referrals")).json.joined, 1);
  assert.match(s.all("SELECT friend_id FROM referrals")[0].friend_id, /^gone-/);
});
