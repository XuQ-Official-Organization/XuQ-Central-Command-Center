PRAGMA foreign_keys = ON;

-- This migration consolidates the two audited legacy owner partitions into the
-- single shared XûQ workspace. It preserves every row and all historical actor
-- identifiers. It does not deduplicate or archive same-name project records.
CREATE TABLE IF NOT EXISTS organization_legacy_owner_partitions (
  legacy_owner_id TEXT PRIMARY KEY CHECK(length(legacy_owner_id) BETWEEN 1 AND 255),
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  source_label TEXT NOT NULL CHECK(length(source_label) BETWEEN 1 AND 120),
  row_counts_json TEXT NOT NULL CHECK(json_valid(row_counts_json)),
  migrated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Fail closed unless the canonical workspace was explicitly bootstrapped first.
CREATE TABLE IF NOT EXISTS _xuq_workspace_migration_guard (
  id INTEGER PRIMARY KEY CHECK(id = 1)
);
INSERT INTO _xuq_workspace_migration_guard (id)
SELECT CASE WHEN EXISTS (
  SELECT 1 FROM organizations WHERE id = 'xuq-central-command-center' AND status = 'active'
) THEN 1 ELSE 0 END;
DROP TABLE _xuq_workspace_migration_guard;

INSERT OR IGNORE INTO organization_legacy_owner_partitions
  (legacy_owner_id, organization_id, source_label, row_counts_json)
VALUES
  ('7752c0c5-b541-5312-8390-12f1fbeec116', 'xuq-central-command-center',
   'legacy-project-partition-2026-12-02',
   '{"projects":8,"shortcuts":0,"resource_inventory":0,"other_owner_scoped_rows":0}'),
  ('cefa0d78-f9f8-55a4-a036-a011064e4502', 'xuq-central-command-center',
   'primary-workspace-partition-2026-12-06',
   '{"projects":9,"admin_account_profiles":1,"admin_memberships":1,"admin_notification_preferences":1,"admin_preferences":1,"ai_provider_policy":1,"central_agent_profiles":1,"mcp_policy":1,"shortcuts":0,"resource_inventory":0}');

UPDATE action_approval_events SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE action_approvals SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE admin_account_profiles SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE admin_audit_events SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE admin_memberships SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE admin_notification_preferences SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE admin_preferences SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE agent_assignments SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE agent_events SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE agent_profiles SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE ai_model_profiles SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE ai_office_events SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE ai_office_handoffs SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE ai_office_memberships SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE ai_office_resources SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE ai_offices SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE ai_provider_connections SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE ai_provider_credentials SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE ai_provider_events SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE ai_provider_policy SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE ai_routing_profiles SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE analytics_snapshots SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE api_rate_limit_buckets SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE audit_events SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE automation_events SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE automation_run_steps SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE automation_runs SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE automation_triggers SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE automation_versions SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE automation_workflows SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE backup_restore_receipts SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE central_agent_events SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE central_agent_intakes SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE central_agent_profiles SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE conversation_events SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE conversation_participants SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE conversations SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE github_installation_states SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE knowledge_documents SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE knowledge_events SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE knowledge_search_index_documents SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE knowledge_search_tokens SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE knowledge_versions SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE mcp_events SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE mcp_policy SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE mcp_server_credentials SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE mcp_servers SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE mcp_tools SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE messages SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE monitoring_incident_events SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE monitoring_incidents SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE orchestration_events SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE orchestration_plan_steps SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE orchestration_plans SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE projects SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE provider_connections SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE provider_credentials SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE provider_sync_state SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE resource_inventory SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE task_comments SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE task_dependencies SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE task_events SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE task_run_events SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE task_runs SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE task_templates SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
UPDATE tasks SET owner_id = 'xuq-central-command-center' WHERE owner_id IN ('7752c0c5-b541-5312-8390-12f1fbeec116','cefa0d78-f9f8-55a4-a036-a011064e4502');
