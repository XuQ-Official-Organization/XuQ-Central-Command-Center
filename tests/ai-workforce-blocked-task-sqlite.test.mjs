import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";

test("AI Workforce blocked-task guard executes with the real Task Engine and Workforce migrations", async () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE projects (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL);
    `);

    const migrationPaths = [
      "../migrations/0008_task_engine.sql",
      "../migrations/0009_ai_workforce.sql",
      "../migrations/0043_agent_assignment_blocked_task_guard.sql"
    ];

    // Execute the repository migrations themselves in dependency order.
    for (const path of migrationPaths) {
      const migration = await readFile(new URL(path, import.meta.url), "utf8");
      db.exec(migration);
    }

    db.prepare(`
      INSERT INTO agent_profiles (id, owner_id, display_name, role, status)
      VALUES (?, ?, ?, ?, ?)
    `).run("agent-a", "owner-a", "Agent A", "operator", "available");

    db.prepare("INSERT INTO tasks (id, owner_id, title, status) VALUES (?, ?, ?, ?)")
      .run("blocked-task", "owner-a", "Blocked task", "blocked");
    db.prepare("INSERT INTO tasks (id, owner_id, title, status) VALUES (?, ?, ?, ?)")
      .run("ready-task", "owner-a", "Ready task", "ready");

    const insert = db.prepare(`
      INSERT INTO agent_assignments
        (id, owner_id, task_id, agent_id, assigned_by, updated_by)
      VALUES (?, ?, ?, ?, ?, ?)
    `);

    assert.throws(
      () => insert.run("assignment-blocked", "owner-a", "blocked-task", "agent-a", "actor-a", "actor-a"),
      /agent assignment task is blocked/
    );

    // Existing owner-integrity trigger must reject a foreign-owner assignment
    // before the blocked-task guard can be used to infer or cross tenant data.
    assert.throws(
      () => insert.run("assignment-foreign", "owner-b", "blocked-task", "agent-a", "actor-b", "actor-b"),
      /agent assignment owner mismatch/
    );

    assert.throws(
      () => insert.run("assignment-missing", "owner-a", "missing-task", "agent-a", "actor-a", "actor-a"),
      /agent assignment owner mismatch/
    );

    insert.run("assignment-ready", "owner-a", "ready-task", "agent-a", "actor-a", "actor-a");
    assert.equal(
      db.prepare("SELECT COUNT(*) AS count FROM agent_assignments").get().count,
      1
    );
    assert.equal(
      db.prepare("SELECT assigned_agent_id FROM tasks WHERE id = ?").get("ready-task").assigned_agent_id,
      "agent-a"
    );

    // Reapplying only the additive guard migration must remain idempotent.
    const guard = await readFile(
      new URL("../migrations/0043_agent_assignment_blocked_task_guard.sql", import.meta.url),
      "utf8"
    );
    db.exec(guard);
    assert.equal(
      db.prepare("SELECT COUNT(*) AS count FROM agent_assignments").get().count,
      1
    );
  } finally {
    db.close();
  }
});
