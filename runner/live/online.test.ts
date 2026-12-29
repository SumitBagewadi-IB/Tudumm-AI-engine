import "../lib/register.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
const { online } = await import("../main.ts");

test("the scan waits for the internet, and gives up in the end", async () => {
  const s = createServer((_, r) => r.end("ok"));
  await new Promise<void>((r) => s.listen(0, r));
  const { port } = s.address() as AddressInfo;
  const url = `http://localhost:${port}`;
  assert.equal(await online(url, 1, 1), true);
  await new Promise((r) => s.close(r));
  assert.equal(await online(url, 2, 1), false);
  setTimeout(() => s.listen(port), 60);
  assert.equal(await online(url, 40, 20), true);
  s.closeAllConnections();
  s.close();
});
