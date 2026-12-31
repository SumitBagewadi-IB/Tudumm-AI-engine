// Words that mean something to the people who built Tudumm and nothing to the people who use it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const BANNED = [/web crypto/i, /engine v0/i, /\(v0\)/, /localhost/i, /\bprototype\b(?! text)/i, /nse-archives/, /this repo\b/i, /\bUNCALIBRATED\b/i, /\bendpoint\b/i, /ingest job/i, /live universe/i, /SHA-256/i, /hash chain/i, /ledger\/head/, /free (licensed )?sources?\b/i, /market API\b/i, /\bElite\b/, /genesis hash/i, /prevHash doesn/, /ingested\b/i, /runner job/i];
const root = new URL("../src/", import.meta.url).pathname;
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? (["admin", "analyst"].includes(f.name) ? [] : files(join(dir, f.name))) : /\.tsx?$/.test(f.name) ? [join(dir, f.name)] : []));
/** Comments, imports and code that only compares a stored value aren't shown to anyone. */
const visible = (src: string) =>
  src
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((l) => !/^\s*(\/\/|import )/.test(l) && !/===? "(nse-archives|Engine v0)"|replace\(\/|\?\? "v0"|crypto\.subtle|hasWebCrypto|engine: "Web Crypto" \||source: "nse-archives"|api<LedgerHead>|sub\.endpoint/.test(l))
    .map((l) => l.replace(/\s\/\/ .*$/, ""));

test("no page shows technical wording to users", () => {
  const bad: string[] = [];
  const list = files(root);
  assert.ok(list.length > 50);
  for (const f of list) visible(readFileSync(f, "utf8")).forEach((l) => BANNED.forEach((re) => re.test(l) && bad.push(`${f.slice(root.length)}: ${l.trim().slice(0, 140)}`)));
  assert.deepEqual(bad, []);
});

test("server text that reaches the page is plain too", () => {
  const bad: string[] = [];
  for (const f of ["engine/engine.ts", "engine/layers.ts", "market/instruments.ts", "market/views.ts", "market/universe.ts", "lib/plans.ts"]) {
    const src = readFileSync(new URL(`../../worker/src/${f}`, import.meta.url), "utf8").split("export const SOURCES")[0]!;
    visible(src).forEach((l) => BANNED.forEach((re) => re.test(l) && bad.push(`${f}: ${l.trim().slice(0, 140)}`)));
  }
  assert.deepEqual(bad, []);
});
