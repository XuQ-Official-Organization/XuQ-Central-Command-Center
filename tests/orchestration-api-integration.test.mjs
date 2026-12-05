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


test("Administration API keeps profiles, preferences, notifications, and audit events owner-scoped", async () => {
  const { database, env } = await setup();
  try {
    const { handleApi } = await loadHandleApi();
    database.prepare("INSERT INTO admin_account_profiles (owner_id, organization_display_name, contact_label, timezone) VALUES (?, ?, ?, ?)").run("owner-b", "Owner B Org", "Private contact", "Asia/Manila");
    database.prepare("INSERT INTO admin_preferences (owner_id, theme, density, date_format, default_landing_view) VALUES (?, 'dark', 'compact', 'DD/MM/YYYY', 'recent')").run("owner-b");
    database.prepare("INSERT INTO admin_notification_preferences (owner_id, in_app_tasks, in_app_approvals, in_app_security, in_app_automation) VALUES (?, 0, 0, 0, 0)").run("owner-b");
    database.prepare("INSERT INTO admin_memberships (owner_id, subject_id, role, status, created_by) VALUES (?, ?, 'owner', 'active', ?)").run("owner-b", "owner-b", "owner-b");

    const base = "https://command.example";
    const overview = await handleApi(request(base + "/api/admin/overview"), env, "owner-a");
    assert.equal(overview.status, 200);
    const overviewBody = await overview.json();
    assert.equal(overviewBody.profile.organization_display_name, "XûQ");
    assert.equal(overviewBody.members.length, 1);
    assert.equal(overviewBody.members[0].subject_id, "owner-a");
    assert.equal(overviewBody.events.length, 0);

    const profile = await handleApi(request(base + "/api/admin/profile", "PATCH", {
      organization_display_name: "Owner A Workspace", contact_label: "Owner A", timezone: "Asia/Manila"
    }), env, "owner-a");
    assert.equal(profile.status, 200);
    assert.equal((await profile.json()).profile.organization_display_name, "Owner A Workspace");

    const preferences = await handleApi(request(base + "/api/admin/preferences", "PATCH", {
      theme: "light", density: "comfortable", date_format: "YYYY-MM-DD", default_landing_view: "favorites"
    }), env, "owner-a");
    assert.equal(preferences.status, 200);

    const notifications = await handleApi(request(base + "/api/admin/notifications", "PATCH", {
      tasks: false, approvals: true, security: false, automation: true
    }), env, "owner-a");
    assert.equal(notifications.status, 200);

    assert.equal(database.prepare("SELECT organization_display_name FROM admin_account_profiles WHERE owner_id = 'owner-b'").get().organization_display_name, "Owner B Org");
    assert.equal(database.prepare("SELECT theme FROM admin_preferences WHERE owner_id = 'owner-b'").get().theme, "dark");
    assert.equal(database.prepare("SELECT in_app_tasks FROM admin_notification_preferences WHERE owner_id = 'owner-b'").get().in_app_tasks, 0);
    assert.equal(database.prepare("SELECT COUNT(*) AS count FROM admin_audit_events WHERE owner_id = 'owner-a'").get().count, 3);
    assert.equal(database.prepare("SELECT COUNT(*) AS count FROM admin_audit_events WHERE owner_id = 'owner-b'").get().count, 0);
  } finally {
    database.close();
  }
});


test("Automation API isolates workflows and permits only owner-scoped dry-run planning", async () => {
  const { database, env } = await setup();
  try {
    const { handleApi } = await loadHandleApi();
    database.prepare("INSERT INTO automation_workflows (id, owner_id, name, status, current_version, created_by) VALUES (?, ?, ?, 'ready', 1, ?)").run("workflow-b", "owner-b", "Owner B private workflow", "owner-b");
    database.prepare("INSERT INTO automation_versions (id, owner_id, workflow_id, version_number, definition_json, definition_hash, created_by) VALUES (?, ?, ?, 1, ?, ?, ?)").run("version-b", "owner-b", "workflow-b", JSON.stringify({ schema_version: 1, steps: [{ action_type: "knowledge.read" }] }), "b".repeat(64), "owner-b");
    database.prepare("INSERT INTO automation_triggers (id, owner_id, workflow_id, trigger_type, config_json, enabled, created_by) VALUES (?, ?, ?, 'manual', '{}', 0, ?)").run("trigger-b", "owner-b", "workflow-b", "owner-b");

    const base = "https://command.example";
    const list = await handleApi(request(base + "/api/automations"), env, "owner-a");
    assert.equal(list.status, 200);
    assert.deepEqual((await list.json()).workflows, []);

    const foreignRuns = await handleApi(request(base + "/api/automations/workflow-b/runs"), env, "owner-a");
    assert.equal(foreignRuns.status, 404);
    const foreignPlan = await handleApi(request(base + "/api/automations/workflow-b/runs", "POST", {
      idempotency_key: "owner-a-foreign-workflow-attempt"
    }), env, "owner-a");
    assert.equal(foreignPlan.status, 400);

    const created = await handleApi(request(base + "/api/automations", "POST", {
      name: "Owner A dry-run workflow",
      steps: [{ action_type: "task.create", payload: { title: "Planned task only" } }]
    }), env, "owner-a");
    assert.equal(created.status, 201);
    const workflow = (await created.json()).workflow;
    assert.equal(workflow.owner_id, "owner-a");

    const ready = await handleApi(request(base + "/api/automations/" + workflow.id, "PATCH", { status: "ready" }), env, "owner-a");
    assert.equal(ready.status, 200);
    const planned = await handleApi(request(base + "/api/automations/" + workflow.id + "/runs", "POST", {
      idempotency_key: "owner-a-dry-run-001"
    }), env, "owner-a");
    assert.equal(planned.status, 201);
    const run = (await planned.json()).run;
    assert.equal(run.execution_mode, "dry_run");
    assert.equal(run.status, "planned");
    assert.equal(run.requires_approval, 1);

    const steps = await handleApi(request(base + "/api/automation-runs/" + run.id + "/steps"), env, "owner-a");
    assert.equal(steps.status, 200);
    assert.equal((await steps.json()).steps.length, 1);
    assert.equal(database.prepare("SELECT COUNT(*) AS count FROM automation_runs WHERE owner_id = 'owner-a' AND execution_mode <> 'dry_run'").get().count, 0);
    assert.equal(database.prepare("SELECT COUNT(*) AS count FROM automation_runs WHERE owner_id = 'owner-b'").get().count, 0);
    assert.equal(database.prepare("SELECT status FROM automation_workflows WHERE id = 'workflow-b'").get().status, "ready");
  } finally {
    database.close();
  }
});


test("Organization owner discovery and provider inventory expose only the authenticated owner's connections", async () => {
  const { database, env } = await setup();
  try {
    const { handleApi } = await loadHandleApi();
    database.prepare("INSERT INTO provider_connections (id, owner_id, provider_key, display_name, external_account_id, status, scopes_json) VALUES (?, ?, 'github', ?, ?, 'pending', '[]')").run("github-a", "owner-a", "Owner A GitHub", "owner-a-org");
    database.prepare("INSERT INTO provider_connections (id, owner_id, provider_key, display_name, external_account_id, status, scopes_json) VALUES (?, ?, 'github', ?, ?, 'connected', '[]')").run("github-b", "owner-b", "Owner B GitHub", "owner-b-org");

    const base = "https://command.example";
    const owners = await handleApi(request(base + "/api/organization/owners"), env, "owner-a");
    assert.equal(owners.status, 200);
    const ownerBody = await owners.json();
    assert.equal(ownerBody.organizations.length, 1);
    assert.equal(ownerBody.organizations[0].connection_id, "github-a");
    assert.equal(ownerBody.organizations[0].login, "owner-a-org");
    assert.equal(ownerBody.organizations[0].status, "pending");
    assert.deepEqual(ownerBody.organizations[0].owners, []);

    const inventory = await handleApi(request(base + "/api/provider-connections"), env, "owner-a");
    assert.equal(inventory.status, 200);
    const connectionBody = await inventory.json();
    assert.equal(connectionBody.connections.length, 1);
    assert.equal(connectionBody.connections[0].id, "github-a");
    assert.equal(JSON.stringify(connectionBody).includes("owner-b-org"), false);

    const invalidPage = await handleApi(request(base + "/api/organization/owners?page=0"), env, "owner-a");
    assert.equal(invalidPage.status, 400);
    assert.equal(database.prepare("SELECT COUNT(*) AS count FROM provider_connections WHERE owner_id = 'owner-b'").get().count, 1);
  } finally {
    database.close();
  }
});


test("sensitive credential and provider revocation APIs reject missing or mismatched owner approval without mutation", async () => {
  const { database, env } = await setup();
  try {
    const { handleApi } = await loadHandleApi();
    database.prepare("INSERT INTO mcp_servers (id, owner_id, name, transport, endpoint_url, created_by) VALUES (?, ?, ?, ?, ?, ?)").run(
      "mcp-a", "owner-a", "Owner A MCP", "streamable_http", "https://mcp.example/api", "owner-a"
    );
    database.prepare("INSERT INTO mcp_servers (id, owner_id, name, transport, endpoint_url, created_by) VALUES (?, ?, ?, ?, ?, ?)").run(
      "mcp-b", "owner-b", "Owner B MCP", "streamable_http", "https://mcp-owner-b.example/api", "owner-b"
    );
    database.prepare("INSERT INTO ai_provider_connections (id, owner_id, provider_key, display_name, account_label, status, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)").run(
      "ai-a", "owner-a", "openai", "Owner A Provider", "owner-a-account", "connected", "owner-a"
    );
    database.prepare("INSERT INTO provider_connections (id, owner_id, provider_key, display_name, external_account_id, status) VALUES (?, ?, ?, ?, ?, ?)").run(
      "provider-a", "owner-a", "github", "Owner A GitHub", "owner-a-org", "connected"
    );

    const base = "https://command.example";
    const attempts = [
      [base + "/api/mcp-servers/mcp-a/credential", "PUT", { credential: "sensitive-mcp-credential" }],
      [base + "/api/mcp-servers/mcp-a/credential", "DELETE", { approval_id: "missing-approval" }],
      [base + "/api/mcp-servers/mcp-a/revoke", "POST", { approval_id: "missing-approval" }],
      [base + "/api/ai-provider-connections/ai-a/credential", "PUT", { credential: "sensitive-ai-credential", approval_id: "missing-approval" }],
      [base + "/api/ai-provider-connections/ai-a/credential", "DELETE", { approval_id: "missing-approval" }],
      [base + "/api/provider-connections/provider-a", "DELETE", { approval_id: "missing-approval" }],
      [base + "/api/provider-connections", "POST", { provider_key: "cloudflare", token: "unverified-provider-token", external_account_id: "owner-a-account" }]
    ];
    for (const [url, method, body] of attempts) {
      const response = await handleApi(request(url, method, body), env, "owner-a");
      assert.equal(response.status, 403, method + " " + url + " must require a usable exact-target owner approval");
    }

    assert.equal(database.prepare("SELECT COUNT(*) AS count FROM mcp_server_credentials WHERE owner_id = 'owner-a'").get().count, 0);
    assert.equal(database.prepare("SELECT COUNT(*) AS count FROM ai_provider_credentials WHERE owner_id = 'owner-a'").get().count, 0);
    assert.equal(database.prepare("SELECT status FROM mcp_servers WHERE id = 'mcp-a' AND owner_id = 'owner-a'").get().status, "configured");
    assert.equal(database.prepare("SELECT status FROM provider_connections WHERE id = 'provider-a' AND owner_id = 'owner-a'").get().status, "connected");
    assert.equal(database.prepare("SELECT COUNT(*) AS count FROM provider_connections WHERE owner_id = 'owner-a'").get().count, 1);
    assert.equal(database.prepare("SELECT COUNT(*) AS count FROM mcp_server_credentials WHERE owner_id = 'owner-b'").get().count, 0);
    assert.equal(database.prepare("SELECT status FROM mcp_servers WHERE id = 'mcp-b' AND owner_id = 'owner-b'").get().status, "configured");
  } finally {
    database.close();
  }
});


test("Cloudflare provider connection succeeds only after an exact-target approval is approved and consumed once", async () => {
  const { database, env } = await setup();
  const originalFetch = globalThis.fetch;
  const token = "cf-test-token-" + "x".repeat(32);
  try {
    env.PROVIDER_CREDENTIAL_ENCRYPTION_KEY = Buffer.alloc(32, 11).toString("base64url");
    const calls = [];
    globalThis.fetch = async (input, init = {}) => {
      const url = String(input);
      calls.push(url);
      assert.equal(init.headers.Authorization, "Bearer " + token);
      if (url.endsWith("/user/tokens/verify")) {
        return new Response(JSON.stringify({
          success: true, errors: [], messages: [],
          result: { id: "cf-token-id", status: "active" }
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (url.endsWith("/accounts?per_page=50&page=1")) {
        return new Response(JSON.stringify({
          success: true, errors: [], messages: [],
          result: [{ id: "cf-account-1", name: "Owner A Cloudflare Account" }]
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify({ success: false, errors: [{ message: "Unexpected request" }], result: null }), {
        status: 500, headers: { "Content-Type": "application/json" }
      });
    };

    const { handleApi } = await loadHandleApi();
    const base = "https://command.example";
    const verification = await handleApi(
      request(base + "/api/provider-connections/verify", "POST", { provider_key: "cloudflare", token }),
      env, "owner-a"
    );
    assert.equal(verification.status, 200);
    assert.deepEqual((await verification.json()).accounts, [{ id: "cf-account-1", name: "Owner A Cloudflare Account" }]);

    const approvalResponse = await handleApi(
      request(base + "/api/approvals", "POST", {
        action: "provider.connection.connect",
        target_type: "provider_connection",
        target_id: "cf-account-1",
        risk_level: "sensitive",
        environment: "other",
        justification: "Owner confirmed encrypted storage of this read-only provider credential."
      }),
      env, "owner-a"
    );
    assert.equal(approvalResponse.status, 201);
    const approval = await approvalResponse.json();

    const decision = await handleApi(
      request(base + "/api/approvals/" + approval.id + "/decision", "POST", {
        decision: "approved",
        reason: "Confirmed by the owner in the provider connection dialog."
      }),
      env, "owner-a"
    );
    assert.equal(decision.status, 200);

    const connectionResponse = await handleApi(
      request(base + "/api/provider-connections", "POST", {
        provider_key: "cloudflare", token,
        external_account_id: "cf-account-1",
        approval_id: approval.id
      }),
      env, "owner-a"
    );
    assert.equal(connectionResponse.status, 201);
    const connectionBody = await connectionResponse.json();
    assert.equal(connectionBody.connection.status, "connected");
    assert.equal(connectionBody.connection.display_name, "Owner A Cloudflare Account");
    assert.equal(JSON.stringify(connectionBody).includes(token), false);

    const connection = database.prepare(
      "SELECT id, status FROM provider_connections WHERE owner_id = 'owner-a' AND provider_key = 'cloudflare'"
    ).get();
    assert.ok(connection);
    assert.equal(connection.status, "connected");
    const credential = database.prepare(
      "SELECT ciphertext_b64, iv_b64, algorithm FROM provider_credentials WHERE owner_id = 'owner-a' AND connection_id = ?"
    ).get(connection.id);
    assert.ok(credential);
    assert.equal(credential.algorithm, "AES-256-GCM");
    assert.doesNotMatch(JSON.stringify(credential), new RegExp(token));

    const consumed = database.prepare(
      "SELECT status, consumed_at, consumed_by FROM action_approvals WHERE id = ? AND owner_id = 'owner-a'"
    ).get(approval.id);
    assert.equal(consumed.status, "consumed");
    assert.ok(consumed.consumed_at);
    assert.equal(consumed.consumed_by, "owner-a");

    const replay = await handleApi(
      request(base + "/api/provider-connections", "POST", {
        provider_key: "cloudflare", token,
        external_account_id: "cf-account-1",
        approval_id: approval.id
      }),
      env, "owner-a"
    );
    assert.equal(replay.status, 403);
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM provider_connections WHERE owner_id = 'owner-a' AND provider_key = 'cloudflare'").get().total, 1);
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM audit_events WHERE owner_id = 'owner-a' AND action = 'provider.connection.connect'").get().total, 1);
    assert.equal(calls.length, 6);

    const disconnectApprovalResponse = await handleApi(
      request(base + "/api/approvals", "POST", {
        action: "provider.connection.disconnect",
        target_type: "provider_connection",
        target_id: connection.id,
        risk_level: "sensitive",
        environment: "other",
        justification: "Owner approved local credential removal and disconnect; upstream token revocation is not claimed."
      }),
      env, "owner-a"
    );
    assert.equal(disconnectApprovalResponse.status, 201);
    const disconnectApproval = await disconnectApprovalResponse.json();
    const disconnectDecision = await handleApi(
      request(base + "/api/approvals/" + disconnectApproval.id + "/decision", "POST", {
        decision: "approved", reason: "Confirmed by the owner."
      }),
      env, "owner-a"
    );
    assert.equal(disconnectDecision.status, 200);
    const disconnected = await handleApi(
      request(base + "/api/provider-connections/" + connection.id, "DELETE", {
        approval_id: disconnectApproval.id
      }),
      env, "owner-a"
    );
    assert.equal(disconnected.status, 200);
    assert.deepEqual(await disconnected.json(), { status: "disconnected", upstream_token_revoked: false });
    assert.equal(database.prepare(
      "SELECT status FROM provider_connections WHERE owner_id = 'owner-a' AND id = ?"
    ).get(connection.id).status, "disconnected");
    assert.equal(database.prepare(
      "SELECT COUNT(*) AS total FROM provider_credentials WHERE owner_id = 'owner-a' AND connection_id = ?"
    ).get(connection.id).total, 0);
    assert.equal(database.prepare(
      "SELECT COUNT(*) AS total FROM audit_events WHERE owner_id = 'owner-a' AND action = 'provider.connection.disconnect'"
    ).get().total, 1);
    const disconnectReplay = await handleApi(
      request(base + "/api/provider-connections/" + connection.id, "DELETE", {
        approval_id: disconnectApproval.id
      }),
      env, "owner-a"
    );
    assert.equal(disconnectReplay.status, 404);
  } finally {
    globalThis.fetch = originalFetch;
    database.close();
  }
});


test("AI Provider credential storage requires consumed exact-target approval and keeps paid execution disabled", async () => {
  const { database, env } = await setup();
  try {
    env.PROVIDER_CREDENTIAL_ENCRYPTION_KEY = Buffer.alloc(32, 13).toString("base64url");
    const { handleApi } = await loadHandleApi();
    const base = "https://command.example";
    const created = await handleApi(
      request(base + "/api/ai-provider-connections", "POST", {
        provider_key: "openai",
        display_name: "Owner A OpenAI",
        account_label: "owner-a-openai"
      }),
      env, "owner-a"
    );
    assert.equal(created.status, 201);
    const { connection } = await created.json();
    assert.equal(connection.execution_enabled, 0);

    const approvalResponse = await handleApi(
      request(base + "/api/approvals", "POST", {
        action: "ai_provider.credential.store",
        target_type: "ai_provider_connection",
        target_id: connection.id,
        risk_level: "sensitive",
        environment: "other",
        justification: "Owner approved encrypted storage of this provider credential; execution remains disabled."
      }),
      env, "owner-a"
    );
    assert.equal(approvalResponse.status, 201);
    const approval = await approvalResponse.json();
    const decision = await handleApi(
      request(base + "/api/approvals/" + approval.id + "/decision", "POST", {
        decision: "approved", reason: "Confirmed by the owner."
      }),
      env, "owner-a"
    );
    assert.equal(decision.status, 200);

    const credential = "openai-test-key-" + "x".repeat(40);
    const stored = await handleApi(
      request(base + "/api/ai-provider-connections/" + connection.id + "/credential", "PUT", {
        credential, approval_id: approval.id
      }),
      env, "owner-a"
    );
    assert.equal(stored.status, 200);
    assert.deepEqual(await stored.json(), { credential_stored: true, execution_enabled: false });

    const record = database.prepare(
      "SELECT ciphertext_b64, iv_b64, algorithm FROM ai_provider_credentials WHERE owner_id = 'owner-a' AND connection_id = ?"
    ).get(connection.id);
    assert.ok(record);
    assert.equal(record.algorithm, "AES-256-GCM");
    assert.doesNotMatch(JSON.stringify(record), new RegExp(credential));
    const profile = database.prepare(
      "SELECT status, execution_enabled, credential_ref FROM ai_provider_connections WHERE owner_id = 'owner-a' AND id = ?"
    ).get(connection.id);
    assert.equal(profile.status, "unverified");
    assert.equal(profile.execution_enabled, 0);
    assert.ok(profile.credential_ref);

    const consumed = database.prepare(
      "SELECT status, consumed_at, consumed_by FROM action_approvals WHERE id = ? AND owner_id = 'owner-a'"
    ).get(approval.id);
    assert.equal(consumed.status, "consumed");
    assert.ok(consumed.consumed_at);
    assert.equal(consumed.consumed_by, "owner-a");

    const replay = await handleApi(
      request(base + "/api/ai-provider-connections/" + connection.id + "/credential", "PUT", {
        credential: "replacement-key-" + "y".repeat(40), approval_id: approval.id
      }),
      env, "owner-a"
    );
    assert.equal(replay.status, 403);
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM ai_provider_credentials WHERE owner_id = 'owner-a' AND connection_id = ?").get(connection.id).total, 1);
    assert.equal(database.prepare("SELECT execution_enabled FROM ai_provider_connections WHERE owner_id = 'owner-a' AND id = ?").get(connection.id).execution_enabled, 0);
    assert.equal(database.prepare("SELECT COUNT(*) AS total FROM ai_provider_events WHERE owner_id = 'owner-a' AND event_type = 'ai_provider.credential.stored'").get().total, 1);
  } finally {
    database.close();
  }
});


test("MCP credential storage requires exact-target approval and never enables external execution", async () => {
  const { database, env } = await setup();
  try {
    env.PROVIDER_CREDENTIAL_ENCRYPTION_KEY = Buffer.alloc(32, 17).toString("base64url");
    database.prepare(
      "INSERT INTO mcp_servers (id, owner_id, name, transport, endpoint_url, created_by) VALUES (?, ?, ?, ?, ?, ?)"
    ).run("mcp-a", "owner-a", "Owner A MCP", "streamable_http", "https://mcp.example/api", "owner-a");
    const { handleApi } = await loadHandleApi();
    const base = "https://command.example";
    const approvalResponse = await handleApi(
      request(base + "/api/approvals", "POST", {
        action: "mcp.credential.store",
        target_type: "mcp_server",
        target_id: "mcp-a",
        risk_level: "sensitive",
        environment: "other",
        justification: "Owner approved encrypted storage only; external MCP execution remains disabled."
      }),
      env, "owner-a"
    );
    assert.equal(approvalResponse.status, 201);
    const approval = await approvalResponse.json();
    const decision = await handleApi(
      request(base + "/api/approvals/" + approval.id + "/decision", "POST", {
        decision: "approved", reason: "Confirmed by the owner."
      }),
      env, "owner-a"
    );
    assert.equal(decision.status, 200);

    const secret = "mcp-test-credential-" + "x".repeat(36);
    const stored = await handleApi(
      request(base + "/api/mcp-servers/mcp-a/credential", "PUT", {
        credential: secret, approval_id: approval.id
      }),
      env, "owner-a"
    );
    assert.equal(stored.status, 200);
    assert.deepEqual(await stored.json(), { credential_stored: true, execution_enabled: false });

    const credential = database.prepare(
      "SELECT ciphertext_b64, iv_b64, algorithm FROM mcp_server_credentials WHERE owner_id = 'owner-a' AND server_id = 'mcp-a'"
    ).get();
    assert.ok(credential);
    assert.equal(credential.algorithm, "AES-256-GCM");
    assert.doesNotMatch(JSON.stringify(credential), new RegExp(secret));
    const server = database.prepare(
      "SELECT status, execution_enabled FROM mcp_servers WHERE owner_id = 'owner-a' AND id = 'mcp-a'"
    ).get();
    assert.equal(server.status, "configured");
    assert.equal(server.execution_enabled, 0);
    assert.equal(database.prepare(
      "SELECT COUNT(*) AS total FROM mcp_events WHERE owner_id = 'owner-a' AND event_type = 'mcp.credential.stored'"
    ).get().total, 1);
    assert.equal(database.prepare(
      "SELECT status FROM action_approvals WHERE owner_id = 'owner-a' AND id = ?"
    ).get(approval.id).status, "consumed");

    const replay = await handleApi(
      request(base + "/api/mcp-servers/mcp-a/credential", "PUT", {
        credential: "replacement-mcp-credential-" + "y".repeat(32), approval_id: approval.id
      }),
      env, "owner-a"
    );
    assert.equal(replay.status, 403);
    assert.equal(database.prepare(
      "SELECT COUNT(*) AS total FROM mcp_server_credentials WHERE owner_id = 'owner-a' AND server_id = 'mcp-a'"
    ).get().total, 1);
    assert.equal(database.prepare(
      "SELECT execution_enabled FROM mcp_servers WHERE owner_id = 'owner-a' AND id = 'mcp-a'"
    ).get().execution_enabled, 0);

    const revokeApprovalResponse = await handleApi(
      request(base + "/api/approvals", "POST", {
        action: "mcp.server.revoke",
        target_type: "mcp_server",
        target_id: "mcp-a",
        risk_level: "destructive",
        environment: "other",
        justification: "Owner approved revocation of this MCP server and removal of its stored credential."
      }),
      env, "owner-a"
    );
    assert.equal(revokeApprovalResponse.status, 201);
    const revokeApproval = await revokeApprovalResponse.json();
    const revokeDecision = await handleApi(
      request(base + "/api/approvals/" + revokeApproval.id + "/decision", "POST", {
        decision: "approved", reason: "Confirmed by the owner."
      }),
      env, "owner-a"
    );
    assert.equal(revokeDecision.status, 200);
    const revoked = await handleApi(
      request(base + "/api/mcp-servers/mcp-a/revoke", "POST", { approval_id: revokeApproval.id }),
      env, "owner-a"
    );
    assert.equal(revoked.status, 200);
    assert.deepEqual(await revoked.json(), { revoked: true, execution_enabled: false });
    assert.equal(database.prepare(
      "SELECT status, execution_enabled FROM mcp_servers WHERE owner_id = 'owner-a' AND id = 'mcp-a'"
    ).get().status, "revoked");
    assert.equal(database.prepare(
      "SELECT COUNT(*) AS total FROM mcp_server_credentials WHERE owner_id = 'owner-a' AND server_id = 'mcp-a'"
    ).get().total, 0);
    assert.equal(database.prepare(
      "SELECT COUNT(*) AS total FROM mcp_events WHERE owner_id = 'owner-a' AND event_type = 'mcp.server.revoked'"
    ).get().total, 1);
    const revokeReplay = await handleApi(
      request(base + "/api/mcp-servers/mcp-a/revoke", "POST", { approval_id: revokeApproval.id }),
      env, "owner-a"
    );
    assert.equal(revokeReplay.status, 403);
    assert.equal(database.prepare(
      "SELECT status FROM mcp_servers WHERE owner_id = 'owner-a' AND id = 'mcp-a'"
    ).get().status, "revoked");
  } finally {
    database.close();
  }
});
