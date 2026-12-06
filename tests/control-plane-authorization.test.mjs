import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("credential and provider-disconnect routes are behind the shared owner-approval boundary", async () => {
  const api = await readFile(new URL("../src/api.ts", import.meta.url), "utf8");
  const helper = await readFile(new URL("../src/operations/control-plane-authorization.ts", import.meta.url), "utf8");
  for (const action of [
    "mcp.credential.store",
    "mcp.credential.revoke",
    "ai_provider.connection.create",
    "ai_provider.credential.store",
    "ai_provider.credential.revoke",
    "provider.connection.create",
    "provider.connection.disconnect",
    "provider.connection.install",
    "mcp.server.review",
    "mcp.server.revoke"
  ]) {
    assert.ok(api.includes(`authorizeCredentialChange("${action}"`), `missing authorization for ${action}`);
  }
  assert.match(api, /request\.headers\.get\("X-Action-Approval-Id"\)/);
  assert.match(helper, /getUsableActionApproval/);
  assert.match(helper, /consumeActionApproval/);
  assert.match(helper, /risk: "sensitive"/);
  assert.match(helper, /targetType: input.targetType/);
  assert.match(helper, /environment: "other"/);
  assert.match(api, /SELECT id FROM mcp_servers WHERE id = \? AND owner_id = \?/);
  assert.match(api, /authorizeCredentialChange\("ai_provider.connection.create", "ai_provider_catalog", provider.key\)/);
  assert.match(api, /getAIProviderDefinition\(providerKey\)/);
  assert.match(api, /authorizeCredentialChange\("provider.connection.install", "provider_catalog", "github"\)/);
  assert.ok(api.includes('path === "/api/github/installations/start"'));
  const providerCreate = api.slice(api.indexOf('path === "/api/provider-connections"'), api.indexOf('const disconnectMatch'));
  assert.ok(providerCreate.indexOf("verifyCloudflareToken") < providerCreate.indexOf('authorizeCredentialChange("provider.connection.create"'), "verify the provider token before consuming approval");
  assert.ok(providerCreate.indexOf('authorizeCredentialChange("provider.connection.create"') < providerCreate.indexOf("storeProviderCredential"), "authorize before persisting provider credentials");
});

test("credential management policy keeps production, staging, paid AI and external execution disabled", async () => {
  const helper = await readFile(new URL("../src/operations/control-plane-authorization.ts", import.meta.url), "utf8");
  assert.match(helper, /stagingWritesEnabled: false/);
  assert.match(helper, /productionWritesEnabled: false/);
  assert.match(helper, /externalExecutionEnabled: false/);
  assert.match(helper, /paidAiEnabled: false/);
});
