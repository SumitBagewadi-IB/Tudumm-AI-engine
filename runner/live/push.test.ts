import "../lib/register.ts";
import { test } from "node:test";
import assert from "node:assert/strict";

const { Ingest, IngestDeferred } = await import("./push.ts");

test("ingest honors Retry-After and avoids retrying an exhausted D1 endpoint", async () => {
  const previousFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return new Response('{"error":"market_unavailable"}', { status: 503, headers: { "Retry-After": "120" } });
  };
  try {
    const ingest = new Ingest("https://example.test/ingest", "token");
    await assert.rejects(ingest.send({ job: "test" }), IngestDeferred);
    await assert.rejects(ingest.send({ job: "test" }), IngestDeferred);
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("evaluate judges a few instruments per request and joins the results", async () => {
  const previousFetch = globalThis.fetch;
  const sizes: number[] = [];
  globalThis.fetch = (async (_u: string, init: RequestInit) => {
    const run = (JSON.parse(String(init.body)) as { runEngine: string[] }).runEngine;
    sizes.push(run.length);
    return Response.json({ ok: true, engine: { evaluated: run, issued: [], transitions: [] } });
  }) as typeof fetch;
  try {
    const symbols = Array.from({ length: 14 }, (_, i) => `S${i}`);
    const r = await new Ingest("https://example.test/ingest", "token").evaluate("test", symbols);
    assert.deepEqual(sizes, [6, 6, 2]);
    assert.deepEqual(r.engine?.evaluated, symbols);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("prices that went out late are not sent again; everything else still is", async (t) => {
  const previousFetch = globalThis.fetch;
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-30T05:00:00Z") });
  let calls = 0;
  let slowMs = 20_000;
  globalThis.fetch = (async () => {
    calls++;
    t.mock.timers.tick(slowMs + 1);
    throw new Error("timed out");
  }) as typeof fetch;
  const body = (key: string) => {
    const asOf = new Date().toISOString();
    return { job: "test", snapshots: [{ key, json: { at: asOf, q: {} }, asOf, source: "5paisa" as const }] };
  };
  try {
    const ingest = new Ingest("https://example.test/ingest", "token");
    await assert.rejects(ingest.send(body("live:prices"), 2), /timed out/);
    assert.equal(calls, 1);
    await assert.rejects(ingest.send(body("ctx:IN"), 2), /timed out/);
    assert.equal(calls, 3);
    slowMs = 100; // failed at once: the same prices are still new enough
    await assert.rejects(ingest.send(body("live:prices"), 2), /timed out/);
    assert.equal(calls, 5);
  } finally {
    globalThis.fetch = previousFetch;
  }
});
