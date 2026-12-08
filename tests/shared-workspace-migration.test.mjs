import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";

const read = (path) => readFile(new URL("../" + path, import.meta.url), "utf8");
const tables = [
  "action_approval_events","action_approvals","admin_account_profiles","admin_audit_events","admin_memberships",
  "admin_notification_preferences","admin_preferences","agent_assignments","agent_events","agent_profiles",
  "ai_model_profiles","ai_office_events","ai_office_handoffs","ai_office_memberships","ai_office_resources",
  "ai_offices","ai_provider_connections","ai_provider_credentials","ai_provider_events","ai_provider_policy",
  "ai_routing_profiles","analytics_snapshots","api_rate_limit_buckets","audit_events","automation_events",
  "automation_run_steps","automation_runs","automation_triggers","automation_versions","automation_workflows",
  "backup_restore_receipts","central_agent_events","central_agent_intakes","central_agent_profiles",
  "conversation_events","conversation_participants","conversations","github_installation_states",
  "knowledge_documents","knowledge_events","knowledge_search_index_documents","knowledge_search_tokens",
  "knowledge_versions","mcp_events","mcp_policy","mcp_server_credentials","mcp_servers","mcp_tools","messages",
  "monitoring_incident_events","monitoring_incidents","orchestration_events","orchestration_plan_steps",
  "orchestration_plans","projects","provider_connections","provider_credentials","provider_sync_state",
  "resource_inventory","task_comments","task_dependencies","task_events","task_run_events","task_runs",
  "task_templates","tasks"
];
const legacyA = "7752c0c5-b541-5312-8390-12f1fbeec116";
const legacyB = "cefa0d78-f9f8-55a4-a036-a011064e4502";
const workspace = "xuq-central-command-center";

function fixture() {
  const db = new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE organizations (
      id TEXT PRIMARY KEY CHECK(length(id) BETWEEN 16 AND 80),
      display_name TEXT NOT NULL,
      status TEXT NOT NULL,
      created_by_subject TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
  `);
  db.exec(`
    CREATE TABLE organization_memberships (
      organization_id TEXT NOT NULL,
      subject_id TEXT NOT NULL,
      role TEXT NOT NULL,
      status TEXT NOT NULL,
      invited_by_subject TEXT,
      joined_at TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY(organization_id, subject_id)
    );
    CREATE TABLE organization_invitations (id TEXT PRIMARY KEY, organization_id TEXT NOT NULL, invitee_email_sha256 TEXT NOT NULL, token_sha256 TEXT NOT NULL UNIQUE, role TEXT NOT NULL, status TEXT NOT NULL, invited_by_subject TEXT NOT NULL, expires_at TEXT NOT NULL, accepted_by_subject TEXT, accepted_at TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE organization_audit_events (id TEXT PRIMARY KEY, organization_id TEXT NOT NULL, actor_subject TEXT NOT NULL, event_type TEXT NOT NULL, target_subject TEXT, details_json TEXT NOT NULL DEFAULT '{}', created_at TEXT DEFAULT CURRENT_TIMESTAMP);
  `);
  for (const name of tables) {
    if (name === "projects") {
      db.exec("CREATE TABLE projects (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL, parent_id TEXT, status TEXT NOT NULL, sort_order INTEGER NOT NULL)");
    } else if (name === "admin_account_profiles") {
      db.exec("CREATE TABLE admin_account_profiles (owner_id TEXT PRIMARY KEY, organization_display_name TEXT NOT NULL DEFAULT 'XûQ')");
    } else if (name === "admin_memberships") {
      db.exec("CREATE TABLE admin_memberships (owner_id TEXT NOT NULL, subject_id TEXT NOT NULL, role TEXT NOT NULL, status TEXT NOT NULL, PRIMARY KEY(owner_id, subject_id))");
    } else if (name === "admin_audit_events") {
      db.exec("CREATE TABLE admin_audit_events (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, actor_id TEXT NOT NULL, event_type TEXT NOT NULL, target_type TEXT NOT NULL, target_id TEXT NOT NULL, details_json TEXT NOT NULL DEFAULT '{}', created_at TEXT DEFAULT CURRENT_TIMESTAMP)");
    } else {
      db.exec(`CREATE TABLE ${name} (owner_id TEXT NOT NULL)`);
    }
  }
  return db;
}

test("shared-workspace migration preserves all 17 project rows and consolidates both owner partitions", async () => {
  const db = fixture();
  try {
    db.exec(await read("migrations/0027_organization_tenant_identity.sql"));
    db.exec(await read("migrations/0028_external_identity_and_sessions.sql"));
    db.prepare("INSERT INTO organizations (id, display_name, status, created_by_subject) VALUES (?, ?, 'active', ?)").run(workspace, "XûQ Central Command Center", "github:12345");

    const insert = db.prepare("INSERT INTO projects (id, owner_id, name, kind, parent_id, status, sort_order) VALUES (?, ?, ?, ?, ?, 'active', ?)");
    const legacyNames = ["XûQ","aûXQént","CheckmaîtréX App","CheckmaîtréX Chess Academy","CheckmaîtréX Chess Club","CheckmaîtréX Media","CheckmaîtréX Official Store","StickX"];
    legacyNames.forEach((name, index) => insert.run("legacy-" + index, legacyA, name, "project", null, index));
    const current = [
      ["current-0","XûQ","business",null],["current-1","aûXQént","system","current-0"],
      ["current-2","CheckmaîtréX","business","current-0"],["current-3","CheckmaîtréX App","project","current-2"],
      ["current-4","CheckmaîtréX Chess Academy","project","current-2"],["current-5","CheckmaîtréX Chess Club","project","current-2"],
      ["current-6","CheckmaîtréX Media","project","current-2"],["current-7","CheckmaîtréX Official Store","project","current-2"],
      ["current-8","StickX","business","current-0"]
    ];
    current.forEach(([id,name,kind,parent], index) => insert.run(id, legacyB, name, kind, parent, index));
    db.prepare("INSERT INTO admin_account_profiles (owner_id) VALUES (?)").run(legacyB);
    db.prepare("INSERT INTO admin_memberships (owner_id, subject_id, role, status) VALUES (?, ?, 'owner', 'active')").run(legacyB, legacyB);

    db.exec(await read("migrations/0029_shared_workspace_owner_partition.sql"));
    db.exec(await read("migrations/0030_shared_workspace_admin_audit_actor.sql"));
    db.prepare("INSERT INTO admin_audit_events (id, owner_id, actor_id, event_type, target_type, target_id) VALUES ('audit-ok', ?, 'github:12345', 'profile.updated', 'profile', ?)").run(workspace, workspace);
    assert.throws(() => db.prepare("INSERT INTO admin_audit_events (id, owner_id, actor_id, event_type, target_type, target_id) VALUES ('audit-denied', ?, 'unverified-actor', 'profile.updated', 'profile', ?)").run(workspace, workspace), /administrative audit actor must be an active workspace member/);

    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM projects WHERE owner_id = ?").get(workspace).n, 17);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM projects WHERE owner_id IN (?, ?)").get(legacyA, legacyB).n, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM projects WHERE owner_id = ? AND status = 'active'").get(workspace).n, 17);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM projects WHERE owner_id = ? AND name = 'CheckmaîtréX App'").get(workspace).n, 2);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM organization_legacy_owner_partitions WHERE organization_id = ?").get(workspace).n, 2);
    assert.equal(db.prepare("SELECT owner_id, subject_id FROM admin_memberships").get().owner_id, workspace);
    assert.equal(db.prepare("SELECT subject_id FROM admin_memberships").get().subject_id, legacyB);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM organization_audit_events WHERE organization_id = ?").get(workspace).n, 1);
  } finally { db.close(); }
});

test("shared-workspace migration fails closed when the canonical workspace is not bootstrapped", async () => {
  const db = fixture();
  try {
    db.exec(await read("migrations/0027_organization_tenant_identity.sql"));
    db.exec(await read("migrations/0028_external_identity_and_sessions.sql"));
    const sql = await read("migrations/0029_shared_workspace_owner_partition.sql");
    assert.throws(() => db.exec(sql), /CHECK constraint failed/);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM projects").get().n, 0);
  } finally { db.close(); }
});

test("shared-workspace migration is safe to replay and does not deduplicate project rows", async () => {
  const db = fixture();
  try {
    db.exec(await read("migrations/0027_organization_tenant_identity.sql"));
    db.exec(await read("migrations/0028_external_identity_and_sessions.sql"));
    db.prepare("INSERT INTO organizations (id, display_name, status, created_by_subject) VALUES (?, ?, 'active', ?)").run(workspace, "XûQ Central Command Center", "github:12345");
    db.prepare("INSERT INTO projects (id, owner_id, name, kind, status, sort_order) VALUES ('p1', ?, 'XûQ', 'business', 'active', 1)").run(legacyA);
    db.prepare("INSERT INTO projects (id, owner_id, name, kind, status, sort_order) VALUES ('p2', ?, 'XûQ', 'business', 'active', 2)").run(legacyB);
    const sql = await read("migrations/0029_shared_workspace_owner_partition.sql");
    db.exec(sql);
    db.exec(sql);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM projects WHERE owner_id = ?").get(workspace).n, 2);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM projects").get().n, 2);
  } finally { db.close(); }
});
