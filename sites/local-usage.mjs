import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";

const migrations = new URL("../drizzle/", import.meta.url);

// Local preview and offline tests run the production migration and SQL against SQLite.
// The hosted Worker receives a platform-provisioned D1 binding instead.
export function localUsageDB(path = ":memory:") {
  const sqlite = new DatabaseSync(path);
  const journal = JSON.parse(readFileSync(new URL("meta/_journal.json", migrations), "utf8"));
  const version = sqlite.prepare("PRAGMA user_version").get().user_version;
  for (const entry of journal.entries.slice(version)) {
    sqlite.exec("BEGIN IMMEDIATE");
    try {
      sqlite.exec(readFileSync(new URL(entry.tag + ".sql", migrations), "utf8"));
      sqlite.exec("PRAGMA user_version = " + (entry.idx + 1));
      sqlite.exec("COMMIT");
    } catch (err) {
      sqlite.exec("ROLLBACK");
      throw err;
    }
  }

  function prepare(sql, values = []) {
    const execute = () => ({ meta: sqlite.prepare(sql).run(...values) });
    return {
      bind(...args) { return prepare(sql, args); },
      async first() { return sqlite.prepare(sql).get(...values) ?? null; },
      async run() { return execute(); },
      execute,
    };
  }
  return {
    prepare,
    async batch(statements) {
      sqlite.exec("BEGIN IMMEDIATE");
      try {
        const result = statements.map(statement => statement.execute());
        sqlite.exec("COMMIT");
        return result;
      } catch (err) {
        sqlite.exec("ROLLBACK");
        throw err;
      }
    },
    close() { sqlite.close(); },
  };
}
