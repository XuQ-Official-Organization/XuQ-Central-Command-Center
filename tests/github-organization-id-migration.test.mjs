import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";

const migration = await readFile(new URL("../migrations/0034_github_numeric_org_identity.sql", import.meta.url), "utf8");

test("GitHub organization identity migration preserves legacy rows and pins numeric IDs", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(`
      CREATE TABLE provider_connections (
        id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        provider_key TEXT NOT NULL,
        external_account_id TEXT NOT NULL
      );
      INSERT INTO provider_connections (id, owner_id, provider_key, external_account_id)
      VALUES ('legacy-connection', 'xuq-central-command-center', 'github', 'XuQ-Official-Organization');
    `);
    db.exec(migration);

    const columns = db.prepare("PRAGMA table_info(provider_connections)").all();
    assert.ok(columns.some((column) => column.name === "external_account_numeric_id"));
    assert.equal(
      db.prepare("SELECT external_account_numeric_id FROM provider_connections WHERE id = ?")
        .get("legacy-connection").external_account_numeric_id,
      null
    );

    db.prepare("UPDATE provider_connections SET external_account_numeric_id = ? WHERE id = ?")
      .run("7654321", "legacy-connection");
    assert.equal(
      db.prepare("SELECT external_account_numeric_id FROM provider_connections WHERE id = ?")
        .get("legacy-connection").external_account_numeric_id,
      "7654321"
    );
    assert.throws(
      () => db.prepare("UPDATE provider_connections SET external_account_numeric_id = ? WHERE id = ?")
        .run("not-numeric", "legacy-connection"),
      /CHECK constraint failed/
    );
  } finally {
    db.close();
  }
});

test("GitHub organization identity index is scoped to GitHub connections with a pinned ID", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(`
      CREATE TABLE provider_connections (
        id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        provider_key TEXT NOT NULL,
        external_account_id TEXT NOT NULL
      );
    `);
    db.exec(migration);
    const indexes = db.prepare("PRAGMA index_list(provider_connections)").all();
    assert.ok(indexes.some((index) => index.name === "idx_provider_connections_github_org_numeric_id"));
  } finally {
    db.close();
  }
});
