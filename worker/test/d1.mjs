// Helper for unit tests: the real migrations on node:sqlite behind D1's interface. Import it before any Worker source.
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { registerHooks } from "node:module";
import { DatabaseSync } from "node:sqlite";

// Worker sources use extensionless relative imports (bundler style); teach Node to try ".ts".
registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context);
    } catch (err) {
      if ((specifier.startsWith("./") || specifier.startsWith("../")) && !/\.[cm]?[jt]s$/.test(specifier)) return next(`${specifier}.ts`, context);
      throw err;
    }
  },
});

export const MIGRATIONS = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

/* ---------- minimal D1 shim (prepare/bind/first/all/run/batch) ---------- */
export function makeD1() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  for (const f of readdirSync(MIGRATIONS).sort()) db.exec(readFileSync(join(MIGRATIONS, f), "utf8"));
  const returnsRows = (sql) => /^\s*(SELECT|WITH)\b/i.test(sql) || /\bRETURNING\b/i.test(sql);
  const norm = (v) => (typeof v === "boolean" ? (v ? 1 : 0) : v);
  class Stmt {
    constructor(sql, binds = []) {
      this.sql = sql;
      this.binds = binds;
    }
    bind(...b) {
      return new Stmt(this.sql, b.map(norm));
    }
    exec() {
      const s = db.prepare(this.sql);
      if (returnsRows(this.sql)) {
        const rows = s.all(...this.binds).map((r) => ({ ...r }));
        return { results: rows, success: true, meta: { changes: /\bRETURNING\b/i.test(this.sql) ? rows.length : 0 } };
      }
      const r = s.run(...this.binds);
      return { results: [], success: true, meta: { changes: Number(r.changes) } };
    }
    async first() {
      return this.exec().results[0] ?? null;
    }
    async all() {
      return this.exec();
    }
    async run() {
      return this.exec();
    }
  }
  return {
    raw: db,
    prepare: (sql) => new Stmt(sql),
    async batch(stmts) {
      db.exec("BEGIN");
      try {
        const out = stmts.map((s) => s.exec());
        db.exec("COMMIT");
        return out;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
  };
}
