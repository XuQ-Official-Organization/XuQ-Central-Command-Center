import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { build } from "esbuild";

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

let handleApiPromise;
async function loadHandleApi() {
  if (!handleApiPromise) {
    handleApiPromise = (async () => {
      const result = await build({
        entryPoints: [new URL("../src/api.ts", import.meta.url).pathname],
        bundle: true, platform: "node", format: "esm", target: "node22",
        write: false, logLevel: "silent"
      });
      return import("data:text/javascript;base64," + Buffer.from(result.outputFiles[0].text).toString("base64"));
    })();
  }
  return handleApiPromise;
}

async function setup() {
  const database = new DatabaseSync(":memory:");
  database.exec("PRAGMA foreign_keys = ON");
  const directory = new URL("../migrations/", import.meta.url);
  const names = (await readdir(directory)).filter((name) => /^\d{4}_[a-z0-9_]+\.sql$/.test(name)).sort();
  for (const name of names) database.exec(await readFile(new URL(name, directory), "utf8"));
  database.prepare("INSERT INTO projects (id, owner_id, name) VALUES (?, ?, ?)").run("project-b", "owner-b", "Owner B");
  database.prepare("INSERT INTO tasks (id, owner_id, workspace_id, title, status, priority) VALUES (?, ?, ?, ?, 'ready', 'normal')")
    .run("task-b", "owner-b", "project-b", "Owner B private task");
  database.prepare("INSERT INTO task_runs (id, owner_id, task_id, execution_mode, status, idempotency_key) VALUES (?, ?, ?, 'manual', 'queued', ?)")
    .run("run-b", "owner-b", "task-b", "run-b-key");
  database.prepare("INSERT INTO shortcuts (id, project_id, title, url) VALUES (?, ?, ?, ?)")
    .run("shortcut-b", "project-b", "Owner B private shortcut", "https://example.com");
  return { database, env: { DB: new SQLiteD1(database) } };
}

const jsonRequest = (url, method, body, includeOrigin = true) => new Request(url, {
  method,
  headers: {
    "Content-Type": "application/json",
    ...(includeOrigin ? { Origin: new URL(url).origin } : {})
  },
  body: JSON.stringify(body)
});

test("authenticated task routes enforce tenant isolation on reads and writes", async () => {
  const { database, env } = await setup();
  try {
    const { handleApi } = await loadHandleApi();
    const url = "https://command.example/api/tasks";
    const ownerARead = await handleApi(new Request(url), env, "owner-a");
    assert.equal(ownerARead.status, 200);
    assert.deepEqual((await ownerARead.json()).tasks, []);
    const ownerBRead = await handleApi(new Request(url), env, "owner-b");
    assert.equal(ownerBRead.status, 200);
    assert.deepEqual((await ownerBRead.json()).tasks.map((task) => task.id), ["task-b"]);

    const taskPatch = await handleApi(jsonRequest("https://command.example/api/tasks/task-b", "PATCH", { title: "Owner A changed this" }), env, "owner-a");
    assert.equal(taskPatch.status, 404);
    assert.equal(database.prepare("SELECT title FROM tasks WHERE id = 'task-b'").get().title, "Owner B private task");

    const runPatch = await handleApi(jsonRequest("https://command.example/api/task-runs/run-b", "PATCH", { status: "cancelled" }), env, "owner-a");
    assert.equal(runPatch.status, 404);
    assert.equal(database.prepare("SELECT status FROM task_runs WHERE id = 'run-b'").get().status, "queued");
  } finally {
    database.close();
  }
});

test("shortcut PATCH route denies cross-owner mutation without changing the target", async () => {
  const { database, env } = await setup();
  try {
    const { handleApi } = await loadHandleApi();
    const response = await handleApi(
      jsonRequest("https://command.example/api/shortcuts/shortcut-b", "PATCH", { title: "Owner A changed this" }),
      env, "owner-a"
    );
    assert.equal(response.status, 404);
    assert.equal(database.prepare("SELECT title FROM shortcuts WHERE id = 'shortcut-b'").get().title, "Owner B private shortcut");
  } finally {
    database.close();
  }
});

test("state-changing API requests without a same-origin JSON Origin are rejected before owner initialization or writes", async () => {
  const { database, env } = await setup();
  try {
    const { handleApi } = await loadHandleApi();
    const response = await handleApi(
      jsonRequest("https://command.example/api/tasks", "POST", { title: "Should not exist" }, false),
      env, "owner-a"
    );
    assert.equal(response.status, 403);
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM projects WHERE owner_id = 'owner-a'").get().total, 0);
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM tasks WHERE owner_id = 'owner-a'").get().total, 0);
  } finally {
    database.close();
  }
});


test("workspace deletion route consumes only an approved exact-target owner approval", async () => {
  const { database, env } = await setup();
  try {
    const { handleApi } = await loadHandleApi();
    const base = "https://command.example";
    const projectsResponse = await handleApi(new Request(base + "/api/projects"), env, "owner-a");
    assert.equal(projectsResponse.status, 200);
    const projects = (await projectsResponse.json()).projects;
    const target = projects.find((project) => project.name === "StickX");
    assert.ok(target, "seeded owner workspace target should exist");

    const createApproval = async (targetId) => {
      const response = await handleApi(jsonRequest(base + "/api/approvals", "POST", {
        action: "workspace.project.delete", target_type: "project", target_id: targetId,
        risk_level: "destructive", environment: "development",
        justification: "Isolated route integration test"
      }), env, "owner-a");
      assert.equal(response.status, 201);
      return (await response.json()).id;
    };
    const approve = async (id) => {
      const response = await handleApi(jsonRequest(base + "/api/approvals/" + id + "/decision", "POST", {
        decision: "approved", reason: "Approved by the authenticated owner in isolated test"
      }), env, "owner-a");
      assert.equal(response.status, 200);
    };

    const wrongTargetApproval = await createApproval("different-project");
    await approve(wrongTargetApproval);
    const denied = await handleApi(jsonRequest(base + "/api/projects/" + target.id, "DELETE", {
      approval_id: wrongTargetApproval
    }), env, "owner-a");
    assert.equal(denied.status, 403);
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM projects WHERE id = ? AND owner_id = 'owner-a'").get(target.id).total, 1);
    assert.equal(database.prepare("SELECT status FROM action_approvals WHERE id = ?").get(wrongTargetApproval).status, "approved");

    const exactApproval = await createApproval(target.id);
    await approve(exactApproval);
    const deleted = await handleApi(jsonRequest(base + "/api/projects/" + target.id, "DELETE", {
      approval_id: exactApproval
    }), env, "owner-a");
    assert.equal(deleted.status, 200);
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM projects WHERE id = ? AND owner_id = 'owner-a'").get(target.id).total, 0);
    assert.equal(database.prepare("SELECT status FROM action_approvals WHERE id = ?").get(exactApproval).status, "consumed");
  } finally {
    database.close();
  }
});
