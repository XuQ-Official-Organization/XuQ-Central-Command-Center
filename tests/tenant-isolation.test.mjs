import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import ts from "typescript";

class SQLiteD1 {
  constructor(database) { this.database = database; }
  prepare(sql) {
    const database = this.database;
    let values = [];
    return {
      bind(...args) { values = args; return this; },
      first() { return database.prepare(sql).get(...values) ?? null; },
      all() { return { results: database.prepare(sql).all(...values) }; },
      run() {
        const result = database.prepare(sql).run(...values);
        return { success: true, meta: { changes: Number(result.changes), last_row_id: Number(result.lastInsertRowid) } };
      }
    };
  }
  async batch(statements) {
    const results = [];
    this.database.exec("BEGIN");
    try {
      for (const statement of statements) results.push(await statement.run());
      this.database.exec("COMMIT");
      return results;
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }
}

async function createIsolatedDatabase() {
  const database = new DatabaseSync(":memory:");
  database.exec("PRAGMA foreign_keys = ON");
  const directory = new URL("../migrations/", import.meta.url);
  const names = (await readdir(directory)).filter((name) => /^\\d{4}_[a-z0-9_]+\\.sql$/.test(name)).sort();
  for (const name of names) database.exec(await readFile(new URL(name, directory), "utf8"));
  const now = new Date().toISOString();
  const insertTask = database.prepare(
    "INSERT INTO tasks (id, owner_id, title, description, status, priority) VALUES (?, ?, ?, '', 'ready', 'normal')"
  );
  insertTask.run("task-owner-a", "owner-a", "Owner A task");
  insertTask.run("task-owner-b", "owner-b", "Owner B task");
  database.prepare(
    "INSERT INTO task_runs (id, owner_id, task_id, execution_mode, status, idempotency_key) VALUES (?, ?, ?, 'manual', 'queued', ?)"
  ).run("run-owner-b", "owner-b", "task-owner-b", "owner-b-key");
  return { database, env: { DB: new SQLiteD1(database) } };
}

async function loadTaskService() {
  let source = await readFile(new URL("../src/operations/task-service.ts", import.meta.url), "utf8");
  source = source.replace('import { ownsProject } from "../db";', `
const ownsProject = async (env, ownerId, projectId) => {
  const row = await env.DB.prepare("SELECT id FROM projects WHERE id = ? AND owner_id = ?")
    .bind(projectId, ownerId).first();
  return Boolean(row);
};`);
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 }
  }).outputText;
  return import("data:text/javascript;base64," + Buffer.from(compiled).toString("base64"));
}

test("task reads and run histories are isolated between distinct owners using SQLite migrations", async () => {
  const { database, env } = await createIsolatedDatabase();
  try {
    const service = await loadTaskService();
    const ownerATasks = await service.listTasks(env, "owner-a");
    const ownerBTasks = await service.listTasks(env, "owner-b");
    assert.deepEqual(ownerATasks.map((task) => task.id), ["task-owner-a"]);
    assert.deepEqual(ownerBTasks.map((task) => task.id), ["task-owner-b"]);
    assert.deepEqual(await service.listTaskRuns(env, "owner-a", "task-owner-b"), []);
    assert.equal((await service.listTaskRuns(env, "owner-b", "task-owner-b")).length, 1);
    assert.deepEqual(await service.listTaskRunEvents(env, "owner-a", "run-owner-b"), []);
  } finally {
    database.close();
  }
});

test("an owner cannot create a task run for another owner's task", async () => {
  const { database, env } = await createIsolatedDatabase();
  try {
    const service = await loadTaskService();
    await assert.rejects(
      service.createManualTaskRun(env, "owner-a", "owner-a", "task-owner-b", "attempt-cross-tenant"),
      /task_run_task_not_found/
    );
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM task_runs WHERE owner_id = 'owner-a'").get().total, 0);
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM task_run_events WHERE owner_id = 'owner-a'").get().total, 0);
  } finally {
    database.close();
  }
});

test("an owner cannot change another owner's task run status or append its events", async () => {
  const { database, env } = await createIsolatedDatabase();
  try {
    const service = await loadTaskService();
    const result = await service.updateTaskRunStatus(env, "owner-a", "owner-a", "run-owner-b", "cancelled");
    assert.equal(result, null);
    assert.equal(database.prepare("SELECT status FROM task_runs WHERE id = 'run-owner-b'").get().status, "queued");
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM task_run_events").get().total, 0);
  } finally {
    database.close();
  }
});
