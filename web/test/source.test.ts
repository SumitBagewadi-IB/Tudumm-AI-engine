import "../../runner/lib/register.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
const { readSource, slug } = await import("../src/api/source.ts");
const at = (q: string, ref = "") => readSource(`https://tudumm.in/app${q}`, ref);

test("a visit is credited to where it came from", () => {
  assert.equal(at("").source, "direct");
  assert.equal(at("", "https://www.google.co.in/").source, "google");
  assert.equal(at("", "https://gemini.google.com/app").source, "ai-assistant");
  assert.equal(at("", "https://l.instagram.com/x").source, "instagram");
  assert.equal(at("", "https://tudumm.in/").source, "direct");
  assert.equal(at("?shared=2026-12-28", "https://web.whatsapp.com/").source, "shared-link");
  assert.deepEqual(at("?utm_source=WhatsApp Group&utm_campaign=Diwali 26!"), { source: "whatsapp-group", campaign: "diwali-26" });
  assert.equal(at("", "https://some.blog.in/post").source, "some.blog.in");
  assert.equal(at("", "nonsense").source, "direct");
});
test("whatever is in a link, the name stays in the shape the server takes", () => {
  for (const x of ["", "---", "<script>", "a".repeat(90), "नमस्ते", "a@b.com"]) assert.match(slug(x) || "ok", /^[a-z0-9][a-z0-9._-]{0,39}$/, x);
});

test("a visit that began on one of the written pages is credited to it", () => {
  assert.equal(readSource("https://tudumm.in/app/i/SBIN", "https://tudumm.in/stocks/SBIN").source, "page-stocks");
  assert.equal(readSource("https://tudumm.in/app", "https://tudumm.in/hi/learn/rsi").source, "page-hi");
  assert.equal(readSource("https://tudumm.in/app", "https://tudumm.in/stocksy").source, "direct");
  assert.equal(readSource("https://tudumm.in/app", "https://www.google.com/stocks").source, "google");
});
