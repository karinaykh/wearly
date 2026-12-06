// Development and fixture tests only. Hosted identity, D1 and R2 come from Sites dispatch.
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Miniflare } from "miniflare";

export async function localCloset(directory) {
  const runtime = new Miniflare({
    modules: true, scriptPath: resolve("dist/server/index.js"), compatibilityDate: "2025-06-01",
    d1Databases: ["DB"], r2Buckets: ["BUCKET"], d1Persist: resolve(directory, "d1"),
    r2Persist: resolve(directory, "r2"), logRequests: false,
  });
  try {
    const DB = await runtime.getD1Database("DB");
    const BUCKET = await runtime.getR2Bucket("BUCKET");
    await DB.prepare("CREATE TABLE IF NOT EXISTS local_migrations (tag TEXT PRIMARY KEY)").run();
    const directory = resolve("dist/.openai/drizzle");
    const { entries } = JSON.parse(await readFile(resolve(directory, "meta/_journal.json"), "utf8"));
    for (const { tag } of entries) {
      if (await DB.prepare("SELECT tag FROM local_migrations WHERE tag = ?").bind(tag).first()) continue;
      const sql = await readFile(resolve(directory, tag + ".sql"), "utf8");
      const statements = sql.split("--> statement-breakpoint").map(s => s.trim()).filter(Boolean);
      await DB.batch([...statements.map(statement => DB.prepare(statement)), DB.prepare("INSERT INTO local_migrations VALUES (?)").bind(tag)]);
    }
    return { runtime, DB, BUCKET };
  } catch (err) {
    await runtime.dispose();
    throw err;
  }
}
