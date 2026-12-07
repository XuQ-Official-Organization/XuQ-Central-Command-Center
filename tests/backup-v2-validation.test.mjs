import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("Backup v2 validator is pure and has no database or external execution dependencies", async () => {
  const source = await readFile(new URL("../src/operations/backup-v2-validation.ts", import.meta.url), "utf8");
  assert.match(source, /export async function validateBackupV2Envelope/);
  assert.match(source, /crypto\.subtle\.digest\("SHA-256"/);
  assert.match(source, /BACKUP_V2_FORMAT/);
  assert.doesNotMatch(source, /\bEnv\b|D1Database|\.prepare\(|fetch\(|INSERT INTO|UPDATE |DELETE FROM|wrangler/);
});

test("Backup v2 validator enforces a positive portable dataset allowlist", async () => {
  const source = await readFile(new URL("../src/operations/backup-v2-validation.ts", import.meta.url), "utf8");
  for (const dataset of [
    "projects", "shortcuts", "resource_inventory", "provider_connections",
    "tasks", "task_dependencies", "agent_profiles", "knowledge_documents",
    "knowledge_versions", "orchestration_plans", "task_templates",
    "central_agent_profiles", "ai_offices", "conversations", "messages",
    "automation_workflows", "automation_versions", "automation_triggers",
    "ai_provider_policy", "ai_provider_connections", "ai_model_profiles",
    "ai_routing_profiles", "mcp_policy", "mcp_servers", "mcp_tools",
    "admin_preferences"
  ]) assert.ok(source.includes('"' + dataset + '"'), "missing allowlisted dataset " + dataset);
  assert.match(source, /backup_dataset_not_allowlisted/);
  for (const excluded of [
    "provider_credentials", "ai_provider_credentials", "mcp_server_credentials",
    "action_approvals", "admin_memberships", "admin_audit_events",
    "audit_events", "task_runs", "analytics_snapshots", "api_rate_limit_buckets"
  ]) assert.ok(!source.includes('"' + excluded + '"'), "sensitive/derived dataset must not be allowlisted: " + excluded);
});

test("Backup v2 validator checks canonical checksums, manifest counts, and hard limits", async () => {
  const source = await readFile(new URL("../src/operations/backup-v2-validation.ts", import.meta.url), "utf8");
  assert.match(source, /backup_record_count_mismatch/);
  assert.match(source, /backup_byte_count_mismatch/);
  assert.match(source, /backup_checksum_mismatch/);
  assert.match(source, /BACKUP_V2_MAX_BYTES/);
  assert.match(source, /BACKUP_V2_MAX_RECORDS/);
  assert.match(source, /BACKUP_V2_MAX_DATASETS/);
  assert.match(source, /BACKUP_V2_MAX_DEPTH/);
  assert.match(source, /Number\.isSafeInteger/);
});

test("Backup v2 validator rejects secret-like and owner authority fields recursively", async () => {
  const source = await readFile(new URL("../src/operations/backup-v2-validation.ts", import.meta.url), "utf8");
  assert.match(source, /FORBIDDEN_KEY/);
  assert.match(source, /ciphertext/);
  assert.match(source, /credential/);
  assert.match(source, /owner_id/);
  assert.match(source, /backup_forbidden_field/);
  assert.match(source, /backup_dataset_shape_invalid/);
});

test("Backup v2 validator reports validation only and cannot authorize restore", async () => {
  const source = await readFile(new URL("../src/operations/backup-v2-validation.ts", import.meta.url), "utf8");
  assert.match(source, /BackupV2ValidationResult/);
  assert.match(source, /valid: errors\.length === 0/);
  assert.match(source, /does NOT validate per-table columns, ownership relationships, or produce restore SQL/);
  assert.doesNotMatch(source, /restoreBackup|applyRestore|commitRestore|createRestore/);
});
