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

test("trades are considerations, a Pick, a Drop and a Safe price everywhere", async () => {
  const ts = (await import("typescript")).default;
  // option words, and "calls" that were never about a trade
  const fine = /put[-\/ ]calls?|(a|open) call options?|calls? wall|calls and puts|calls? \((CE|volume)\)|call OI|(most|more) calls|engine call failed|calls \(CE\)/gi;
  // the guides teach what these words mean
  const skip = /site\/(guides|pages)\.ts$|search\.ts$|Strikes\.tsx$|Payoff\.tsx$|payoff\.ts$|LiveEvidence\.tsx$|words\.ts$|options\.ts$|broker\/|extension\/content\.js$|engine\/profile\.ts$|validate\.ts$/;
  const all = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((f) => (/node_modules|^tests$|fixtures/.test(f.name) ? [] : f.isDirectory() ? all(join(d, f.name)) : /\.(tsx?|js)$/.test(f.name) ? [join(d, f.name)] : []));
  const bad: string[] = [];
  for (const dir of ["../src/", "../../worker/src/", "../../extension/"])
    for (const f of all(new URL(dir, import.meta.url).pathname)) {
      if (skip.test(f)) continue;
      const sf = ts.createSourceFile(f, readFileSync(f, "utf8"), ts.ScriptTarget.Latest, true, f.endsWith("x") ? ts.ScriptKind.TSX : f.endsWith(".js") ? ts.ScriptKind.JS : ts.ScriptKind.TS);
      const go = (n: import("typescript").Node): void => {
        const text = ts.isJsxText(n) || ts.isStringLiteralLike(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n) ? n.text : null;
        if (text !== null && /\s/.test(text.trim()) && !/SELECT|INSERT|UPDATE |FROM |^\s*[\w-]*--/.test(text)) {
          const t = text.replace(fine, "").replace(/\((stop-loss|Safe, the stop-loss|the stop)\)|is the stop-loss|, the stop-loss/g, "");
          if (/(?<![\w-])calls?(?![\w-])/i.test(t) || /\b(LONG|SHORT)\b|(?<![\w-])SL(?![\w-])|stop[- ]loss|\b(a|its|the|your) stop\b/i.test(t.replace(/\b(long|short)\b/g, ""))) bad.push(`${f.split("/next/").pop()}: ${text.trim().slice(0, 120)}`);
        }
        ts.forEachChild(n, go);
      };
      go(sf);
    }
  assert.deepEqual(bad, []);
});
