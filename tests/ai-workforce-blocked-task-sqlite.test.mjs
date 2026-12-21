import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";

test("AI Workforce blocked-task guard executes against SQLite and rejects matching-owner assignments", async () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(`
      CREATE TABLE tasks (
        id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        status TEXT NOT NULL
      );
      CREATE TABLE agent_assignments (
        id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        task_id TEXT NOT NULL
      );
    `);

    const migration = await readFile(
      new URL("../migrations/0043_agent_assignment_blocked_task_guard.sql", import.meta.url),
      "utf8"
    );

    // Execute the repository migration itself, not a re-created approximation.
    db.exec(migration);

    db.prepare("INSERT INTO tasks (id, owner_id, status) VALUES (?, ?, ?)")
      .run("blocked-task", "owner-a", "blocked");
    db.prepare("INSERT INTO tasks (id, owner_id, status) VALUES (?, ?, ?)")
      .run("ready-task", "owner-a", "ready");

    const insert = db.prepare(
      "INSERT INTO agent_assignments (id, owner_id, task_id) VALUES (?, ?, ?)"
    );

    assert.throws(
      () => insert.run("assignment-blocked", "owner-a", "blocked-task"),
      /agent assignment task is blocked/
    );

    insert.run("assignment-ready", "owner-a", "ready-task");
    assert.equal(
      db.prepare("SELECT COUNT(*) AS count FROM agent_assignments").get().count,
      1
    );

    // Migration is deliberately idempotent.
    db.exec(migration);
    assert.equal(
      db.prepare("SELECT COUNT(*) AS count FROM agent_assignments").get().count,
      1
    );
  } finally {
    db.close();
  }
});
