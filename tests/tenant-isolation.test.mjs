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
  const names = (await readdir(directory)).filter((name) => /^\d{4}_[a-z0-9_]+\.sql$/.test(name)).sort();
  for (const name of names) database.exec(await readFile(new URL(name, directory), "utf8"));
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


async function loadApprovalService() {
  const source = await readFile(new URL("../src/operations/approval-service.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 }
  }).outputText;
  return import("data:text/javascript;base64," + Buffer.from(compiled).toString("base64"));
}

test("approval service enforces owner, actor, action, target, and one-time consumption against SQLite", async () => {
  const { database, env } = await createIsolatedDatabase();
  try {
    const service = await loadApprovalService();
    const now = Date.parse("2026-12-05T12:00:00.000Z");
    const approvalId = await service.createActionApproval(env, {
      ownerId: "owner-a", requesterId: "owner-a",
      action: "workspace.project.delete", targetType: "project", targetId: "project-a",
      riskLevel: "destructive", environment: "development",
      justification: "Owner-approved isolated test", now
    });
    assert.equal(await service.decideActionApproval(env, {
      ownerId: "owner-b", approverId: "owner-b", approvalId, decision: "approved", now
    }), false);
    assert.equal(await service.decideActionApproval(env, {
      ownerId: "owner-a", approverId: "different-actor", approvalId, decision: "approved", now
    }), false);
    assert.equal(await service.decideActionApproval(env, {
      ownerId: "owner-a", approverId: "owner-a", approvalId, decision: "approved", now
    }), true);
    const exact = {
      ownerId: "owner-a", actorId: "owner-a", approverId: "owner-a", approvalId,
      action: "workspace.project.delete", targetId: "project-a", now: now + 1000
    };
    assert.ok(await service.getUsableActionApproval(env, exact));
    assert.equal(await service.getUsableActionApproval(env, { ...exact, targetId: "project-b" }), null);
    assert.equal(await service.getUsableActionApproval(env, { ...exact, actorId: "owner-b" }), null);
    const [first, replay] = await Promise.all([
      service.consumeActionApproval(env, exact),
      service.consumeActionApproval(env, exact)
    ]);
    assert.deepEqual([first, replay].sort(), [false, true]);
    assert.equal(await service.getUsableActionApproval(env, exact), null);
    const row = database.prepare("SELECT status, consumed_by FROM action_approvals WHERE id = ?").get(approvalId);
    assert.deepEqual({ ...row }, { status: "consumed", consumed_by: "owner-a" });
  } finally {
    database.close();
  }
});

test("approval records are not visible or consumable by a different owner", async () => {
  const { database, env } = await createIsolatedDatabase();
  try {
    const service = await loadApprovalService();
    const now = Date.parse("2026-12-05T12:00:00.000Z");
    const approvalId = await service.createActionApproval(env, {
      ownerId: "owner-b", requesterId: "owner-b",
      action: "mcp.server.revoke", targetType: "mcp_server", targetId: "server-b",
      riskLevel: "destructive", environment: "other", now
    });
    assert.equal(await service.getUsableActionApproval(env, {
      ownerId: "owner-a", actorId: "owner-a", approverId: "owner-a", approvalId,
      action: "mcp.server.revoke", targetId: "server-b", now
    }), null);
    assert.equal(await service.consumeActionApproval(env, {
      ownerId: "owner-a", actorId: "owner-a", approverId: "owner-a", approvalId,
      action: "mcp.server.revoke", targetId: "server-b", now
    }), false);
    assert.equal(database.prepare("SELECT status FROM action_approvals WHERE id = ?").get(approvalId).status, "pending");
  } finally {
    database.close();
  }
});


test("shortcut update SQL itself enforces project ownership at the write boundary", async () => {
  const { database } = await createIsolatedDatabase();
  try {
    const api = await readFile(new URL("../src/api.ts", import.meta.url), "utf8");
    assert.ok(api.includes("WHERE id = ? AND project_id IN (SELECT id FROM projects WHERE owner_id = ?)"));
    database.prepare("INSERT INTO projects (id, owner_id, name) VALUES (?, ?, ?)").run("project-a", "owner-a", "A");
    database.prepare("INSERT INTO projects (id, owner_id, name) VALUES (?, ?, ?)").run("project-b", "owner-b", "B");
    database.prepare("INSERT INTO shortcuts (id, project_id, title, url) VALUES (?, ?, ?, ?)").run("shortcut-b", "project-b", "Owner B link", "https://example.com");
    const update = database.prepare("UPDATE shortcuts SET title = ? WHERE id = ? AND project_id IN (SELECT id FROM projects WHERE owner_id = ?)");
    const denied = update.run("Changed by A", "shortcut-b", "owner-a");
    assert.equal(Number(denied.changes), 0);
    assert.equal(database.prepare("SELECT title FROM shortcuts WHERE id = ?").get("shortcut-b").title, "Owner B link");
    const allowed = update.run("Changed by B", "shortcut-b", "owner-b");
    assert.equal(Number(allowed.changes), 1);
    assert.equal(database.prepare("SELECT title FROM shortcuts WHERE id = ?").get("shortcut-b").title, "Changed by B");
  } finally {
    database.close();
  }
});


async function loadRateLimitService() {
  const source = await readFile(new URL("../src/security/rate-limit.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 }
  }).outputText;
  return import("data:text/javascript;base64," + Buffer.from(compiled).toString("base64"));
}

test("mutation rate limits are isolated by owner and route class in migrated SQLite", async () => {
  const { database, env } = await createIsolatedDatabase();
  try {
    const { enforceApiRateLimit, classifyMutationRoute } = await loadRateLimitService();
    const now = Date.parse("2026-12-05T12:00:10.000Z");
    assert.deepEqual(classifyMutationRoute("/api/mcp/servers/server-a/credential"), { routeKey: "credential", limit: 8 });
    assert.deepEqual(classifyMutationRoute("/api/approvals"), { routeKey: "approval", limit: 20 });
    let lastOwnerA;
    for (let i = 0; i < 61; i++) lastOwnerA = await enforceApiRateLimit(env, "owner-a", "/api/tasks", now);
    assert.equal(lastOwnerA.allowed, false);
    assert.equal(lastOwnerA.limit, 60);
    const ownerB = await enforceApiRateLimit(env, "owner-b", "/api/tasks", now);
    assert.equal(ownerB.allowed, true);
    assert.equal(ownerB.remaining, 59);
    const rows = database.prepare("SELECT owner_id, request_count FROM api_rate_limit_buckets WHERE route_key = 'task' ORDER BY owner_id").all();
    assert.deepEqual(rows.map((row) => ({ ...row })), [
      { owner_id: "owner-a", request_count: 61 },
      { owner_id: "owner-b", request_count: 1 }
    ]);
  } finally {
    database.close();
  }
});
