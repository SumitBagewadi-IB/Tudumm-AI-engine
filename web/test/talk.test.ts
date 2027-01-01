// How Tudu speaks: mouth shapes, and sentences that keep their place in the text.
import { test } from "node:test";
import assert from "node:assert/strict";
import { sentences, shapeOf } from "../src/components/ask/talk.ts";

test("sentences add up to the whole text and don't break inside a number", () => {
  const t = "RELIANCE is at ₹1,310.40, up 1.20%. Trend points up!  Volume doesn't.";
  const s = sentences(t);
  assert.deepEqual(s.map((x) => x[1].trim()), ["RELIANCE is at ₹1,310.40, up 1.20%.", "Trend points up!", "Volume doesn't."]);
  for (const [at, x] of s) assert.equal(t.slice(at, at + x.trimEnd().length), x.trimEnd());
  assert.equal(sentences("बाज़ार ऊपर है। निफ्टी भी।").length, 2);
});

test("the mouth opens for vowels and shuts for m, b and p, in English and Hindi", () => {
  assert.deepEqual(["a", "o", "e", "m", " ", undefined].map(shapeOf), [2, 3, 4, 0, 0, 0]);
  assert.deepEqual(["ा", "ो", "ी", "म"].map(shapeOf), [2, 3, 4, 0]);
});
