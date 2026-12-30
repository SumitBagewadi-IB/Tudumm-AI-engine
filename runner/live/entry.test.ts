// The Mac service starts these files directly. Other tests load register.ts first, which would hide an import that can't load without it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));
const start = (file: string, ...args: string[]) => {
  const home = mkdtempSync(join(tmpdir(), "tudumm-entry-")); // no settings and no token: it must stop before any network call
  try {
    const r = spawnSync(process.execPath, ["--experimental-strip-types", "--disable-warning=ExperimentalWarning", file, ...args], { cwd: root, env: { HOME: home, PATH: process.env.PATH }, encoding: "utf8", timeout: 60_000 });
    return { code: r.status, out: r.stdout + r.stderr };
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
};

test("the live feed's start file loads everything it needs", () => {
  const r = start("runner/live.ts", "--dry-run");
  assert.match(r.out, /nothing to do: India needs/);
  assert.equal(r.code, 2);
});
