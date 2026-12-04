import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("AI provider policy keeps model execution and paid spending disabled at the database layer", async () => {
  const sql = await readFile(new URL("../migrations/0020_ai_provider_control_plane.sql", import.meta.url), "utf8");
  assert.match(sql, /paid_ai_enabled INTEGER NOT NULL DEFAULT 0 CHECK\(paid_ai_enabled = 0\)/);
  assert.match(sql, /model_execution_enabled INTEGER NOT NULL DEFAULT 0 CHECK\(model_execution_enabled = 0\)/);
  assert.match(sql, /monthly_budget_usd REAL NOT NULL DEFAULT 0 CHECK\(monthly_budget_usd = 0\)/);
  assert.match(sql, /ai_provider_policy_guard_insert/);
  assert.match(sql, /ai_provider_policy_guard_update/);
  assert.match(sql, /ai_provider_connections[\s\S]*?execution_enabled INTEGER NOT NULL DEFAULT 0 CHECK\(execution_enabled = 0\)/);
  assert.match(sql, /ai_model_profiles[\s\S]*?execution_enabled INTEGER NOT NULL DEFAULT 0 CHECK\(execution_enabled = 0\)/);
  assert.match(sql, /ai_routing_profiles[\s\S]*?execution_enabled INTEGER NOT NULL DEFAULT 0 CHECK\(execution_enabled = 0\)/);
});

test("AI provider credentials remain encrypted, owner-bound, and absent from read models", async () => {
  const [sql, service, api, security] = await Promise.all([
    readFile(new URL("../migrations/0020_ai_provider_control_plane.sql", import.meta.url), "utf8"),
    readFile(new URL("../src/ai/providers/service.ts", import.meta.url), "utf8"),
    readFile(new URL("../src/api.ts", import.meta.url), "utf8"),
    readFile(new URL("../docs/SECURITY.md", import.meta.url), "utf8")
  ]);
  assert.match(sql, /ciphertext_b64 TEXT NOT NULL/);
  assert.match(sql, /ai_provider_credentials_owner_insert/);
  assert.match(sql, /ai_provider_connection_credential_ref_guard/);
  assert.match(service, /encryptProviderCredential\(env, ownerId, connectionId, credentialPayload\)/);
  assert.match(service, /SELECT id, provider_key, display_name, account_label, base_url, credential_ref, status, execution_enabled/);
  const readModel = service.slice(service.indexOf("export async function listAIProviderControlPlane"), service.indexOf("const appendAIProviderEvent"));
  assert.doesNotMatch(readModel, /ciphertext_b64|iv_b64|credential_payload/i);
  assert.doesNotMatch(api, /ciphertext_b64|iv_b64/);
  assert.match(api, /credential_stored: true, execution_enabled: false/);
  assert.match(api, /credential_revoked: true, execution_enabled: false/);
  assert.match(security, /Credential payloads must never be logged or returned from API routes/);
});

test("AI model profiles and routing definitions cannot be reassigned or edited in place", async () => {
  const sql = await readFile(new URL("../migrations/0020_ai_provider_control_plane.sql", import.meta.url), "utf8");
  assert.match(sql, /ai_model_profiles_identity_immutable/);
  assert.match(sql, /ai_model_profiles_owner_update/);
  assert.match(sql, /ai_routing_profiles_definition_immutable/);
  assert.match(sql, /ai_routing_profiles_owner_update/);
  assert.match(sql, /json_each\(NEW\.fallback_profile_ids_json\)/);
  assert.match(sql, /AI routing profile versions are immutable/);
});

test("AI provider registry advertises configuration-only providers and never enables execution", async () => {
  const registry = await readFile(new URL("../src/ai/providers/registry.ts", import.meta.url), "utf8");
  for (const provider of ["openai", "anthropic", "google", "cloudflare_workers_ai"]) {
    assert.match(registry, new RegExp('key: "' + provider + '"'));
  }
  assert.match(registry, /executionEnabled: false/);
  assert.match(registry, /catalogStatus: "configuration_only"/);
  assert.match(registry, /export const listAIProviderDefinitions/);
});
