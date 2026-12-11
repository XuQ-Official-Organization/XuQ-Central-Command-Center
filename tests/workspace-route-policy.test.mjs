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

const routeCases = [
  // Owner-only identity, integration credentials, control-plane and destructive restore actions.
  ["POST", "/api/organization/bootstrap", "owner"],
  ["POST", "/api/organization/legacy-data-migration/apply", "owner"],
  ["POST", "/api/import/restore", "owner"],
  ["POST", "/api/import", "owner"],
  ["POST", "/api/import/preview", "viewer"],
  ["POST", "/api/approvals/example/decision", "owner"],
  ["POST", "/api/provider-connections", "owner"],
  ["POST", "/api/provider-connections/verify", "owner"],
  ["DELETE", "/api/provider-connections/connection-1", "owner"],
  ["POST", "/api/provider-connections/connection-1/check", "owner"],
  ["POST", "/api/provider-connections/connection-1/discover", "owner"],
  ["POST", "/api/ai-provider-connections", "owner"],
  ["PUT", "/api/ai-provider-connections/connection-1/credential", "owner"],
  ["DELETE", "/api/ai-provider-connections/connection-1/credential", "owner"],
  ["POST", "/api/ai-provider-connections/connection-1/verify", "owner"],
  ["POST", "/api/ai-model-profiles", "owner"],
  ["POST", "/api/ai-routing-profiles", "owner"],
  ["POST", "/api/mcp/servers", "owner"],
  ["POST", "/api/mcp-servers", "owner"],
  ["PUT", "/api/mcp/servers/server-1/credential", "owner"],
  ["DELETE", "/api/mcp-servers/server-1/credential", "owner"],
  ["PUT", "/api/mcp-servers/server-1/credential", "owner"],
  ["PUT", "/api/mcp/servers/server-1/credential", "owner"],
  ["DELETE", "/api/mcp/servers/server-1/credential", "owner"],
  ["PATCH", "/api/mcp/servers/server-1/trust", "owner"],
  ["POST", "/api/mcp/servers/server-1/revoke", "owner"],
  ["POST", "/api/mcp-servers/server-1/revoke", "owner"],
  ["POST", "/api/mcp/servers/server-1/tools", "owner"],
  ["POST", "/api/mcp-servers/server-1/tools", "owner"],
  ["GET", "/api/github/installations/callback", "owner"],
  ["POST", "/api/github/installations/start", "owner"],

  // AI Workforce governance records and restore operations are owner-only.
  ["POST", "/api/agents/agent-1/versions", "owner"],
  ["POST", "/api/agent-versions/version-1/restore", "owner"],
  ["POST", "/api/agents/agent-1/permissions", "owner"],
  ["PATCH", "/api/agent-permissions/permission-1", "owner"],
  ["POST", "/api/agents/agent-1/trust-assessments", "owner"],
  ["POST", "/api/agents/agent-1/recovery-cases", "owner"],
  ["PATCH", "/api/agent-recovery-cases/case-1", "owner"],

  // Sensitive approval queues are visible only to workspace Owners.
  ["GET", "/api/export", "owner"],
  ["GET", "/api/organization/legacy-data-migration/preview", "owner"],
  ["GET", "/api/organization/legacy-data-migration/preview", "owner"],
  ["GET", "/api/approvals", "owner"],
  ["GET", "/api/approval-events", "owner"],
  // Operational credential and governance metadata is administrator-only.
  ["GET", "/api/agent-governance", "administrator"],
  ["GET", "/api/security/credential-vault-status", "administrator"],
  ["GET", "/api/provider-sync-state", "administrator"],

  // Administrator-only organization membership and administrative settings.
  ["GET", "/api/organizations/1234567890abcdef/invitations", "administrator"],
  ["POST", "/api/organizations/1234567890abcdef/invitations", "administrator"],
  ["DELETE", "/api/organizations/1234567890abcdef/invitations/invitation-1", "administrator"],
  ["GET", "/api/organizations/1234567890abcdef/members", "administrator"],
  ["PATCH", "/api/organizations/1234567890abcdef/members", "administrator"],
  ["GET", "/api/organizations/1234567890abcdef/audit-events", "administrator"],
  ["GET", "/api/audit-events", "administrator"],
  ["GET", "/api/audit-events/export", "administrator"],
  ["PATCH", "/api/admin/profile", "administrator"],
  ["PATCH", "/api/admin/preferences", "administrator"],
  ["PATCH", "/api/admin/notifications", "administrator"],

  // Operator workflow actions remain available; sensitive execution is separately gated.
  ["POST", "/api/organization-invitations/accept", "viewer"],
  ["POST", "/api/tasks", "operator"],
  ["PATCH", "/api/tasks/task-1", "operator"],
  ["POST", "/api/task-templates", "operator"],
  ["DELETE", "/api/task-templates/template-1", "operator"],
  ["POST", "/api/task-templates/template-1/tasks", "operator"],
  ["POST", "/api/tasks/task-1/comments", "operator"],
  ["POST", "/api/tasks/task-1/runs", "operator"],
  ["PATCH", "/api/task-runs/run-1", "operator"],
  ["POST", "/api/tasks/task-1/dependencies", "operator"],
  ["PATCH", "/api/monitoring/incidents/incident-1", "operator"],
  ["POST", "/api/monitoring/evaluate", "operator"],
  ["POST", "/api/analytics/snapshots", "operator"],
  ["POST", "/api/automations", "operator"],
  ["POST", "/api/automations/workflow-1/runs", "operator"],
  ["POST", "/api/automations/workflow-1/versions", "operator"],
  ["POST", "/api/automations/workflow-1/triggers", "operator"],
  ["PATCH", "/api/automations/workflow-1", "operator"],
  ["POST", "/api/automation-runs/run-1/cancel", "operator"],
  ["POST", "/api/conversations", "operator"],
  ["POST", "/api/conversations/conversation-1/messages", "operator"],
  ["POST", "/api/conversations/conversation-1/read", "operator"],
  ["PATCH", "/api/conversations/conversation-1", "operator"],
  ["POST", "/api/ai-offices", "operator"],
  ["POST", "/api/ai-offices/office-1/members", "operator"],
  ["POST", "/api/ai-offices/office-1/resources", "operator"],
  ["PATCH", "/api/ai-offices/office-1", "operator"],
  ["PATCH", "/api/ai-office-memberships/member-1", "operator"],
  ["PATCH", "/api/ai-office-handoffs/handoff-1", "operator"],
  ["POST", "/api/ai-office-handoffs", "operator"],
  ["POST", "/api/central-agent/intakes", "operator"],
  ["POST", "/api/orchestration-plans", "operator"],
  ["PATCH", "/api/orchestration-plans/plan-1", "operator"],
  ["POST", "/api/agents", "operator"],
  ["PATCH", "/api/agents/agent-1", "operator"],
  ["POST", "/api/tasks/task-1/assignment", "operator"],
  ["PATCH", "/api/agent-assignments/assignment-1", "operator"],
  ["POST", "/api/knowledge/index/backfill", "administrator"],
  ["POST", "/api/knowledge/index/verify", "administrator"],
  ["POST", "/api/knowledge", "operator"],
  ["PATCH", "/api/knowledge/document-1", "operator"],
  ["POST", "/api/knowledge/document-1/versions/version-1/restore", "operator"],
  ["POST", "/api/approvals", "operator"],
  ["PATCH", "/api/resources/resource-1/workspace", "operator"],
  ["PATCH", "/api/resources/resource-1/lifecycle", "operator"],
  ["PUT", "/api/projects/project-1/dependencies", "operator"],
  ["POST", "/api/projects", "operator"],
  ["PATCH", "/api/projects/project-1", "operator"],
  ["DELETE", "/api/projects/project-1", "owner"],
  ["POST", "/api/shortcuts", "operator"],
  ["PATCH", "/api/shortcuts/shortcut-1", "operator"],
  ["DELETE", "/api/shortcuts/shortcut-1", "operator"],
];

test("viewers can read but cannot mutate workspace data", async () => {
  const { authorizeWorkspaceRoute } = await load();
  assert.equal(authorizeWorkspaceRoute("GET", "/api/projects", "viewer").allowed, true);
  assert.equal(authorizeWorkspaceRoute("POST", "/api/tasks", "viewer").reason, "read_only_role");
  assert.equal(authorizeWorkspaceRoute("POST", "/api/import/preview", "viewer").allowed, true);
});

test("route mutation inventory has an explicit role outcome for every covered endpoint", async () => {
  const { authorizeWorkspaceRoute } = await load();
  assert.ok(routeCases.length >= 65, "route inventory unexpectedly lost coverage");
  for (const [method, path, requiredRole] of routeCases) {
    for (const role of ["viewer", "operator", "administrator", "owner"]) {
      const decision = authorizeWorkspaceRoute(method, path, role);
      const expectedAllowed = requiredRole === "viewer"
        ? ["viewer", "operator", "administrator", "owner"].includes(role)
        : requiredRole === "operator"
          ? ["operator", "administrator", "owner"].includes(role)
          : requiredRole === "administrator"
            ? ["administrator", "owner"].includes(role)
            : role === "owner";
      assert.equal(
        decision.allowed,
        expectedAllowed,
        `${method} ${path} should require ${requiredRole}; role=${role}, reason=${decision.reason}`
      );
    }
  }
});

test("operators can run normal workflows but cannot administer memberships or change credentials", async () => {
  const { authorizeWorkspaceRoute } = await load();
  assert.equal(authorizeWorkspaceRoute("POST", "/api/tasks", "operator").allowed, true);
  assert.equal(authorizeWorkspaceRoute("PATCH", "/api/organizations/1234567890abcdef/members", "operator").reason, "administrator_required");
  assert.equal(authorizeWorkspaceRoute("POST", "/api/provider-connections", "operator").reason, "owner_required");
  assert.equal(authorizeWorkspaceRoute("POST", "/api/mcp/servers/server-1/credential", "operator").reason, "owner_required");
  assert.equal(authorizeWorkspaceRoute("POST", "/api/approvals/example/decision", "operator").reason, "owner_required");
});

test("project deletion requires an Owner and is denied to every non-owner role", async () => {
  const { authorizeWorkspaceRoute } = await load();
  for (const role of ["viewer", "operator", "administrator"]) {
    assert.equal(authorizeWorkspaceRoute("DELETE", "/api/projects/project-1", role).allowed, false);
    assert.equal(authorizeWorkspaceRoute("DELETE", "/api/projects/project-1", role).reason, "owner_required");
  }
  assert.equal(authorizeWorkspaceRoute("DELETE", "/api/projects/project-1", "owner").allowed, true);
});

test("administrators can manage organization membership but cannot perform owner-only operations", async () => {
  const { authorizeWorkspaceRoute } = await load();
  assert.equal(authorizeWorkspaceRoute("PATCH", "/api/organizations/1234567890abcdef/members", "administrator").allowed, true);
  assert.equal(authorizeWorkspaceRoute("POST", "/api/organization-invitations", "administrator").allowed, true);
  assert.equal(authorizeWorkspaceRoute("PATCH", "/api/admin/preferences", "administrator").allowed, true);
  assert.equal(authorizeWorkspaceRoute("POST", "/api/knowledge/index/backfill", "operator").reason, "administrator_required");
  assert.equal(authorizeWorkspaceRoute("POST", "/api/knowledge/index/verify", "operator").reason, "administrator_required");
  assert.equal(authorizeWorkspaceRoute("POST", "/api/provider-connections", "administrator").reason, "owner_required");
  assert.equal(authorizeWorkspaceRoute("POST", "/api/approvals/example/decision", "administrator").reason, "owner_required");
});

test("owner-only GitHub callback remains protected even though it uses GET", async () => {
  const { authorizeWorkspaceRoute } = await load();
  assert.equal(authorizeWorkspaceRoute("GET", "/api/github/installations/callback", "operator").reason, "owner_required");
  assert.equal(authorizeWorkspaceRoute("GET", "/api/github/installations/callback", "owner").allowed, true);
});

test("preflight remains available and owners can perform every route", async () => {
  const { authorizeWorkspaceRoute } = await load();
  assert.equal(authorizeWorkspaceRoute("OPTIONS", "/api/provider-connections", "viewer").allowed, true);
  assert.equal(authorizeWorkspaceRoute("DELETE", "/api/provider-connections/connection-1", "owner").allowed, true);
});


test("workspace bootstrap is owner-only for every HTTP method", async () => {
  const { authorizeWorkspaceRoute } = await load();
  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
    assert.equal(authorizeWorkspaceRoute(method, "/api/organization/bootstrap", "owner").allowed, true);
    assert.equal(authorizeWorkspaceRoute(method, "/api/organization/bootstrap", "administrator").reason, "owner_required");
    assert.equal(authorizeWorkspaceRoute(method, "/api/organization/bootstrap", "operator").reason, "owner_required");
    assert.equal(authorizeWorkspaceRoute(method, "/api/organization/bootstrap", "viewer").reason, "owner_required");
  }
});


test("unclassified mutation routes fail closed for every non-owner role", async () => {
  const { authorizeWorkspaceRoute } = await load();
  for (const role of ["viewer", "operator", "administrator"]) {
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      const decision = authorizeWorkspaceRoute(method, "/api/unregistered/side-effect", role);
      assert.equal(decision.allowed, false, `unknown ${method} mutation must be denied for ${role}`);
      assert.equal(
        decision.reason,
        role === "viewer" ? "read_only_role" : "owner_required",
        `unknown ${method} mutation should fail closed for ${role}`
      );
    }
  }
  assert.equal(authorizeWorkspaceRoute("GET", "/api/unregistered/read", "viewer").allowed, true);
  assert.equal(authorizeWorkspaceRoute("OPTIONS", "/api/unregistered/write", "viewer").allowed, true);
});

test("known operator routes remain explicitly allowed while nearby unknown paths are denied", async () => {
  const { authorizeWorkspaceRoute } = await load();
  assert.equal(authorizeWorkspaceRoute("POST", "/api/tasks", "operator").allowed, true);
  assert.equal(authorizeWorkspaceRoute("PATCH", "/api/tasks/task-1", "operator").allowed, true);
  assert.equal(authorizeWorkspaceRoute("POST", "/api/tasks/task-1/unknown-action", "operator").reason, "owner_required");
  assert.equal(authorizeWorkspaceRoute("POST", "/api/knowledge/document-1/versions/version-1/restore", "operator").allowed, true);
  assert.equal(authorizeWorkspaceRoute("POST", "/api/knowledge/document-1/versions/version-1/publish", "operator").reason, "owner_required");
});


test("notification read actions are self-service for every active workspace role", async () => {
  const { authorizeWorkspaceRoute } = await load();
  for (const role of ["owner", "administrator", "operator", "viewer"]) {
    assert.equal(authorizeWorkspaceRoute("GET", "/api/notifications", role).allowed, true);
    assert.equal(authorizeWorkspaceRoute("POST", "/api/notifications/read-all", role).allowed, true);
    assert.equal(authorizeWorkspaceRoute("POST", "/api/notifications/notification-1/read", role).allowed, true);
  }
  assert.equal(authorizeWorkspaceRoute("POST", "/api/notifications/notification-1/archive", "owner").allowed, true);
  for (const role of ["administrator", "operator", "viewer"]) {
    assert.equal(authorizeWorkspaceRoute("POST", "/api/notifications/notification-1/archive", role).allowed, false);
  }
});

test("announcement publishing and audit are restricted to administrators and Owners", async () => {
  const { authorizeWorkspaceRoute } = await load();
  assert.equal(authorizeWorkspaceRoute("GET", "/api/announcements", "viewer").allowed, true);
  for (const [method, path] of [
    ["POST", "/api/announcements"],
    ["PATCH", "/api/announcements/announcement-1"],
    ["POST", "/api/announcements/announcement-1/publish"],
    ["POST", "/api/announcements/announcement-1/archive"],
    ["GET", "/api/announcements/announcement-1/events"]
  ]) {
    assert.equal(authorizeWorkspaceRoute(method, path, "owner").allowed, true);
    assert.equal(authorizeWorkspaceRoute(method, path, "administrator").allowed, true);
    assert.equal(authorizeWorkspaceRoute(method, path, "operator").reason, "administrator_required");
    assert.equal(authorizeWorkspaceRoute(method, path, "viewer").reason, "administrator_required");
  }
});

test("admin control-plane overview is restricted to administrators and owners", async () => {
  const { authorizeWorkspaceRoute } = await load();
  for (const path of ["/api/admin", "/api/admin/overview"]) {
    assert.equal(authorizeWorkspaceRoute("GET", path, "owner").allowed, true);
    assert.equal(authorizeWorkspaceRoute("GET", path, "administrator").allowed, true);
    assert.equal(authorizeWorkspaceRoute("GET", path, "operator").reason, "administrator_required");
    assert.equal(authorizeWorkspaceRoute("GET", path, "viewer").reason, "administrator_required");
  }
});


test("every literal API route denies Viewer mutations unless explicitly public-safe or self-service", async () => {
  const { authorizeWorkspaceRoute } = await load();
  const apiSource = await readFile(new URL("../src/api.ts", import.meta.url), "utf8");
  const routePaths = [...new Set(
    [...apiSource.matchAll(/\bpath\s*(?:===|\.startsWith\()\s*["'](\/api\/[^"']+)["']/g)]
      .map((match) => match[1])
  )];
  assert.ok(routePaths.length >= 60, `API route inventory unexpectedly shrank: ${routePaths.length}`);

  const viewerMutationAllowlist = new Set([
    "POST /api/import/preview",
    "POST /api/organization-invitations/accept",
    "POST /api/notifications/read-all"
  ]);

  assert.equal(authorizeWorkspaceRoute("POST", "/api/notifications/notification-1/read", "viewer").allowed, true);

  for (const path of routePaths) {
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      const decision = authorizeWorkspaceRoute(method, path, "viewer");
      const key = method + " " + path;
      assert.equal(
        decision.allowed,
        viewerMutationAllowlist.has(key),
        `${key} must be denied to Viewer unless explicitly listed as a safe exception; reason=${decision.reason}`
      );
    }
    assert.equal(authorizeWorkspaceRoute("GET", path, "owner").allowed, true);
  }
});

test("failed manual task-run retry is an Operator mutation and remains read-only for Viewers", async () => {
  const { authorizeWorkspaceRoute } = await load();
  const path = "/api/task-runs/run-123/retry";
  assert.equal(authorizeWorkspaceRoute("POST", path, "owner").allowed, true);
  assert.equal(authorizeWorkspaceRoute("POST", path, "administrator").allowed, true);
  assert.equal(authorizeWorkspaceRoute("POST", path, "operator").allowed, true);
  assert.equal(authorizeWorkspaceRoute("POST", path, "viewer").reason, "read_only_role");
});
test("dynamic sensitive routes enforce owner and administrator boundaries", async () => {
  const { authorizeWorkspaceRoute } = await load();
  const ownerOnly = [
    ["PUT", "/api/mcp/servers/server-1/credential"],
    ["POST", "/api/mcp-servers/server-1/revoke"],
    ["POST", "/api/mcp-servers/server-1/tools"],
    ["PUT", "/api/ai-provider-connections/connection-1/credential"],
    ["DELETE", "/api/projects/project-1"],
    ["POST", "/api/provider-connections/connection-1/check"],
    ["POST", "/api/approvals/approval-1/decision"]
  ];
  for (const [method, path] of ownerOnly) {
    for (const role of ["administrator", "operator", "viewer"]) {
      assert.equal(
        authorizeWorkspaceRoute(method, path, role).reason,
        "owner_required",
        `${role} must not perform owner-only ${method} ${path}`
      );
    }
    assert.equal(authorizeWorkspaceRoute(method, path, "owner").allowed, true);
  }

  const administratorOnly = [
    ["DELETE", "/api/organizations/org-123456789012/invitations/invite-1"],
    ["PATCH", "/api/organizations/org-123456789012/members/member-1"]
  ];
  for (const [method, path] of administratorOnly) {
    assert.equal(authorizeWorkspaceRoute(method, path, "owner").allowed, true);
    assert.equal(authorizeWorkspaceRoute(method, path, "administrator").allowed, true);
    for (const role of ["operator", "viewer"]) {
      assert.equal(
        authorizeWorkspaceRoute(method, path, role).reason,
        "administrator_required",
        `${role} must not perform administrator-only ${method} ${path}`
      );
    }
  }
});


test("legacy workspace migration preview is Owner-only", async () => {
  const { authorizeWorkspaceRoute } = await load();
  for (const role of ["viewer", "operator", "administrator"]) {
    assert.equal(authorizeWorkspaceRoute("GET", "/api/organization/legacy-data-migration/preview", role).reason, "owner_required");
  }
  assert.equal(authorizeWorkspaceRoute("GET", "/api/organization/legacy-data-migration/preview", "owner").allowed, true);
});

test("sensitive approval and credential governance reads require elevated roles", async () => {
  const { authorizeWorkspaceRoute } = await load();
  for (const path of ["/api/approvals", "/api/approval-events"]) {
    for (const role of ["viewer", "operator", "administrator"]) {
      assert.equal(authorizeWorkspaceRoute("GET", path, role).reason, "owner_required");
    }
    assert.equal(authorizeWorkspaceRoute("GET", path, "owner").allowed, true);
  }
  for (const path of ["/api/agent-governance", "/api/security/credential-vault-status", "/api/provider-sync-state"]) {
    for (const role of ["viewer", "operator"]) {
      assert.equal(authorizeWorkspaceRoute("GET", path, role).reason, "administrator_required");
    }
    assert.equal(authorizeWorkspaceRoute("GET", path, "administrator").allowed, true);
    assert.equal(authorizeWorkspaceRoute("GET", path, "owner").allowed, true);
  }
  assert.equal(authorizeWorkspaceRoute("GET", "/api/projects", "viewer").allowed, true);
});

test("security event correlation is restricted to administrators and Owners", async () => {
  const { authorizeWorkspaceRoute } = await load();
  assert.equal(authorizeWorkspaceRoute("GET", "/api/security/events", "owner").allowed, true);
  assert.equal(authorizeWorkspaceRoute("GET", "/api/security/events", "administrator").allowed, true);
  assert.equal(authorizeWorkspaceRoute("GET", "/api/security/events", "operator").reason, "administrator_required");
  assert.equal(authorizeWorkspaceRoute("GET", "/api/security/events", "viewer").reason, "administrator_required");
});


test("security incident records, history and lifecycle are restricted to administrators and Owners", async () => {
  const { authorizeWorkspaceRoute } = await load();
  const routes = [
    ["GET", "/api/security/incidents"],
    ["POST", "/api/security/incidents"],
    ["PATCH", "/api/security/incidents/incident-1"],
    ["GET", "/api/security/incidents/incident-1/events"]
  ];
  for (const [method, path] of routes) {
    assert.equal(authorizeWorkspaceRoute(method, path, "owner").allowed, true);
    assert.equal(authorizeWorkspaceRoute(method, path, "administrator").allowed, true);
    assert.equal(authorizeWorkspaceRoute(method, path, "operator").reason, "administrator_required");
    assert.equal(authorizeWorkspaceRoute(method, path, "viewer").reason, "administrator_required");
  }
});


test("Security incident assignment, notes and response history remain administrator-only", async () => {
  const { authorizeWorkspaceRoute } = await load();
  for (const [method, path] of [
    ["POST", "/api/security/incidents/incident-1/assign"],
    ["POST", "/api/security/incidents/incident-1/notes"],
    ["GET", "/api/security/incidents/incident-1/events"]
  ]) {
    assert.equal(authorizeWorkspaceRoute(method, path, "owner").allowed, true);
    assert.equal(authorizeWorkspaceRoute(method, path, "administrator").allowed, true);
    assert.equal(authorizeWorkspaceRoute(method, path, "operator").reason, "administrator_required");
    assert.equal(authorizeWorkspaceRoute(method, path, "viewer").reason, "administrator_required");
  }
});

test("AI provider credential verification is Owner-only", async () => {
  const { authorizeWorkspaceRoute } = await load();
  const path = "/api/ai-provider-connections/connection-1/verify";
  assert.equal(authorizeWorkspaceRoute("POST", path, "owner").allowed, true);
  for (const role of ["administrator", "operator", "viewer"]) {
    assert.equal(authorizeWorkspaceRoute("POST", path, role).reason, "owner_required");
  }
});
