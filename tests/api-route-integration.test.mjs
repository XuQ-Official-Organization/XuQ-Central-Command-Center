import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { generateKeyPairSync } from "node:crypto";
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


test("MCP server revocation route requires exact-target approval before changing server or credentials", async () => {
  const { database, env } = await setup();
  try {
    const { handleApi } = await loadHandleApi();
    database.prepare(
      "INSERT INTO mcp_servers (id, owner_id, name, transport, endpoint_url, trust_level, health_status, status, created_by) VALUES (?, ?, ?, 'streamable_http', ?, 'reviewed', 'healthy', 'configured', ?)"
    ).run("server-a", "owner-a", "Owner A MCP", "https://mcp.example.com/api", "owner-a");
    database.prepare(
      "INSERT INTO mcp_server_credentials (id, owner_id, server_id, ciphertext_b64, iv_b64, algorithm, key_version) VALUES (?, ?, ?, ?, ?, 'AES-256-GCM', 1)"
    ).run("credential-a", "owner-a", "server-a", "A".repeat(24), "B".repeat(16));
    const base = "https://command.example";
    const createApproval = async (targetId) => {
      const response = await handleApi(jsonRequest(base + "/api/approvals", "POST", {
        action: "mcp.server.revoke", target_type: "mcp_server", target_id: targetId,
        risk_level: "destructive", environment: "other", justification: "MCP revocation route test"
      }), env, "owner-a");
      assert.equal(response.status, 201);
      return (await response.json()).id;
    };
    const approve = async (id) => {
      const response = await handleApi(jsonRequest(base + "/api/approvals/" + id + "/decision", "POST", { decision: "approved" }), env, "owner-a");
      assert.equal(response.status, 200);
    };

    const mismatched = await createApproval("another-server");
    await approve(mismatched);
    const denied = await handleApi(jsonRequest(base + "/api/mcp/servers/server-a/revoke", "POST", { approval_id: mismatched }), env, "owner-a");
    assert.equal(denied.status, 403);
    assert.equal(database.prepare("SELECT status FROM mcp_servers WHERE id = 'server-a'").get().status, "configured");
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM mcp_server_credentials WHERE server_id = 'server-a'").get().total, 1);
    assert.equal(database.prepare("SELECT status FROM action_approvals WHERE id = ?").get(mismatched).status, "approved");

    const exact = await createApproval("server-a");
    await approve(exact);
    const revoked = await handleApi(jsonRequest(base + "/api/mcp/servers/server-a/revoke", "POST", { approval_id: exact }), env, "owner-a");
    assert.equal(revoked.status, 200);
    assert.deepEqual(await revoked.json(), { revoked: true, execution_enabled: false });
    assert.equal(database.prepare("SELECT status FROM mcp_servers WHERE id = 'server-a'").get().status, "revoked");
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM mcp_server_credentials WHERE server_id = 'server-a'").get().total, 0);
    assert.equal(database.prepare("SELECT status FROM action_approvals WHERE id = ?").get(exact).status, "consumed");
  } finally {
    database.close();
  }
});


test("MCP credential storage route requires exact-target approval and persists ciphertext only", async () => {
  const { database, env } = await setup();
  try {
    const { handleApi } = await loadHandleApi();
    env.PROVIDER_CREDENTIAL_ENCRYPTION_KEY = Buffer.alloc(32, 19).toString("base64url");
    database.prepare(
      "INSERT INTO mcp_servers (id, owner_id, name, transport, endpoint_url, trust_level, health_status, status, created_by) VALUES (?, ?, ?, 'streamable_http', ?, 'unreviewed', 'unverified', 'configured', ?)"
    ).run("server-secret", "owner-a", "Credential test server", "https://mcp.example.com/credential-test", "owner-a");
    const base = "https://command.example";
    const createApproval = async (targetId) => {
      const response = await handleApi(jsonRequest(base + "/api/approvals", "POST", {
        action: "mcp.credential.store", target_type: "mcp_server", target_id: targetId,
        risk_level: "sensitive", environment: "other", justification: "Credential storage integration test"
      }), env, "owner-a");
      assert.equal(response.status, 201);
      return (await response.json()).id;
    };
    const approve = async (id) => {
      const response = await handleApi(jsonRequest(base + "/api/approvals/" + id + "/decision", "POST", { decision: "approved" }), env, "owner-a");
      assert.equal(response.status, 200);
    };
    const plaintext = "test-only-secret-credential-never-persist-plaintext";
    const wrong = await createApproval("different-server");
    await approve(wrong);
    const denied = await handleApi(jsonRequest(base + "/api/mcp/servers/server-secret/credential", "PUT", {
      credential: plaintext, approval_id: wrong
    }), env, "owner-a");
    assert.equal(denied.status, 403);
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM mcp_server_credentials WHERE server_id = 'server-secret'").get().total, 0);
    assert.equal(database.prepare("SELECT status FROM action_approvals WHERE id = ?").get(wrong).status, "approved");

    const exact = await createApproval("server-secret");
    await approve(exact);
    const stored = await handleApi(jsonRequest(base + "/api/mcp/servers/server-secret/credential", "PUT", {
      credential: plaintext, approval_id: exact
    }), env, "owner-a");
    assert.equal(stored.status, 200);
    assert.deepEqual(await stored.json(), { credential_stored: true, execution_enabled: false });
    const row = database.prepare("SELECT ciphertext_b64, iv_b64, algorithm, key_version FROM mcp_server_credentials WHERE server_id = 'server-secret'").get();
    assert.ok(row.ciphertext_b64);
    assert.notEqual(row.ciphertext_b64, plaintext);
    assert.equal(row.algorithm, "AES-256-GCM");
    assert.equal(row.key_version, 1);
    assert.equal(database.prepare("SELECT execution_enabled FROM mcp_servers WHERE id = 'server-secret'").get().execution_enabled, 0);
    assert.equal(database.prepare("SELECT status FROM action_approvals WHERE id = ?").get(exact).status, "consumed");
    const eventDetails = database.prepare("SELECT details_json FROM mcp_events WHERE server_id = 'server-secret' ORDER BY created_at DESC LIMIT 1").get();
    assert.doesNotMatch(eventDetails.details_json, new RegExp(plaintext));
  } finally {
    database.close();
  }
});


test("AI provider credential storage route requires exact-target approval and encrypts credentials", async () => {
  const { database, env } = await setup();
  try {
    const { handleApi } = await loadHandleApi();
    env.PROVIDER_CREDENTIAL_ENCRYPTION_KEY = Buffer.alloc(32, 23).toString("base64url");
    database.prepare(
      "INSERT INTO ai_provider_connections (id, owner_id, provider_key, display_name, account_label, status, created_by) VALUES (?, ?, 'openai', ?, ?, 'connected', ?)"
    ).run("ai-connection-a", "owner-a", "Owner A OpenAI", "isolated-test", "owner-a");
    const base = "https://command.example";
    const createApproval = async (targetId) => {
      const response = await handleApi(jsonRequest(base + "/api/approvals", "POST", {
        action: "ai_provider.credential.store", target_type: "ai_provider_connection", target_id: targetId,
        risk_level: "sensitive", environment: "other", justification: "AI provider credential integration test"
      }), env, "owner-a");
      assert.equal(response.status, 201);
      return (await response.json()).id;
    };
    const approve = async (id) => {
      const response = await handleApi(jsonRequest(base + "/api/approvals/" + id + "/decision", "POST", { decision: "approved" }), env, "owner-a");
      assert.equal(response.status, 200);
    };
    const plaintext = "test-only-ai-provider-key-never-persist-plaintext";
    const wrong = await createApproval("other-ai-connection");
    await approve(wrong);
    const denied = await handleApi(jsonRequest(base + "/api/ai-provider-connections/ai-connection-a/credential", "PUT", {
      credential: plaintext, approval_id: wrong
    }), env, "owner-a");
    assert.equal(denied.status, 403);
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM ai_provider_credentials WHERE connection_id = 'ai-connection-a'").get().total, 0);
    assert.equal(database.prepare("SELECT status FROM action_approvals WHERE id = ?").get(wrong).status, "approved");

    const exact = await createApproval("ai-connection-a");
    await approve(exact);
    const stored = await handleApi(jsonRequest(base + "/api/ai-provider-connections/ai-connection-a/credential", "PUT", {
      credential: plaintext, approval_id: exact
    }), env, "owner-a");
    assert.equal(stored.status, 200);
    assert.deepEqual(await stored.json(), { credential_stored: true, execution_enabled: false });
    const row = database.prepare("SELECT ciphertext_b64, iv_b64, algorithm, key_version FROM ai_provider_credentials WHERE connection_id = 'ai-connection-a'").get();
    assert.ok(row.ciphertext_b64);
    assert.notEqual(row.ciphertext_b64, plaintext);
    assert.equal(row.algorithm, "AES-256-GCM");
    assert.equal(row.key_version, 1);
    assert.ok(database.prepare("SELECT credential_ref FROM ai_provider_connections WHERE id = 'ai-connection-a'").get().credential_ref);
    assert.equal(database.prepare("SELECT execution_enabled FROM ai_provider_connections WHERE id = 'ai-connection-a'").get().execution_enabled, 0);
    assert.equal(database.prepare("SELECT paid_ai_enabled FROM ai_provider_policy WHERE owner_id = 'owner-a'").get()?.paid_ai_enabled ?? 0, 0);
    assert.equal(database.prepare("SELECT status FROM action_approvals WHERE id = ?").get(exact).status, "consumed");
    const eventDetails = database.prepare("SELECT details_json FROM ai_provider_events WHERE connection_id = 'ai-connection-a' ORDER BY created_at DESC LIMIT 1").get();
    assert.doesNotMatch(eventDetails.details_json, new RegExp(plaintext));
  } finally {
    database.close();
  }
});


test("AI provider credential revocation route requires exact-target approval and removes only the owner's credential", async () => {
  const { database, env } = await setup();
  try {
    const { handleApi } = await loadHandleApi();
    database.prepare(
      "INSERT INTO ai_provider_connections (id, owner_id, provider_key, display_name, account_label, status, created_by) VALUES (?, ?, 'openai', ?, ?, 'connected', ?)"
    ).run("ai-connection-revoke", "owner-a", "Owner A provider", "revoke-test", "owner-a");
    database.prepare(
      "INSERT INTO ai_provider_credentials (id, owner_id, connection_id, ciphertext_b64, iv_b64, algorithm, key_version) VALUES (?, ?, ?, ?, ?, 'AES-256-GCM', 1)"
    ).run("ai-credential-revoke", "owner-a", "ai-connection-revoke", "A".repeat(24), "B".repeat(16));
    database.prepare("UPDATE ai_provider_connections SET credential_ref = ? WHERE id = ? AND owner_id = ?")
      .run("ai-credential-revoke", "ai-connection-revoke", "owner-a");
    const base = "https://command.example";
    const createApproval = async (targetId) => {
      const response = await handleApi(jsonRequest(base + "/api/approvals", "POST", {
        action: "ai_provider.credential.revoke", target_type: "ai_provider_connection", target_id: targetId,
        risk_level: "sensitive", environment: "other", justification: "AI provider credential revocation test"
      }), env, "owner-a");
      assert.equal(response.status, 201);
      return (await response.json()).id;
    };
    const approve = async (id) => {
      const response = await handleApi(jsonRequest(base + "/api/approvals/" + id + "/decision", "POST", { decision: "approved" }), env, "owner-a");
      assert.equal(response.status, 200);
    };
    const wrong = await createApproval("different-ai-connection");
    await approve(wrong);
    const denied = await handleApi(jsonRequest(base + "/api/ai-provider-connections/ai-connection-revoke/credential", "DELETE", {
      approval_id: wrong
    }), env, "owner-a");
    assert.equal(denied.status, 403);
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM ai_provider_credentials WHERE connection_id = 'ai-connection-revoke'").get().total, 1);

    const exact = await createApproval("ai-connection-revoke");
    await approve(exact);
    const revoked = await handleApi(jsonRequest(base + "/api/ai-provider-connections/ai-connection-revoke/credential", "DELETE", {
      approval_id: exact
    }), env, "owner-a");
    assert.equal(revoked.status, 200);
    assert.deepEqual(await revoked.json(), { credential_revoked: true, execution_enabled: false });
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM ai_provider_credentials WHERE connection_id = 'ai-connection-revoke'").get().total, 0);
    assert.equal(database.prepare("SELECT credential_ref FROM ai_provider_connections WHERE id = 'ai-connection-revoke'").get().credential_ref, null);
    assert.equal(database.prepare("SELECT execution_enabled FROM ai_provider_connections WHERE id = 'ai-connection-revoke'").get().execution_enabled, 0);
    assert.equal(database.prepare("SELECT status FROM action_approvals WHERE id = ?").get(exact).status, "consumed");
  } finally {
    database.close();
  }
});

test("project routes enforce tenant isolation on list, update, delete, and parent assignment", async () => {
  const { database, env } = await setup();
  try {
    const { handleApi } = await loadHandleApi();
    const base = "https://command.example";

    const ownerAProjects = await handleApi(new Request(base + "/api/projects"), env, "owner-a");
    assert.equal(ownerAProjects.status, 200);
    const ownerAIds = (await ownerAProjects.json()).projects.map((project) => project.id);
    assert.ok(!ownerAIds.includes("project-b"), "owner A must not list owner B's project");

    const patch = await handleApi(
      jsonRequest(base + "/api/projects/project-b", "PATCH", { name: "Owner A takeover" }),
      env, "owner-a"
    );
    assert.equal(patch.status, 404);
    assert.equal(database.prepare("SELECT name FROM projects WHERE id = 'project-b'").get().name, "Owner B");

    const remove = await handleApi(
      jsonRequest(base + "/api/projects/project-b", "DELETE", { approval_id: "not-a-real-approval" }),
      env, "owner-a"
    );
    assert.equal(remove.status, 404);
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM projects WHERE id = 'project-b' AND owner_id = 'owner-b'").get().total, 1);

    const ownProjectId = ownerAIds[0];
    assert.ok(ownProjectId, "owner A starter project should exist");
    const reparent = await handleApi(
      jsonRequest(base + "/api/projects/" + ownProjectId, "PATCH", { parent_id: "project-b" }),
      env, "owner-a"
    );
    assert.equal(reparent.status, 400);
    assert.equal(database.prepare("SELECT parent_id FROM projects WHERE id = ? AND owner_id = 'owner-a'").get(ownProjectId).parent_id, null);
    assert.equal(database.prepare("SELECT name FROM projects WHERE id = 'project-b'").get().name, "Owner B");
  } finally {
    database.close();
  }
});

test("Knowledge routes enforce tenant isolation for documents, versions, events, and updates", async () => {
  const { database, env } = await setup();
  try {
    database.prepare(
      "INSERT INTO knowledge_documents (id, owner_id, title, description, content, source_type, status, tags_json, current_version) VALUES (?, ?, ?, ?, ?, 'note', 'draft', '[]', 1)"
    ).run("knowledge-b", "owner-b", "Owner B confidential notes", "Private description", "Private knowledge content");
    database.prepare(
      "INSERT INTO knowledge_versions (id, owner_id, document_id, version_number, title, description, content, source_type, created_by) VALUES (?, ?, ?, 1, ?, ?, ?, 'note', ?)"
    ).run("knowledge-version-b", "owner-b", "knowledge-b", "Owner B confidential notes", "Private description", "Private knowledge content", "owner-b");
    database.prepare(
      "INSERT INTO knowledge_events (id, owner_id, document_id, actor_id, event_type, details_json) VALUES (?, ?, ?, ?, ?, ?)"
    ).run("knowledge-event-b", "owner-b", "knowledge-b", "owner-b", "knowledge.created", "{}");

    const { handleApi } = await loadHandleApi();
    const base = "https://command.example";
    const ownerAList = await handleApi(new Request(base + "/api/knowledge"), env, "owner-a");
    assert.equal(ownerAList.status, 200);
    assert.deepEqual((await ownerAList.json()).documents, []);

    const ownerBList = await handleApi(new Request(base + "/api/knowledge"), env, "owner-b");
    assert.equal(ownerBList.status, 200);
    assert.deepEqual((await ownerBList.json()).documents.map((document) => document.id), ["knowledge-b"]);

    for (const suffix of ["", "/versions", "/events"]) {
      const response = await handleApi(new Request(base + "/api/knowledge/knowledge-b" + suffix), env, "owner-a");
      assert.equal(response.status, 404, "cross-owner read must be hidden for " + suffix);
    }

    const update = await handleApi(
      jsonRequest(base + "/api/knowledge/knowledge-b", "PATCH", { title: "Owner A takeover" }),
      env, "owner-a"
    );
    assert.equal(update.status, 404);
    assert.equal(database.prepare("SELECT title FROM knowledge_documents WHERE id = 'knowledge-b'").get().title, "Owner B confidential notes");
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM knowledge_versions WHERE document_id = 'knowledge-b'").get().total, 1);
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM knowledge_events WHERE document_id = 'knowledge-b'").get().total, 1);
  } finally {
    database.close();
  }
});

test("Analytics snapshot routes return only the authenticated owner's immutable snapshots", async () => {
  const { database, env } = await setup();
  try {
    const ownerBMetrics = JSON.stringify({ generatedAt: "2026-01-01T00:00:00.000Z", totals: { tasks: 7 } });
    database.prepare("INSERT INTO analytics_snapshots (id, owner_id, metrics_json) VALUES (?, ?, ?)")
      .run("analytics-snapshot-b", "owner-b", ownerBMetrics);

    const { handleApi } = await loadHandleApi();
    const base = "https://command.example";
    const ownerARead = await handleApi(new Request(base + "/api/analytics/snapshots"), env, "owner-a");
    assert.equal(ownerARead.status, 200);
    assert.deepEqual((await ownerARead.json()).snapshots, []);

    const ownerBRead = await handleApi(new Request(base + "/api/analytics/snapshots"), env, "owner-b");
    assert.equal(ownerBRead.status, 200);
    const snapshots = (await ownerBRead.json()).snapshots;
    assert.deepEqual(snapshots.map((snapshot) => snapshot.id), ["analytics-snapshot-b"]);
    assert.equal(snapshots[0].metrics.totals.tasks, 7);

    const created = await handleApi(
      jsonRequest(base + "/api/analytics/snapshots", "POST", {}),
      env, "owner-a"
    );
    assert.equal(created.status, 201);
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM analytics_snapshots WHERE owner_id = 'owner-a'").get().total, 1);
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM analytics_snapshots WHERE owner_id = 'owner-b'").get().total, 1);
    assert.throws(() => database.prepare("DELETE FROM analytics_snapshots WHERE id = 'analytics-snapshot-b'").run(), /append-only/);
  } finally {
    database.close();
  }
});

test("Monitoring incident routes enforce tenant isolation for incidents, events, and status changes", async () => {
  const { database, env } = await setup();
  try {
    database.prepare(
      "INSERT INTO monitoring_incidents (id, owner_id, issue_code, severity, status, summary) VALUES (?, ?, ?, 'warning', 'open', ?)"
    ).run("incident-b", "owner-b", "owner-b.test.signal", "Owner B private incident");
    database.prepare(
      "INSERT INTO monitoring_incident_events (id, owner_id, incident_id, actor_id, event_type, details_json) VALUES (?, ?, ?, ?, ?, ?)"
    ).run("incident-event-b", "owner-b", "incident-b", "owner-b", "monitoring.incident.observed", "{}");

    const { handleApi } = await loadHandleApi();
    const base = "https://command.example";
    const ownerAList = await handleApi(new Request(base + "/api/monitoring/incidents"), env, "owner-a");
    assert.equal(ownerAList.status, 200);
    assert.deepEqual((await ownerAList.json()).incidents, []);

    const ownerBList = await handleApi(new Request(base + "/api/monitoring/incidents"), env, "owner-b");
    assert.equal(ownerBList.status, 200);
    assert.deepEqual((await ownerBList.json()).incidents.map((incident) => incident.id), ["incident-b"]);

    const events = await handleApi(new Request(base + "/api/monitoring/incidents/incident-b/events"), env, "owner-a");
    assert.equal(events.status, 404);

    const update = await handleApi(
      jsonRequest(base + "/api/monitoring/incidents/incident-b", "PATCH", { status: "acknowledged" }),
      env, "owner-a"
    );
    assert.equal(update.status, 404);
    assert.equal(database.prepare("SELECT status FROM monitoring_incidents WHERE id = 'incident-b'").get().status, "open");
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM monitoring_incident_events WHERE incident_id = 'incident-b'").get().total, 1);
  } finally {
    database.close();
  }
});

test("Messenger routes enforce tenant isolation for conversations, messages, events, and mutations", async () => {
  const { database, env } = await setup();
  try {
    database.prepare(
      "INSERT INTO conversations (id, owner_id, title, status, created_by) VALUES (?, ?, ?, 'active', ?)"
    ).run("conversation-b", "owner-b", "Owner B private conversation", "owner-b");
    database.prepare(
      "INSERT INTO conversation_participants (id, owner_id, conversation_id, participant_type, participant_id, participant_role) VALUES (?, ?, ?, 'owner', ?, 'owner')"
    ).run("participant-b", "owner-b", "conversation-b", "owner-b");
    database.prepare(
      "INSERT INTO messages (id, owner_id, conversation_id, sender_type, sender_id, body) VALUES (?, ?, ?, 'owner', ?, ?)"
    ).run("message-b", "owner-b", "conversation-b", "owner-b", "Owner B private message");
    database.prepare(
      "INSERT INTO conversation_events (id, owner_id, conversation_id, actor_id, event_type, details_json) VALUES (?, ?, ?, ?, ?, ?)"
    ).run("conversation-event-b", "owner-b", "conversation-b", "owner-b", "messenger.test.event", "{}");

    const { handleApi } = await loadHandleApi();
    const base = "https://command.example";
    const ownerAList = await handleApi(new Request(base + "/api/conversations"), env, "owner-a");
    assert.equal(ownerAList.status, 200);
    assert.deepEqual((await ownerAList.json()).conversations, []);

    const ownerBList = await handleApi(new Request(base + "/api/conversations"), env, "owner-b");
    assert.equal(ownerBList.status, 200);
    assert.deepEqual((await ownerBList.json()).conversations.map((conversation) => conversation.id), ["conversation-b"]);

    for (const suffix of ["/messages", "/events"]) {
      const response = await handleApi(new Request(base + "/api/conversations/conversation-b" + suffix), env, "owner-a");
      assert.equal(response.status, 404, "cross-owner read must be hidden for " + suffix);
    }

    const send = await handleApi(
      jsonRequest(base + "/api/conversations/conversation-b/messages", "POST", { body: "Owner A must not post here" }),
      env, "owner-a"
    );
    assert.equal(send.status, 400);
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM messages WHERE conversation_id = 'conversation-b'").get().total, 1);

    const markRead = await handleApi(
      jsonRequest(base + "/api/conversations/conversation-b/read", "POST", {}),
      env, "owner-a"
    );
    assert.equal(markRead.status, 404);

    const update = await handleApi(
      jsonRequest(base + "/api/conversations/conversation-b", "PATCH", { status: "archived" }),
      env, "owner-a"
    );
    assert.equal(update.status, 404);
    assert.equal(database.prepare("SELECT status FROM conversations WHERE id = 'conversation-b'").get().status, "active");
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM conversation_events WHERE conversation_id = 'conversation-b'").get().total, 2);
    assert.equal(database.prepare("SELECT body FROM messages WHERE id = 'message-b'").get().body, "Owner B private message");
    assert.equal(database.prepare("SELECT last_read_at FROM conversation_participants WHERE id = 'participant-b'").get().last_read_at, null);
  } finally {
    database.close();
  }
});

test("Command Center provider connections, resource inventory, sync state, and audit reads are tenant-isolated and redacted", async () => {
  const { database, env } = await setup();
  try {
    database.prepare(
      "INSERT INTO provider_connections (id, owner_id, provider_key, display_name, external_account_id, status, scopes_json) VALUES (?, ?, 'cloudflare', ?, ?, 'connected', '[\"workers.read\"]')"
    ).run("provider-connection-b", "owner-b", "Owner B Cloudflare", "account-b");
    database.prepare(
      "INSERT INTO resource_inventory (id, owner_id, connection_id, provider_key, resource_type, external_resource_id, display_name, description, canonical_url, metadata_json) VALUES (?, ?, ?, 'cloudflare', 'worker', ?, ?, ?, ?, ?)"
    ).run("resource-b", "owner-b", "provider-connection-b", "worker-b", "Owner B private Worker", "Private description", "https://example.com/worker-b", JSON.stringify({ login: "owner-b", secret_token: "must-not-leak" }));
    database.prepare(
      "INSERT INTO provider_sync_state (id, owner_id, connection_id, resource_type, status, last_error_code) VALUES (?, ?, ?, 'worker', 'succeeded', NULL)"
    ).run("sync-b", "owner-b", "provider-connection-b");
    database.prepare(
      "INSERT INTO audit_events (id, owner_id, actor_id, action, target_type, target_id, provider_key, result, details_json) VALUES (?, ?, ?, ?, ?, ?, ?, 'succeeded', ?)"
    ).run("audit-b", "owner-b", "owner-b", "provider.resource.discover", "provider_connection", "provider-connection-b", "cloudflare", JSON.stringify({ secret_token: "must-not-leak" }));

    const { handleApi } = await loadHandleApi();
    const base = "https://command.example";
    const routes = [
      ["/api/provider-connections", "connections"],
      ["/api/resources", "resources"],
      ["/api/provider-sync-state", "sync"],
      ["/api/audit-events", "events"]
    ];
    for (const [route, key] of routes) {
      const ownerA = await handleApi(new Request(base + route), env, "owner-a");
      assert.equal(ownerA.status, 200);
      assert.deepEqual((await ownerA.json())[key], [], "owner A must not read owner B's " + key);
      const ownerB = await handleApi(new Request(base + route), env, "owner-b");
      assert.equal(ownerB.status, 200);
      const ownerBPayload = await ownerB.json();
      assert.equal(ownerBPayload[key].length, 1, "owner B must read its own " + key);
      if (key === "connections") assert.doesNotMatch(JSON.stringify(ownerBPayload), /credential_ref|secret-ref/);
    }

    const resourceResponse = await handleApi(new Request(base + "/api/resources"), env, "owner-b");
    const resource = (await resourceResponse.json()).resources[0];
    assert.equal(resource.id, "resource-b");
    assert.equal(resource.metadata.login, "owner-b");
    assert.doesNotMatch(JSON.stringify(resource), /must-not-leak|secret_token/);

    const auditResponse = await handleApi(new Request(base + "/api/audit-events"), env, "owner-b");
    assert.doesNotMatch(JSON.stringify(await auditResponse.json()), /details_json|must-not-leak|secret_token/);
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM provider_connections WHERE id = 'provider-connection-b' AND owner_id = 'owner-b'").get().total, 1);
  } finally {
    database.close();
  }
});

test("Administration routes isolate profiles, preferences, notifications, memberships, and audit events by owner", async () => {
  const { database, env } = await setup();
  try {
    database.prepare(
      "INSERT INTO admin_account_profiles (owner_id, organization_display_name, contact_label, timezone) VALUES (?, ?, ?, ?)"
    ).run("owner-b", "Owner B Organization", "Owner B Contact", "Asia/Manila");
    database.prepare(
      "INSERT INTO admin_preferences (owner_id, theme, density, date_format, default_landing_view) VALUES (?, 'dark', 'compact', 'DD/MM/YYYY', 'favorites')"
    ).run("owner-b");
    database.prepare(
      "INSERT INTO admin_notification_preferences (owner_id, in_app_tasks, in_app_approvals, in_app_security, in_app_automation) VALUES (?, 0, 1, 0, 1)"
    ).run("owner-b");
    database.prepare(
      "INSERT INTO admin_memberships (owner_id, subject_id, role, status, created_by) VALUES (?, ?, 'owner', 'active', ?)"
    ).run("owner-b", "owner-b", "owner-b");
    database.prepare(
      "INSERT INTO admin_audit_events (id, owner_id, actor_id, event_type, target_type, target_id, details_json) VALUES (?, ?, ?, ?, ?, ?, ?)"
    ).run("admin-event-b", "owner-b", "owner-b", "admin.test.private", "account", "owner-b", JSON.stringify({ private: true }));

    const { handleApi } = await loadHandleApi();
    const base = "https://command.example";
    const ownerAResponse = await handleApi(new Request(base + "/api/admin"), env, "owner-a");
    assert.equal(ownerAResponse.status, 200);
    const ownerA = await ownerAResponse.json();
    assert.equal(ownerA.profile.organization_display_name, "XûQ");
    assert.deepEqual(ownerA.members.map((member) => member.subject_id), ["owner-a"]);
    assert.deepEqual(ownerA.events, []);
    assert.doesNotMatch(JSON.stringify(ownerA), /Owner B Organization|Owner B Contact|admin-event-b/);

    const profileUpdate = await handleApi(
      jsonRequest(base + "/api/admin/profile", "PATCH", {
        organization_display_name: "Owner A Organization", contact_label: "Owner A Contact", timezone: "Asia/Manila"
      }), env, "owner-a"
    );
    assert.equal(profileUpdate.status, 200);
    const preferenceUpdate = await handleApi(
      jsonRequest(base + "/api/admin/preferences", "PATCH", {
        theme: "light", density: "comfortable", date_format: "MM/DD/YYYY", default_landing_view: "recent"
      }), env, "owner-a"
    );
    assert.equal(preferenceUpdate.status, 200);
    const notificationUpdate = await handleApi(
      jsonRequest(base + "/api/admin/notifications", "PATCH", {
        tasks: false, approvals: false, security: true, automation: false
      }), env, "owner-a"
    );
    assert.equal(notificationUpdate.status, 200);

    const ownerBResponse = await handleApi(new Request(base + "/api/admin"), env, "owner-b");
    assert.equal(ownerBResponse.status, 200);
    const ownerB = await ownerBResponse.json();
    assert.equal(ownerB.profile.organization_display_name, "Owner B Organization");
    assert.equal(ownerB.profile.contact_label, "Owner B Contact");
    assert.equal(ownerB.preferences.theme, "dark");
    assert.equal(ownerB.preferences.default_landing_view, "favorites");
    assert.equal(ownerB.notifications.in_app_tasks, 0);
    assert.deepEqual(ownerB.members.map((member) => member.subject_id), ["owner-b"]);
    assert.equal(ownerB.events.length, 1);
    assert.equal(ownerB.events[0].id, "admin-event-b");

    assert.equal(database.prepare("SELECT organization_display_name FROM admin_account_profiles WHERE owner_id = 'owner-b'").get().organization_display_name, "Owner B Organization");
    assert.equal(database.prepare("SELECT theme FROM admin_preferences WHERE owner_id = 'owner-b'").get().theme, "dark");
    assert.equal(database.prepare("SELECT in_app_tasks FROM admin_notification_preferences WHERE owner_id = 'owner-b'").get().in_app_tasks, 0);
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM admin_audit_events WHERE owner_id = 'owner-a'").get().total, 3);
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM admin_audit_events WHERE owner_id = 'owner-b'").get().total, 1);
  } finally {
    database.close();
  }
});

test("Organization owner discovery lists only the authenticated owner's GitHub installations", async () => {
  const { database, env } = await setup();
  try {
    database.prepare(
      "INSERT INTO provider_connections (id, owner_id, provider_key, display_name, external_account_id, status, scopes_json) VALUES (?, ?, 'github', ?, ?, 'pending', '[]')"
    ).run("github-connection-a", "owner-a", "Owner A Organization", "owner-a-org");
    database.prepare(
      "INSERT INTO provider_connections (id, owner_id, provider_key, display_name, external_account_id, status, scopes_json) VALUES (?, ?, 'github', ?, ?, 'pending', '[]')"
    ).run("github-connection-b", "owner-b", "Owner B Organization", "owner-b-org");

    const { handleApi } = await loadHandleApi();
    const base = "https://command.example";
    const ownerAResponse = await handleApi(new Request(base + "/api/organization/owners"), env, "owner-a");
    assert.equal(ownerAResponse.status, 200);
    const ownerA = await ownerAResponse.json();
    assert.deepEqual(ownerA.organizations.map((org) => org.connection_id), ["github-connection-a"]);
    assert.equal(ownerA.organizations[0].status, "pending");
    assert.equal(ownerA.organizations[0].login, "owner-a-org");

    const ownerBResponse = await handleApi(new Request(base + "/api/organization/owners"), env, "owner-b");
    assert.equal(ownerBResponse.status, 200);
    const ownerB = await ownerBResponse.json();
    assert.deepEqual(ownerB.organizations.map((org) => org.connection_id), ["github-connection-b"]);
    assert.equal(ownerB.organizations[0].login, "owner-b-org");

    const invalidPage = await handleApi(new Request(base + "/api/organization/owners?page=0"), env, "owner-a");
    assert.equal(invalidPage.status, 400);
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM provider_connections WHERE provider_key = 'github'").get().total, 2);
  } finally {
    database.close();
  }
});

test("Automation routes enforce tenant isolation and reject cross-owner task references", async () => {
  const { database, env } = await setup();
  try {
    database.prepare(
      "INSERT INTO automation_workflows (id, owner_id, name, description, status, current_version, created_by) VALUES (?, ?, ?, ?, 'draft', 1, ?)"
    ).run("automation-b", "owner-b", "Owner B workflow", "Private workflow", "owner-b");
    database.prepare(
      "INSERT INTO automation_versions (id, owner_id, workflow_id, version_number, definition_json, definition_hash, created_by) VALUES (?, ?, ?, 1, ?, ?, ?)"
    ).run("automation-version-b", "owner-b", "automation-b", JSON.stringify({ schema_version: 1, steps: [{ action_type: "task.create", risk_level: "internal_write", payload: { title: "Private" }, condition: {}, timeout_ms: 30000, retry_limit: 0 }] }), "definition-hash-b", "owner-b");
    database.prepare(
      "INSERT INTO automation_triggers (id, owner_id, workflow_id, trigger_type, config_json, enabled, created_by) VALUES (?, ?, ?, 'manual', '{}', 0, ?)"
    ).run("automation-trigger-b", "owner-b", "automation-b", "owner-b");
    database.prepare(
      "INSERT INTO automation_events (id, owner_id, workflow_id, actor_id, event_type, details_json) VALUES (?, ?, ?, ?, ?, ?)"
    ).run("automation-event-b", "owner-b", "automation-b", "owner-b", "automation.test.private", "{}");

    const { handleApi } = await loadHandleApi();
    const base = "https://command.example";
    const ownerAList = await handleApi(new Request(base + "/api/automations"), env, "owner-a");
    assert.equal(ownerAList.status, 200);
    assert.deepEqual((await ownerAList.json()).workflows, []);

    const ownerBList = await handleApi(new Request(base + "/api/automations"), env, "owner-b");
    assert.equal(ownerBList.status, 200);
    assert.deepEqual((await ownerBList.json()).workflows.map((workflow) => workflow.id), ["automation-b"]);

    for (const suffix of ["/runs", "/versions"]) {
      const response = await handleApi(new Request(base + "/api/automations/automation-b" + suffix), env, "owner-a");
      assert.equal(response.status, 404);
    }

    const createWithForeignTask = await handleApi(
      jsonRequest(base + "/api/automations", "POST", {
        name: "Cross-owner attempt",
        steps: [{ action_type: "task.update", payload: { task_id: "task-b", status: "completed" } }]
      }), env, "owner-a"
    );
    assert.equal(createWithForeignTask.status, 400);
    assert.match((await createWithForeignTask.json()).error, /not found in this account/i);
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM automation_workflows WHERE owner_id = 'owner-a'").get().total, 0);
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM automation_versions WHERE owner_id = 'owner-a'").get().total, 0);
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM automation_events WHERE owner_id = 'owner-a'").get().total, 0);
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM automation_events WHERE id = 'automation-event-b' AND owner_id = 'owner-b'").get().total, 1);
  } finally {
    database.close();
  }
});

test("Orchestration routes enforce tenant isolation and reject cross-owner task assignment", async () => {
  const { database, env } = await setup();
  try {
    database.prepare(
      "INSERT INTO orchestration_plans (id, owner_id, title, description, status, created_by) VALUES (?, ?, ?, ?, 'draft', ?)"
    ).run("orchestration-b", "owner-b", "Owner B plan", "Private plan", "owner-b");
    database.prepare(
      "INSERT INTO orchestration_plan_steps (id, owner_id, plan_id, task_id, position) VALUES (?, ?, ?, ?, 0)"
    ).run("orchestration-step-b", "owner-b", "orchestration-b", "task-b");
    database.prepare(
      "INSERT INTO orchestration_events (id, owner_id, plan_id, actor_id, event_type, details_json) VALUES (?, ?, ?, ?, ?, ?)"
    ).run("orchestration-event-b", "owner-b", "orchestration-b", "owner-b", "orchestration.test.private", "{}");

    const { handleApi } = await loadHandleApi();
    const base = "https://command.example";
    const ownerAList = await handleApi(new Request(base + "/api/orchestration-plans"), env, "owner-a");
    assert.equal(ownerAList.status, 200);
    assert.deepEqual((await ownerAList.json()).plans, []);

    const ownerBList = await handleApi(new Request(base + "/api/orchestration-plans"), env, "owner-b");
    assert.equal(ownerBList.status, 200);
    const ownerBPlans = (await ownerBList.json()).plans;
    assert.deepEqual(ownerBPlans.map((plan) => plan.id), ["orchestration-b"]);
    assert.deepEqual(ownerBPlans[0].steps.map((step) => step.task_id), ["task-b"]);

    const foreignEvents = await handleApi(new Request(base + "/api/orchestration-plans/orchestration-b/events"), env, "owner-a");
    assert.equal(foreignEvents.status, 404);
    const foreignStatusUpdate = await handleApi(
      jsonRequest(base + "/api/orchestration-plans/orchestration-b", "PATCH", { status: "cancelled" }), env, "owner-a"
    );
    assert.equal(foreignStatusUpdate.status, 404);

    const createWithForeignTask = await handleApi(
      jsonRequest(base + "/api/orchestration-plans", "POST", {
        title: "Cross-owner plan", task_ids: ["task-b"]
      }), env, "owner-a"
    );
    assert.equal(createWithForeignTask.status, 404);
    assert.match((await createWithForeignTask.json()).error, /not found in this account/i);
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM orchestration_plans WHERE owner_id = 'owner-a'").get().total, 0);
    assert.equal(database.prepare("SELECT status FROM orchestration_plans WHERE id = 'orchestration-b'").get().status, "draft");
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM orchestration_events WHERE id = 'orchestration-event-b'").get().total, 1);
  } finally {
    database.close();
  }
});

test("AI Workforce routes isolate agent profiles/events and reject cross-owner assignments", async () => {
  const { database, env } = await setup();
  try {
    database.prepare(
      "INSERT INTO projects (id, owner_id, name) VALUES (?, ?, ?)"
    ).run("project-a", "owner-a", "Owner A");
    database.prepare(
      "INSERT INTO tasks (id, owner_id, workspace_id, title, status, priority) VALUES (?, ?, ?, ?, 'ready', 'normal')"
    ).run("task-a", "owner-a", "project-a", "Owner A task");
    database.prepare(
      "INSERT INTO agent_profiles (id, owner_id, display_name, role, description, agent_type, status, operating_mode) VALUES (?, ?, ?, ?, '', 'ai', 'available', 'manual_only')"
    ).run("agent-b", "owner-b", "Owner B agent", "Private role");
    database.prepare(
      "INSERT INTO agent_events (id, owner_id, agent_id, actor_id, event_type, details_json) VALUES (?, ?, ?, ?, ?, ?)"
    ).run("agent-event-b", "owner-b", "agent-b", "owner-b", "agent.test.private", "{}");

    const { handleApi } = await loadHandleApi();
    const base = "https://command.example";
    const ownerAAgents = await handleApi(new Request(base + "/api/agents"), env, "owner-a");
    assert.equal(ownerAAgents.status, 200);
    assert.deepEqual((await ownerAAgents.json()).agents, []);
    const ownerAEvents = await handleApi(new Request(base + "/api/agent-events"), env, "owner-a");
    assert.equal(ownerAEvents.status, 200);
    assert.deepEqual((await ownerAEvents.json()).events, []);

    const ownerBAgents = await handleApi(new Request(base + "/api/agents"), env, "owner-b");
    assert.equal(ownerBAgents.status, 200);
    assert.deepEqual((await ownerBAgents.json()).agents.map((agent) => agent.id), ["agent-b"]);
    const ownerBEvents = await handleApi(new Request(base + "/api/agent-events"), env, "owner-b");
    assert.equal(ownerBEvents.status, 200);
    assert.deepEqual((await ownerBEvents.json()).events.map((event) => event.id), ["agent-event-b"]);

    const crossOwnerAssignment = await handleApi(
      jsonRequest(base + "/api/tasks/task-a/assignment", "POST", { agent_id: "agent-b", notes: "Must be denied" }),
      env, "owner-a"
    );
    assert.equal(crossOwnerAssignment.status, 400);
    assert.match((await crossOwnerAssignment.json()).error, /not found in this account/i);
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM agent_assignments").get().total, 0);
    assert.equal(database.prepare("SELECT assigned_agent_id FROM tasks WHERE id = 'task-a'").get().assigned_agent_id, null);
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM agent_events WHERE id = 'agent-event-b'").get().total, 1);
  } finally {
    database.close();
  }
});

test("Task Engine run routes isolate histories, enforce idempotency, and keep agent/automation execution disabled", async () => {
  const { database, env } = await setup();
  try {
    database.prepare("INSERT INTO projects (id, owner_id, name) VALUES (?, ?, ?)").run("project-a", "owner-a", "Owner A");
    database.prepare(
      "INSERT INTO tasks (id, owner_id, workspace_id, title, status, priority) VALUES (?, ?, ?, ?, 'ready', 'normal')"
    ).run("task-a", "owner-a", "project-a", "Owner A task");

    const { handleApi } = await loadHandleApi();
    const base = "https://command.example";
    const foreignRuns = await handleApi(new Request(base + "/api/tasks/task-b/runs"), env, "owner-a");
    assert.equal(foreignRuns.status, 404);
    const foreignRunEvents = await handleApi(new Request(base + "/api/task-runs/run-b/events"), env, "owner-a");
    assert.equal(foreignRunEvents.status, 404);

    const foreignRunCreate = await handleApi(
      jsonRequest(base + "/api/tasks/task-b/runs", "POST", { execution_mode: "manual", idempotency_key: "owner-a-foreign" }),
      env, "owner-a"
    );
    assert.equal(foreignRunCreate.status, 404);

    const disabledExecution = await handleApi(
      jsonRequest(base + "/api/tasks/task-a/runs", "POST", { execution_mode: "automation" }),
      env, "owner-a"
    );
    assert.equal(disabledExecution.status, 403);

    const createRun = () => handleApi(
      jsonRequest(base + "/api/tasks/task-a/runs", "POST", { execution_mode: "manual", idempotency_key: "owner-a-task-a-run-1" }),
      env, "owner-a"
    );
    const first = await createRun();
    assert.equal(first.status, 201);
    const firstRun = (await first.json()).run;
    assert.equal(firstRun.status, "queued");
    const replay = await createRun();
    assert.equal(replay.status, 201);
    const replayRun = (await replay.json()).run;
    assert.equal(replayRun.id, firstRun.id);
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM task_runs WHERE owner_id = 'owner-a' AND task_id = 'task-a'").get().total, 1);
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM task_run_events WHERE owner_id = 'owner-a' AND run_id = ?").get(firstRun.id).total, 1);
    assert.equal(database.prepare("SELECT status FROM task_runs WHERE id = 'run-b'").get().status, "queued");
  } finally {
    database.close();
  }
});

test("Central Agent overview and intake are owner-scoped, idempotent, and non-executing", async () => {
  const { database, env } = await setup();
  try {
    database.prepare(
      "INSERT INTO central_agent_profiles (owner_id, display_name, system_boundaries_json) VALUES (?, ?, ?)"
    ).run("owner-b", "Owner B Central Agent", JSON.stringify({
      may_create_tasks: true, may_read_owner_context: true, may_assign_agents: false,
      may_execute_agents: false, may_execute_automations: false, may_call_external_mcp: false, may_use_paid_ai: false
    }));
    database.prepare(
      "INSERT INTO central_agent_intakes (id, owner_id, submitted_by, request_text, idempotency_key) VALUES (?, ?, ?, ?, ?)"
    ).run("intake-b", "owner-b", "owner-b", "Owner B private request", "owner-b-intake-key");
    database.prepare(
      "INSERT INTO central_agent_events (id, owner_id, intake_id, actor_id, event_type, details_json) VALUES (?, ?, ?, ?, ?, ?)"
    ).run("central-event-b", "owner-b", "intake-b", "owner-b", "central_agent.private", "{}");

    const { handleApi } = await loadHandleApi();
    const base = "https://command.example";
    const overviewAResponse = await handleApi(new Request(base + "/api/central-agent/overview"), env, "owner-a");
    assert.equal(overviewAResponse.status, 200);
    const overviewA = await overviewAResponse.json();
    assert.equal(overviewA.profile.operating_mode, "manual_only");
    assert.equal(overviewA.overview.execution.enabled, false);
    assert.equal(overviewA.overview.execution.provider_calls_enabled, false);
    assert.equal(overviewA.overview.execution.paid_ai_enabled, false);
    assert.equal(overviewA.overview.execution.external_mcp_enabled, false);
    assert.deepEqual(overviewA.overview.context.open_tasks, []);
    assert.deepEqual(overviewA.intakes, []);
    assert.doesNotMatch(JSON.stringify(overviewA), /Owner B|intake-b|task-b/);

    const createIntake = () => handleApi(
      jsonRequest(base + "/api/central-agent/intakes", "POST", {
        title: "Review owner tasks", request_text: "Review my current priorities", priority: "high",
        idempotency_key: "owner-a-central-intake-1"
      }), env, "owner-a"
    );
    const first = await createIntake();
    assert.equal(first.status, 201);
    const firstIntake = (await first.json()).intake;
    assert.equal(firstIntake.task_status, "inbox");
    const replay = await createIntake();
    assert.equal(replay.status, 201);
    const replayIntake = (await replay.json()).intake;
    assert.equal(replayIntake.id, firstIntake.id);
    assert.equal(replayIntake.task_id, firstIntake.task_id);

    const overviewBResponse = await handleApi(new Request(base + "/api/central-agent/overview"), env, "owner-b");
    assert.equal(overviewBResponse.status, 200);
    const overviewB = await overviewBResponse.json();
    assert.equal(overviewB.profile.display_name, "Owner B Central Agent");
    assert.deepEqual(overviewB.intakes.map((intake) => intake.id), ["intake-b"]);
    assert.deepEqual(overviewB.overview.context.open_tasks.map((task) => task.id), ["task-b"]);
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM central_agent_intakes WHERE owner_id = 'owner-a'").get().total, 1);
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM tasks WHERE owner_id = 'owner-a'").get().total, 1);
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM central_agent_events WHERE id = 'central-event-b'").get().total, 1);
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM tasks WHERE id = 'task-b' AND owner_id = 'owner-b'").get().total, 1);
  } finally {
    database.close();
  }
});

test("AI Office routes isolate offices, memberships, resources, events, and handoffs across owners", async () => {
  const { database, env } = await setup();
  try {
    database.prepare(
      "INSERT INTO agent_profiles (id, owner_id, display_name, role, description, agent_type, status, operating_mode) VALUES (?, ?, ?, ?, '', 'ai', 'available', 'manual_only')"
    ).run("office-agent-b", "owner-b", "Owner B agent", "Private role");
    database.prepare(
      "INSERT INTO ai_offices (id, owner_id, name, slug, description, responsibilities, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)"
    ).run("office-b", "owner-b", "Owner B Office", "owner-b-office", "Private office", "Private responsibilities", "owner-b");
    database.prepare(
      "INSERT INTO ai_office_memberships (id, owner_id, office_id, agent_id, membership_role, status, created_by) VALUES (?, ?, ?, ?, 'lead', 'active', ?)"
    ).run("office-member-b", "owner-b", "office-b", "office-agent-b", "owner-b");
    database.prepare(
      "INSERT INTO ai_office_resources (id, owner_id, office_id, resource_type, resource_id, added_by) VALUES (?, ?, ?, 'task', ?, ?)"
    ).run("office-resource-b", "owner-b", "office-b", "task-b", "owner-b");
    database.prepare(
      "INSERT INTO ai_office_events (id, owner_id, office_id, actor_id, event_type, details_json) VALUES (?, ?, ?, ?, ?, ?)"
    ).run("office-event-b", "owner-b", "office-b", "owner-b", "office.private", "{}");

    const { handleApi } = await loadHandleApi();
    const base = "https://command.example";
    const ownerAList = await handleApi(new Request(base + "/api/ai-offices"), env, "owner-a");
    assert.equal(ownerAList.status, 200);
    const ownerA = await ownerAList.json();
    assert.deepEqual(ownerA.offices, []);
    assert.deepEqual(ownerA.handoffs, []);
    assert.doesNotMatch(JSON.stringify(ownerA), /Owner B Office|office-b|task-b/);

    const foreignEvents = await handleApi(new Request(base + "/api/ai-offices/office-b/events"), env, "owner-a");
    assert.equal(foreignEvents.status, 200);
    assert.deepEqual((await foreignEvents.json()).events, []);
    const foreignMembers = await handleApi(new Request(base + "/api/ai-offices/office-b/members"), env, "owner-a");
    assert.equal(foreignMembers.status, 200);
    assert.deepEqual((await foreignMembers.json()).members, []);
    const foreignStatus = await handleApi(
      jsonRequest(base + "/api/ai-offices/office-b", "PATCH", { status: "paused" }), env, "owner-a"
    );
    assert.equal(foreignStatus.status, 404);

    const createOffice = await handleApi(
      jsonRequest(base + "/api/ai-offices", "POST", { name: "Owner A Office", description: "Owner A workspace" }),
      env, "owner-a"
    );
    assert.equal(createOffice.status, 201);
    const officeId = (await createOffice.json()).office.id;

    const foreignResource = await handleApi(
      jsonRequest(base + "/api/ai-offices/" + officeId + "/resources", "POST", { resource_type: "task", resource_id: "task-b" }),
      env, "owner-a"
    );
    assert.equal(foreignResource.status, 400);
    assert.match((await foreignResource.json()).error, /not found in this account/i);

    const foreignAgent = await handleApi(
      jsonRequest(base + "/api/ai-offices/" + officeId + "/members", "POST", { agent_id: "office-agent-b", membership_role: "member" }),
      env, "owner-a"
    );
    assert.equal(foreignAgent.status, 400);
    assert.match((await foreignAgent.json()).error, /not found in this account/i);

    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM ai_office_resources WHERE owner_id = 'owner-a'").get().total, 0);
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM ai_office_memberships WHERE owner_id = 'owner-a'").get().total, 0);
    assert.equal(database.prepare("SELECT status FROM ai_offices WHERE id = 'office-b'").get().status, "active");
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM ai_office_events WHERE id = 'office-event-b'").get().total, 1);
  } finally {
    database.close();
  }
});

test("Task comments and reusable templates remain isolated to their task owner", async () => {
  const { database, env } = await setup();
  try {
    database.prepare(
      "INSERT INTO task_comments (id, owner_id, task_id, actor_id, body) VALUES (?, ?, ?, ?, ?)"
    ).run("task-comment-b", "owner-b", "task-b", "owner-b", "Owner B private comment");
    database.prepare(
      "INSERT INTO task_templates (id, owner_id, title, description, priority, created_from_task_id) VALUES (?, ?, ?, ?, 'high', ?)"
    ).run("task-template-b", "owner-b", "Owner B template", "Private reusable task", "task-b");

    const { handleApi } = await loadHandleApi();
    const base = "https://command.example";
    const ownerAComments = await handleApi(new Request(base + "/api/tasks/task-b/comments"), env, "owner-a");
    assert.equal(ownerAComments.status, 404);
    const foreignCommentPost = await handleApi(
      jsonRequest(base + "/api/tasks/task-b/comments", "POST", { body: "Unauthorized comment" }), env, "owner-a"
    );
    assert.equal(foreignCommentPost.status, 404);

    const ownerATemplates = await handleApi(new Request(base + "/api/task-templates"), env, "owner-a");
    assert.equal(ownerATemplates.status, 200);
    assert.deepEqual((await ownerATemplates.json()).templates, []);
    const foreignTemplateDelete = await handleApi(
      jsonRequest(base + "/api/task-templates/task-template-b", "DELETE", {}), env, "owner-a"
    );
    assert.equal(foreignTemplateDelete.status, 404);
    const foreignTemplateCreate = await handleApi(
      jsonRequest(base + "/api/task-templates/task-template-b/tasks", "POST", { workspace_id: null }), env, "owner-a"
    );
    assert.equal(foreignTemplateCreate.status, 404);

    const ownerBComments = await handleApi(new Request(base + "/api/tasks/task-b/comments"), env, "owner-b");
    assert.equal(ownerBComments.status, 200);
    assert.deepEqual((await ownerBComments.json()).comments.map((comment) => comment.id), ["task-comment-b"]);
    const ownerBTemplates = await handleApi(new Request(base + "/api/task-templates"), env, "owner-b");
    assert.equal(ownerBTemplates.status, 200);
    assert.deepEqual((await ownerBTemplates.json()).templates.map((template) => template.id), ["task-template-b"]);

    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM task_comments WHERE task_id = 'task-b'").get().total, 1);
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM task_templates WHERE id = 'task-template-b' AND owner_id = 'owner-b'").get().total, 1);
  } finally {
    database.close();
  }
});

test("Approval API isolates owner queues/events and denies cross-owner decisions", async () => {
  const { database, env } = await setup();
  try {
    database.prepare(
      "INSERT INTO action_approvals (id, owner_id, requester_id, action, target_type, target_id, risk_level, environment, expires_at) VALUES (?, ?, ?, ?, ?, ?, 'sensitive', 'development', datetime('now', '+1 hour'))"
    ).run("approval-b", "owner-b", "owner-b", "provider.credential.store", "provider", "provider-b");
    const { handleApi } = await loadHandleApi();
    const base = "https://command.example";

    const ownerAQueue = await handleApi(new Request(base + "/api/approvals"), env, "owner-a");
    assert.equal(ownerAQueue.status, 200);
    assert.deepEqual((await ownerAQueue.json()).approvals, []);
    const ownerAEvents = await handleApi(new Request(base + "/api/approval-events"), env, "owner-a");
    assert.equal(ownerAEvents.status, 200);
    assert.deepEqual((await ownerAEvents.json()).events, []);

    const foreignDecision = await handleApi(
      jsonRequest(base + "/api/approvals/approval-b/decision", "POST", { decision: "approved", reason: "Unauthorized" }),
      env, "owner-a"
    );
    assert.equal(foreignDecision.status, 409);
    assert.equal(database.prepare("SELECT status FROM action_approvals WHERE id = 'approval-b'").get().status, "pending");

    const create = await handleApi(
      jsonRequest(base + "/api/approvals", "POST", {
        action: "provider.credential.store", target_type: "provider", target_id: "provider-a",
        risk_level: "sensitive", environment: "development", justification: "Connect an owner-approved provider"
      }), env, "owner-a"
    );
    assert.equal(create.status, 201);
    const approvalId = (await create.json()).id;
    const decision = await handleApi(
      jsonRequest(base + "/api/approvals/" + approvalId + "/decision", "POST", { decision: "approved", reason: "Reviewed by owner" }),
      env, "owner-a"
    );
    assert.equal(decision.status, 200);

    const ownerBQueue = await handleApi(new Request(base + "/api/approvals"), env, "owner-b");
    assert.deepEqual((await ownerBQueue.json()).approvals.map((approval) => approval.id), ["approval-b"]);
    const ownerBEvents = await handleApi(new Request(base + "/api/approval-events"), env, "owner-b");
    assert.equal((await ownerBEvents.json()).events.length, 1);
    assert.equal(database.prepare("SELECT status FROM action_approvals WHERE id = ? AND owner_id = 'owner-a'").get(approvalId).status, "approved");
    assert.equal(database.prepare("SELECT status FROM action_approvals WHERE id = 'approval-b'").get().status, "pending");
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM action_approval_events WHERE owner_id = 'owner-a'").get().total, 2);
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM action_approval_events WHERE owner_id = 'owner-b'").get().total, 1);
  } finally {
    database.close();
  }
});

test("GitHub installation callback state is hashed, owner-bound, and consumed only once", async () => {
  const { database, env } = await setup();
  try {
    const state = "abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG";
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(state));
    const stateHash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
    database.prepare(
      "INSERT INTO github_installation_states (state_hash, owner_id, expires_at) VALUES (?, ?, datetime('now', '+10 minutes'))"
    ).run(stateHash, "owner-b");

    const { handleApi } = await loadHandleApi();
    const base = "https://command.example";
    const foreignCallback = await handleApi(
      new Request(base + "/api/github/installations/callback?state=" + state + "&setup_action=cancel"),
      env, "owner-a"
    );
    assert.equal(foreignCallback.status, 303);
    assert.match(foreignCallback.headers.get("Location"), /github_install=failed/);
    assert.equal(database.prepare("SELECT consumed_at FROM github_installation_states WHERE state_hash = ?").get(stateHash).consumed_at, null);

    const ownerCallback = await handleApi(
      new Request(base + "/api/github/installations/callback?state=" + state + "&setup_action=cancel"),
      env, "owner-b"
    );
    assert.equal(ownerCallback.status, 303);
    assert.match(ownerCallback.headers.get("Location"), /github_install=cancelled/);
    assert.notEqual(database.prepare("SELECT consumed_at FROM github_installation_states WHERE state_hash = ?").get(stateHash).consumed_at, null);

    const replay = await handleApi(
      new Request(base + "/api/github/installations/callback?state=" + state + "&setup_action=cancel"),
      env, "owner-b"
    );
    assert.equal(replay.status, 303);
    assert.match(replay.headers.get("Location"), /github_install=failed/);
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM provider_connections WHERE provider_key = 'github'").get().total, 0);
  } finally {
    database.close();
  }
});

test("Provider disconnect requires an exact-target approval and never changes another owner's connection", async () => {
  const { database, env } = await setup();
  try {
    database.prepare(
      "INSERT INTO provider_connections (id, owner_id, provider_key, display_name, external_account_id, status, scopes_json) VALUES (?, ?, 'cloudflare', ?, ?, 'connected', '[]')"
    ).run("provider-connection-a", "owner-a", "Owner A Cloudflare", "account-a");
    database.prepare(
      "INSERT INTO provider_connections (id, owner_id, provider_key, display_name, external_account_id, status, scopes_json) VALUES (?, ?, 'cloudflare', ?, ?, 'connected', '[]')"
    ).run("provider-connection-b", "owner-b", "Owner B Cloudflare", "account-b");
    const approvalNow = new Date();
    const decidedAt = approvalNow.toISOString();
    const expiresAt = new Date(approvalNow.getTime() + 60 * 60 * 1000).toISOString();
    database.prepare(
      "INSERT INTO action_approvals (id, owner_id, requester_id, approver_id, action, target_type, target_id, risk_level, environment, status, decided_at, expires_at) VALUES (?, ?, ?, ?, 'provider.connection.disconnect', 'provider_connection', ?, 'sensitive', 'other', 'approved', ?, ?)"
    ).run("disconnect-wrong-target", "owner-a", "owner-a", "owner-a", "another-connection", decidedAt, expiresAt);
    database.prepare(
      "INSERT INTO action_approvals (id, owner_id, requester_id, approver_id, action, target_type, target_id, risk_level, environment, status, decided_at, expires_at) VALUES (?, ?, ?, ?, 'provider.connection.disconnect', 'provider_connection', ?, 'sensitive', 'other', 'approved', ?, ?)"
    ).run("disconnect-exact-target", "owner-a", "owner-a", "owner-a", "provider-connection-a", decidedAt, expiresAt);

    const { handleApi } = await loadHandleApi();
    const base = "https://command.example";
    const foreignTarget = await handleApi(
      jsonRequest(base + "/api/provider-connections/provider-connection-b", "DELETE", { approval_id: "disconnect-exact-target" }),
      env, "owner-a"
    );
    assert.equal(foreignTarget.status, 404);

    const noApproval = await handleApi(
      jsonRequest(base + "/api/provider-connections/provider-connection-a", "DELETE", {}),
      env, "owner-a"
    );
    assert.equal(noApproval.status, 403);
    const wrongApproval = await handleApi(
      jsonRequest(base + "/api/provider-connections/provider-connection-a", "DELETE", { approval_id: "disconnect-wrong-target" }),
      env, "owner-a"
    );
    assert.equal(wrongApproval.status, 403);
    assert.equal(database.prepare("SELECT status FROM provider_connections WHERE id = 'provider-connection-a'").get().status, "connected");

    const disconnect = await handleApi(
      jsonRequest(base + "/api/provider-connections/provider-connection-a", "DELETE", { approval_id: "disconnect-exact-target" }),
      env, "owner-a"
    );
    assert.equal(disconnect.status, 200);
    assert.deepEqual(await disconnect.json(), { status: "disconnected", upstream_token_revoked: false });
    assert.equal(database.prepare("SELECT status FROM provider_connections WHERE id = 'provider-connection-a'").get().status, "disconnected");
    assert.equal(database.prepare("SELECT status FROM provider_connections WHERE id = 'provider-connection-b'").get().status, "connected");
    assert.equal(database.prepare("SELECT status FROM action_approvals WHERE id = 'disconnect-exact-target'").get().status, "consumed");
    assert.equal(database.prepare("SELECT status FROM action_approvals WHERE id = 'disconnect-wrong-target'").get().status, "approved");
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM audit_events WHERE owner_id = 'owner-a' AND action = 'provider.connection.disconnect'").get().total, 1);
  } finally {
    database.close();
  }
});

test("Messenger creation, agent membership, reply boundaries, archive behavior, and immutable history are enforced", async () => {
  const { database, env } = await setup();
  try {
    database.prepare(
      "INSERT INTO agent_profiles (id, owner_id, display_name, role, description, agent_type, status, operating_mode) VALUES (?, ?, ?, ?, '', 'ai', 'available', 'manual_only')"
    ).run("messenger-agent-a", "owner-a", "Owner A assistant", "Assistant");
    database.prepare(
      "INSERT INTO agent_profiles (id, owner_id, display_name, role, description, agent_type, status, operating_mode) VALUES (?, ?, ?, ?, '', 'ai', 'available', 'manual_only')"
    ).run("messenger-agent-b", "owner-b", "Owner B assistant", "Assistant");

    const { handleApi } = await loadHandleApi();
    const base = "https://command.example";
    const foreignAgentCreate = await handleApi(
      jsonRequest(base + "/api/conversations", "POST", { title: "Invalid participants", context_type: null, context_id: null, agent_ids: ["messenger-agent-b"] }),
      env, "owner-a"
    );
    assert.equal(foreignAgentCreate.status, 400);
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM conversations WHERE owner_id = 'owner-a'").get().total, 0);

    const create = await handleApi(
      jsonRequest(base + "/api/conversations", "POST", { title: "Owner A discussion", context_type: null, context_id: null, agent_ids: ["messenger-agent-a"] }),
      env, "owner-a"
    );
    assert.equal(create.status, 201, JSON.stringify(await create.clone().json()));
    const conversationId = (await create.json()).conversation.id;
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM conversation_participants WHERE conversation_id = ? AND owner_id = 'owner-a' AND status = 'active'").get(conversationId).total, 2);

    const firstMessage = await handleApi(
      jsonRequest(base + "/api/conversations/" + conversationId + "/messages", "POST", { body: "First message" }),
      env, "owner-a"
    );
    assert.equal(firstMessage.status, 201);
    const firstMessageId = (await firstMessage.json()).message.id;

    const secondConversation = await handleApi(
      jsonRequest(base + "/api/conversations", "POST", { title: "Separate discussion", context_type: null, context_id: null }),
      env, "owner-a"
    );
    assert.equal(secondConversation.status, 201);
    const secondConversationId = (await secondConversation.json()).conversation.id;
    const otherMessage = await handleApi(
      jsonRequest(base + "/api/conversations/" + secondConversationId + "/messages", "POST", { body: "Different thread" }),
      env, "owner-a"
    );
    assert.equal(otherMessage.status, 201);
    const otherMessageId = (await otherMessage.json()).message.id;

    const crossThreadReply = await handleApi(
      jsonRequest(base + "/api/conversations/" + conversationId + "/messages", "POST", { body: "Invalid cross-thread reply", reply_to_id: otherMessageId }),
      env, "owner-a"
    );
    assert.equal(crossThreadReply.status, 400);
    assert.match((await crossThreadReply.json()).error, /reply target/i);
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM messages WHERE conversation_id = ?").get(conversationId).total, 1);

    const validReply = await handleApi(
      jsonRequest(base + "/api/conversations/" + conversationId + "/messages", "POST", { body: "Valid reply", reply_to_id: firstMessageId }),
      env, "owner-a"
    );
    assert.equal(validReply.status, 201);
    assert.equal((await validReply.json()).message.reply_to_id, firstMessageId);

    const archive = await handleApi(
      jsonRequest(base + "/api/conversations/" + conversationId, "PATCH", { status: "archived" }),
      env, "owner-a"
    );
    assert.equal(archive.status, 200);
    const afterArchive = await handleApi(
      jsonRequest(base + "/api/conversations/" + conversationId + "/messages", "POST", { body: "Must not be sent" }),
      env, "owner-a"
    );
    assert.equal(afterArchive.status, 400);
    assert.match((await afterArchive.json()).error, /archived/i);

    assert.throws(
      () => database.prepare("UPDATE messages SET body = 'tampered' WHERE id = ?").run(firstMessageId),
      /immutable/
    );
    assert.throws(
      () => database.prepare("UPDATE conversation_events SET details_json = '{}' WHERE conversation_id = ?").run(conversationId),
      /append-only/
    );
    assert.equal(database.prepare("SELECT body FROM messages WHERE id = ?").get(firstMessageId).body, "First message");
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM conversation_events WHERE conversation_id = ?").get(conversationId).total, 4);
    assert.equal(database.prepare("SELECT status FROM conversations WHERE id = ?").get(conversationId).status, "archived");
  } finally {
    database.close();
  }
});


test("GitHub App install callback encrypts installation identity and discovers owners through a short-lived token", async () => {
  const { database, env } = await setup();
  const originalFetch = globalThis.fetch;
  try {
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    env.GITHUB_APP_ID = "123456";
    env.GITHUB_APP_PRIVATE_KEY = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    env.PROVIDER_CREDENTIAL_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64url");

    const state = "abcdefghijklmnopqrstuvwxyz0123456789ABCD";
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(state));
    const stateHash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
    database.prepare(
      "INSERT INTO github_installation_states (state_hash, owner_id, expires_at) VALUES (?, ?, datetime('now', '+10 minutes'))"
    ).run(stateHash, "owner-a");

    const calls = [];
    globalThis.fetch = async (input, init = {}) => {
      const url = String(input);
      const method = init.method || "GET";
      calls.push({ url, method, authorization: init.headers?.Authorization });
      if (url === "https://api.github.com/app/installations/987654" && method === "GET") {
        return new Response(JSON.stringify({
          id: 987654, app_id: 123456,
          account: { id: 7654321, login: "XUQ-Official-Organization", type: "Organization" }
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (url === "https://api.github.com/app/installations/987654/access_tokens" && method === "POST") {
        return new Response(JSON.stringify({
          token: "ghs_" + "x".repeat(40),
          expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString()
        }), { status: 201, headers: { "Content-Type": "application/json" } });
      }
      if (url.startsWith("https://api.github.com/orgs/XUQ-Official-Organization/repos?per_page=50&page=1&type=all&sort=updated") && method === "GET") {
        assert.equal(init.headers.Authorization, "Bearer " + "ghs_" + "x".repeat(40));
        const repositories = Array.from({ length: 50 }, (_, index) => ({
          id: 7654321 + index,
          name: "Central-Command-Sample-" + (index + 1),
          full_name: "XUQ-Official-Organization/Central-Command-Sample-" + (index + 1),
          html_url: "https://github.com/XUQ-Official-Organization/Central-Command-Sample-" + (index + 1),
          description: "Read-only repository inventory fixture",
          private: true, visibility: "private", archived: false,
          default_branch: "main", language: "TypeScript",
          updated_at: "2026-12-05T00:00:00Z", pushed_at: "2026-12-05T00:00:00Z"
        }));
        return new Response(JSON.stringify(repositories), {
          status: 200,
          headers: {
            "Content-Type": "application/json",
            Link: '<https://api.github.com/orgs/XUQ-Official-Organization/repos?per_page=50&page=2&type=all&sort=updated>; rel="next"'
          }
        });
      }
      if (url.startsWith("https://api.github.com/orgs/XUQ-Official-Organization/repos?per_page=50&page=2&type=all&sort=updated") && method === "GET") {
        assert.equal(init.headers.Authorization, "Bearer " + "ghs_" + "x".repeat(40));
        return new Response(JSON.stringify([{
          id: 7654377, name: "Central-Command-Final",
          full_name: "XUQ-Official-Organization/Central-Command-Final",
          html_url: "https://github.com/XUQ-Official-Organization/Central-Command-Final",
          description: "Final page fixture",
          private: false, visibility: "public", archived: false,
          default_branch: "main", language: "TypeScript",
          updated_at: "2026-12-05T00:00:00Z", pushed_at: "2026-12-05T00:00:00Z"
        }]), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (url.startsWith("https://api.github.com/orgs/XUQ-Official-Organization/members?role=admin") && method === "GET") {
        assert.equal(init.headers.Authorization, "Bearer " + "ghs_" + "x".repeat(40));
        return new Response(JSON.stringify([
          { id: 10, login: "owner-one", type: "User", avatar_url: "https://avatars.githubusercontent.com/u/10", html_url: "https://github.com/owner-one" },
          { id: 11, login: "owner-two", type: "User", avatar_url: "https://avatars.githubusercontent.com/u/11", html_url: "https://github.com/owner-two" },
          { id: 12, login: "bot-account", type: "Bot" }
        ]), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify({ message: "unexpected test request" }), { status: 500 });
    };

    const { handleApi } = await loadHandleApi();
    const base = "https://command.example";
    const callback = await handleApi(
      new Request(base + "/api/github/installations/callback?state=" + state + "&installation_id=987654&setup_action=install"),
      env, "owner-a"
    );
    assert.equal(callback.status, 303);
    assert.match(callback.headers.get("Location"), /github_install=connected/);

    const connection = database.prepare(
      "SELECT id, status, external_account_id, credential_ref FROM provider_connections WHERE owner_id = 'owner-a' AND provider_key = 'github'"
    ).get();
    assert.ok(connection);
    assert.equal(connection.status, "connected");
    assert.equal(connection.external_account_id, "XUQ-Official-Organization");
    assert.ok(connection.credential_ref);

    const credential = database.prepare(
      "SELECT ciphertext_b64, iv_b64, algorithm, key_version FROM provider_credentials WHERE owner_id = 'owner-a' AND connection_id = ?"
    ).get(connection.id);
    assert.ok(credential);
    assert.equal(credential.algorithm, "AES-256-GCM");
    assert.equal(credential.key_version, 1);
    assert.doesNotMatch(JSON.stringify(credential), /installationId/);

    const ownersResponse = await handleApi(new Request(base + "/api/organization/owners"), env, "owner-a");
    assert.equal(ownersResponse.status, 200);
    const owners = await ownersResponse.json();
    assert.equal(owners.organizations.length, 1);
    assert.equal(owners.organizations[0].status, "connected");
    assert.deepEqual(owners.organizations[0].owners.map((owner) => owner.login), ["owner-one", "owner-two"]);
    assert.equal(owners.organizations[0].complete, true);

    const discovery = await handleApi(
      jsonRequest(base + "/api/provider-connections/" + connection.id + "/discover", "POST", { resource_type: "repository" }),
      env, "owner-a"
    );
    assert.equal(discovery.status, 200);
    const discoveryBody = await discovery.json();
    assert.equal(discoveryBody.discovered, 50);
    assert.equal(discoveryBody.resource_type, "repository");
    assert.equal(discoveryBody.complete, false);
    assert.equal(discoveryBody.next_cursor, "2");

    const resumedDiscovery = await handleApi(
      jsonRequest(base + "/api/provider-connections/" + connection.id + "/discover", "POST", { resource_type: "repository" }),
      env, "owner-a"
    );
    assert.equal(resumedDiscovery.status, 200);
    const resumedBody = await resumedDiscovery.json();
    assert.equal(resumedBody.discovered, 1);
    assert.equal(resumedBody.complete, true);
    assert.equal(resumedBody.next_cursor, null);

    const inventoryResponse = await handleApi(
      new Request(base + "/api/resources?provider=github&type=repository"),
      env, "owner-a"
    );
    assert.equal(inventoryResponse.status, 200);
    const inventory = await inventoryResponse.json();
    assert.equal(inventory.total, 51);
    assert.equal(inventory.resources.some((resource) => resource.metadata.full_name === "XUQ-Official-Organization/Central-Command-Final"), true);
    assert.equal(inventory.resources.find((resource) => resource.metadata.full_name === "XUQ-Official-Organization/Central-Command-Sample-1").metadata.visibility, "private");
    assert.equal(JSON.stringify(inventory).includes("ghs_"), false);

    const ownerBInventory = await handleApi(
      new Request(base + "/api/resources?provider=github&type=repository"),
      env, "owner-b"
    );
    assert.equal(ownerBInventory.status, 200);
    assert.equal((await ownerBInventory.json()).total, 0);

    const foreignDiscovery = await handleApi(
      jsonRequest(base + "/api/provider-connections/" + connection.id + "/discover", "POST", { resource_type: "repository" }),
      env, "owner-b"
    );
    assert.equal(foreignDiscovery.status, 404);
    const ownerBSync = await handleApi(new Request(base + "/api/provider-sync-state"), env, "owner-b");
    assert.deepEqual((await ownerBSync.json()).sync, []);
    assert.equal(calls.filter((call) => call.url.endsWith("/access_tokens")).length, 3,
      "foreign owner discovery must not mint an installation token");
    assert.equal(database.prepare("SELECT status FROM provider_sync_state WHERE owner_id = 'owner-a' AND connection_id = ? AND resource_type = 'repository'").get(connection.id).status, "succeeded");
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM audit_events WHERE owner_id = 'owner-a' AND action = 'provider.resource.discover'").get().total, 2);

    const ownerBResponse = await handleApi(new Request(base + "/api/organization/owners"), env, "owner-b");
    assert.equal(ownerBResponse.status, 200);
    assert.deepEqual((await ownerBResponse.json()).organizations, []);

    const replay = await handleApi(
      new Request(base + "/api/github/installations/callback?state=" + state + "&installation_id=987654&setup_action=install"),
      env, "owner-a"
    );
    assert.equal(replay.status, 303);
    assert.match(replay.headers.get("Location"), /github_install=failed/);
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM provider_connections WHERE owner_id = 'owner-a' AND provider_key = 'github'").get().total, 1);
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM provider_credentials WHERE owner_id = 'owner-a'").get().total, 1);
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM audit_events WHERE owner_id = 'owner-a' AND action = 'provider.connection.connect'").get().total, 1);
    assert.equal(calls.filter((call) => call.url.endsWith("/access_tokens")).length, 3);
    assert.equal(calls.some((call) => call.authorization?.includes("ghs_")), true);
  } finally {
    globalThis.fetch = originalFetch;
    database.close();
  }
});
