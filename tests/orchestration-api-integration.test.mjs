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
  const names = (await readdir(directory)).filter((name) => /^\\d{4}_[a-z0-9_]+\\.sql$/.test(name)).sort();
  for (const name of names) database.exec(await readFile(new URL(name, directory), "utf8"));
  database.prepare("INSERT INTO tasks (id, owner_id, title) VALUES (?, ?, ?)").run("task-a", "owner-a", "Owner A task");
  database.prepare("INSERT INTO tasks (id, owner_id, title) VALUES (?, ?, ?)").run("task-b", "owner-b", "Owner B task");
  database.prepare("INSERT INTO orchestration_plans (id, owner_id, title, status, created_by) VALUES (?, ?, ?, 'draft', ?)").run("plan-b", "owner-b", "Owner B private plan", "owner-b");
  database.prepare("INSERT INTO orchestration_plan_steps (id, owner_id, plan_id, task_id, position) VALUES (?, ?, ?, ?, 0)").run("step-b", "owner-b", "plan-b", "task-b");
  database.prepare("INSERT INTO orchestration_events (id, owner_id, plan_id, actor_id, event_type) VALUES (?, ?, ?, ?, ?)").run("event-b", "owner-b", "plan-b", "owner-b", "private.event");
  return { database, env: { DB: new SQLiteD1(database) } };
}

const request = (url, method = "GET", body) => new Request(url, {
  method,
  headers: { "Content-Type": "application/json", Origin: new URL(url).origin },
  ...(body === undefined ? {} : { body: JSON.stringify(body) })
});

test("Orchestrator API enforces owner isolation for plans, task references, events, and status changes", async () => {
  const { database, env } = await setup();
  try {
    const { handleApi } = await loadHandleApi();
    const base = "https://command.example";
    const list = await handleApi(request(base + "/api/orchestration-plans"), env, "owner-a");
    assert.equal(list.status, 200);
    assert.deepEqual((await list.json()).plans, []);

    const foreignEvents = await handleApi(request(base + "/api/orchestration-plans/plan-b/events"), env, "owner-a");
    assert.equal(foreignEvents.status, 404);
    const foreignMutation = await handleApi(request(base + "/api/orchestration-plans/plan-b", "PATCH", { status: "cancelled" }), env, "owner-a");
    assert.equal(foreignMutation.status, 404);

    const foreignTaskPlan = await handleApi(request(base + "/api/orchestration-plans", "POST", {
      title: "Invalid cross-owner plan", task_ids: ["task-b"]
    }), env, "owner-a");
    assert.equal(foreignTaskPlan.status, 404);

    const created = await handleApi(request(base + "/api/orchestration-plans", "POST", {
      title: "Owner A plan", description: "A private plan", task_ids: ["task-a"]
    }), env, "owner-a");
    assert.equal(created.status, 201);
    const { plan } = await created.json();
    assert.equal(plan.owner_id, "owner-a");
    assert.equal(plan.status, "draft");

    const ready = await handleApi(request(base + "/api/orchestration-plans/" + plan.id, "PATCH", { status: "ready" }), env, "owner-a");
    assert.equal(ready.status, 200);
    assert.equal((await ready.json()).plan.status, "ready");

    const events = await handleApi(request(base + "/api/orchestration-plans/" + plan.id + "/events"), env, "owner-a");
    assert.equal(events.status, 200);
    assert.ok((await events.json()).events.some((event) => event.event_type === "orchestration.plan.created"));

    assert.equal(database.prepare("SELECT status FROM orchestration_plans WHERE id = 'plan-b'").get().status, "draft");
    assert.equal(database.prepare("SELECT COUNT(*) AS count FROM orchestration_events WHERE owner_id = 'owner-a' AND plan_id = 'plan-b'").get().count, 0);
    assert.equal(database.prepare("SELECT COUNT(*) AS count FROM orchestration_plans WHERE owner_id = 'owner-a'").get().count, 1);
  } finally {
    database.close();
  }
});
