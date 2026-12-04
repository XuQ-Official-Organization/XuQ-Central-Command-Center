import test from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";
import { readFile } from "node:fs/promises";

const loadPolicy = async () => {
  const source = await readFile(new URL("../src/operations/action-policy.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 }
  }).outputText;
  return import("data:text/javascript;base64," + Buffer.from(compiled).toString("base64"));
};

const base = () => ({
  ownerId: "owner-1",
  actorId: "owner-1",
  connectionOwnerId: "owner-1",
  connectionStatus: "connected",
  grantedCapabilities: ["read", "deploy", "database:write", "mcp:execute", "ai:paid"],
  requiredCapability: "read",
  action: "resource.inspect",
  targetId: "resource-1",
  risk: "read",
  environment: "production",
  flags: {
    stagingWritesEnabled: false,
    productionWritesEnabled: false,
    externalExecutionEnabled: false,
    paidAiEnabled: false
  },
  now: 1_800_000_000_000
});

const approval = (overrides = {}) => ({
  id: "approval-1",
  ownerId: "owner-1",
  actorId: "owner-1",
  action: "resource.deploy",
  targetId: "resource-1",
  approvedAt: 1_799_999_900_000,
  expiresAt: 1_800_000_060_000,
  consumedAt: null,
  ...overrides
});

test("read-only actions are allowed only for the owning connected account and granted capability", async () => {
  const { evaluateActionPolicy } = await loadPolicy();
  assert.deepEqual(evaluateActionPolicy(base()), { allowed: true, reasonCode: "allowed_read" });
  assert.equal(evaluateActionPolicy({ ...base(), connectionOwnerId: "other-owner" }).reasonCode, "owner_mismatch");
  assert.equal(evaluateActionPolicy({ ...base(), connectionStatus: "disconnected" }).reasonCode, "connection_unavailable");
  assert.equal(evaluateActionPolicy({ ...base(), requiredCapability: "secret:read" }).reasonCode, "capability_not_granted");
});

test("every non-read action requires an exact, explicit, unexpired and unused approval", async () => {
  const { evaluateActionPolicy } = await loadPolicy();
  const input = { ...base(), requiredCapability: "deploy", action: "resource.deploy", risk: "reversible", environment: "development" };
  assert.equal(evaluateActionPolicy(input).reasonCode, "explicit_approval_required");
  assert.equal(evaluateActionPolicy({ ...input, approval: approval({ targetId: "other-resource" }) }).reasonCode, "approval_mismatch");
  assert.equal(evaluateActionPolicy({ ...input, approval: approval({ actorId: "other-actor" }) }).reasonCode, "approval_mismatch");
  assert.equal(evaluateActionPolicy({ ...input, approval: approval({ action: "resource.delete" }) }).reasonCode, "approval_mismatch");
  assert.equal(evaluateActionPolicy({ ...input, approval: approval({ consumedAt: 1_799_999_999_000 }) }).reasonCode, "approval_already_consumed");
  assert.equal(evaluateActionPolicy({ ...input, approval: approval({ expiresAt: 1_799_999_999_999 }) }).reasonCode, "approval_expired");
  assert.deepEqual(evaluateActionPolicy({ ...input, approval: approval() }), { allowed: true, reasonCode: "allowed_approved_action" });
});

test("staging and production writes remain separately disabled until explicitly enabled", async () => {
  const { evaluateActionPolicy } = await loadPolicy();
  const baseWrite = { ...base(), requiredCapability: "database:write", action: "database.migrate", risk: "sensitive", approval: approval({ action: "database.migrate" }) };
  assert.equal(evaluateActionPolicy({ ...baseWrite, environment: "staging" }).reasonCode, "staging_writes_disabled");
  assert.equal(evaluateActionPolicy({ ...baseWrite, environment: "production" }).reasonCode, "production_writes_disabled");
  assert.equal(evaluateActionPolicy({ ...baseWrite, environment: "development", risk: "production" }).reasonCode, "production_writes_disabled");
  assert.equal(evaluateActionPolicy({ ...baseWrite, environment: "development" }).reasonCode, "allowed_approved_action");
  assert.equal(evaluateActionPolicy({ ...baseWrite, environment: "staging", flags: { ...baseWrite.flags, stagingWritesEnabled: true } }).reasonCode, "allowed_approved_action");
});

test("external execution and paid AI require both an explicit approval and their independent feature gates", async () => {
  const { evaluateActionPolicy } = await loadPolicy();
  const external = { ...base(), requiredCapability: "mcp:execute", action: "mcp.run", risk: "external_execution", environment: "development", approval: approval({ action: "mcp.run" }) };
  assert.equal(evaluateActionPolicy(external).reasonCode, "external_execution_disabled");
  assert.equal(evaluateActionPolicy({ ...external, flags: { ...external.flags, externalExecutionEnabled: true } }).reasonCode, "allowed_approved_action");
  const paid = { ...base(), requiredCapability: "ai:paid", action: "ai.invoke_paid", risk: "paid_ai", environment: "development", approval: approval({ action: "ai.invoke_paid" }) };
  assert.equal(evaluateActionPolicy(paid).reasonCode, "paid_ai_disabled");
  assert.equal(evaluateActionPolicy({ ...paid, flags: { ...paid.flags, paidAiEnabled: true } }).reasonCode, "allowed_approved_action");
});

test("action policy rejects future-dated approval timestamps", async () => {
  const { evaluateActionPolicy } = await loadPolicy();
  const input = { ...base(), requiredCapability: "deploy", action: "resource.deploy", risk: "reversible", environment: "development", approval: approval({ approvedAt: 1_800_000_000_001 }) };
  assert.equal(evaluateActionPolicy(input).reasonCode, "approval_expired");
});
