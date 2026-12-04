import test from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";
import { readFile } from "node:fs/promises";

test("Task Engine schema provides owner-scoped tasks, dependencies, runs, and append-only events", async () => {
  const sql = await readFile(new URL("../migrations/0008_task_engine.sql", import.meta.url), "utf8");
  for (const table of ["tasks", "task_dependencies", "task_events", "task_runs"]) {
    assert.match(sql, new RegExp("CREATE TABLE IF NOT EXISTS " + table));
  }
  assert.match(sql, /tasks_workspace_owner_insert/);
  assert.match(sql, /task_dependencies_owner_insert/);
  assert.match(sql, /task_events_owner_insert/);
  assert.match(sql, /task_runs_owner_insert/);
  assert.match(sql, /task_runs_owner_update/);
  assert.match(sql, /task_events_no_update/);
  assert.match(sql, /task_events_no_delete/);
  assert.match(sql, /UNIQUE\(owner_id, idempotency_key\)/);
  assert.doesNotMatch(sql, /CREATE TRIGGER[^;]*(?:execute|dispatch)[\s\S]*?BEGIN/i);
});

test("Task Engine status policy permits safe progress and explicit reopen transitions only", async () => {
  let source = await readFile(new URL("../src/operations/task-service.ts", import.meta.url), "utf8");
  source = source.replace('import { ownsProject } from "../db";', "const ownsProject = async () => true;");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 }
  }).outputText;
  const service = await import("data:text/javascript;base64," + Buffer.from(compiled).toString("base64"));
  assert.equal(service.canTransitionTaskStatus("inbox", "ready"), true);
  assert.equal(service.canTransitionTaskStatus("ready", "in_progress"), true);
  assert.equal(service.canTransitionTaskStatus("in_progress", "blocked"), true);
  assert.equal(service.canTransitionTaskStatus("in_progress", "completed"), true);
  assert.equal(service.canTransitionTaskStatus("completed", "ready"), true);
  assert.equal(service.canTransitionTaskStatus("cancelled", "inbox"), true);
  assert.equal(service.canTransitionTaskStatus("completed", "in_progress"), false);
  assert.equal(service.canTransitionTaskStatus("cancelled", "completed"), false);
  assert.equal(service.canTransitionTaskStatus("inbox", "blocked"), false);
  assert.equal(service.TASK_STATUSES.size, 6);
  assert.equal(service.TASK_PRIORITIES.size, 4);
});

test("Task Engine service is owner-scoped and records auditable events without an execution trigger", async () => {
  const service = await readFile(new URL("../src/operations/task-service.ts", import.meta.url), "utf8");
  assert.match(service, /WHERE owner_id = \?/);
  assert.match(service, /task\.created/);
  assert.match(service, /task\.updated/);
  assert.match(service, /task\.dependency\.added/);
  assert.match(service, /task_dependency_cycle/);
  assert.match(service, /listTaskEvents/);
  assert.doesNotMatch(service, /fetch\(|dispatchAgent|executeTask|runWorkflow/);
});
