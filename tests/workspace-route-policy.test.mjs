import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

let instance = 0;
const load = async () => {
  const source = await readFile(new URL("../src/security/workspace-route-policy.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 }
  }).outputText;
  return import("data:text/javascript;base64," + Buffer.from(compiled).toString("base64") + "#" + (++instance));
};

test("viewers can read but cannot mutate workspace data", async () => {
  const { authorizeWorkspaceRoute } = await load();
  assert.equal(authorizeWorkspaceRoute("GET", "/api/projects", "viewer").allowed, true);
  assert.equal(authorizeWorkspaceRoute("POST", "/api/tasks", "viewer").reason, "read_only_role");
});

test("operators can operate normal modules but cannot administer memberships or change credentials", async () => {
  const { authorizeWorkspaceRoute } = await load();
  assert.equal(authorizeWorkspaceRoute("POST", "/api/tasks", "operator").allowed, true);
  assert.equal(authorizeWorkspaceRoute("PATCH", "/api/organizations/xuq-central-command-center/members", "operator").reason, "administrator_required");
  assert.equal(authorizeWorkspaceRoute("POST", "/api/provider-connections", "operator").reason, "owner_required");
  assert.equal(authorizeWorkspaceRoute("POST", "/api/mcp/servers/x/credential", "operator").reason, "owner_required");
  assert.equal(authorizeWorkspaceRoute("POST", "/api/approvals/a/decision", "operator").reason, "owner_required");
});

test("administrators can manage organization members but cannot approve owner-only operations", async () => {
  const { authorizeWorkspaceRoute } = await load();
  assert.equal(authorizeWorkspaceRoute("PATCH", "/api/organizations/xuq-central-command-center/members", "administrator").allowed, true);
  assert.equal(authorizeWorkspaceRoute("POST", "/api/organization-invitations", "administrator").allowed, true);
  assert.equal(authorizeWorkspaceRoute("PATCH", "/api/admin/preferences", "administrator").allowed, true);
  assert.equal(authorizeWorkspaceRoute("POST", "/api/provider-connections", "administrator").reason, "owner_required");
  assert.equal(authorizeWorkspaceRoute("POST", "/api/approvals/a/decision", "administrator").reason, "owner_required");
});

test("owner-only GitHub installation callback is protected even though it uses GET", async () => {
  const { authorizeWorkspaceRoute } = await load();
  assert.equal(authorizeWorkspaceRoute("GET", "/api/github/installations/callback", "operator").reason, "owner_required");
  assert.equal(authorizeWorkspaceRoute("GET", "/api/github/installations/callback", "owner").allowed, true);
});

test("preflight remains available and owners can perform every route", async () => {
  const { authorizeWorkspaceRoute } = await load();
  assert.equal(authorizeWorkspaceRoute("OPTIONS", "/api/provider-connections", "viewer").allowed, true);
  assert.equal(authorizeWorkspaceRoute("DELETE", "/api/provider-connections/x", "owner").allowed, true);
});
