import "../lib/register.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { FpFeed } from "./fivepaisa.ts";
import type { FivePaisa, FpScrip } from "./fivepaisa.ts";

class FakeSocket extends EventTarget {
  static CONNECTING = 0;
  static OPEN = 1;
  static all: FakeSocket[] = [];
  readyState = 0;
  sent: { Method: string; Operation: string; MarketFeedData: { ScripCode: number }[] }[] = [];
  constructor(_url: string) {
    super();
    FakeSocket.all.push(this);
  }
  send(s: string) {
    this.sent.push(JSON.parse(s));
  }
  open() {
    this.readyState = 1;
    this.dispatchEvent(new Event("open"));
  }
  close() {
    this.readyState = 3;
    this.dispatchEvent(Object.assign(new Event("close"), { code: 1000 }));
  }
  codes(op: string) {
    return this.sent.filter((m) => m.Method === "MarketFeedV3" && m.Operation === op).map((m) => m.MarketFeedData.map((x) => x.ScripCode));
  }
}

const scrip = (code: number) => ({ exch: "N", exchType: "C", code }) as unknown as FpScrip;

test("cash and derivatives share one 5paisa socket, before and after a reconnect", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const real = globalThis.WebSocket;
  globalThis.WebSocket = FakeSocket as unknown as typeof WebSocket;
  const feed = new FpFeed({ feedUrl: () => "wss://example.test", clientCode: "1" } as unknown as FivePaisa, [scrip(1)], { onTicks() {}, onState() {} });
  try {
    feed.start();
    const a = FakeSocket.all[0]!;
    a.open();
    feed.setExtra([scrip(2)]);
    assert.equal(FakeSocket.all.length, 1);
    assert.deepEqual(a.codes("Subscribe"), [[1], [2]]);
    feed.setExtra([scrip(3)]); // strikes moved: swap the group in place
    assert.deepEqual(a.codes("Unsubscribe"), [[2]]);
    a.close();
    t.mock.timers.tick(2_000);
    assert.equal(FakeSocket.all.length, 2);
    FakeSocket.all[1]!.open();
    assert.deepEqual(FakeSocket.all[1]!.codes("Subscribe"), [[1], [3]]);
    feed.stop();
    t.mock.timers.tick(120_000);
    assert.equal(FakeSocket.all.length, 2, "a stopped feed must not reconnect");
  } finally {
    feed.stop();
    globalThis.WebSocket = real;
  }
});
