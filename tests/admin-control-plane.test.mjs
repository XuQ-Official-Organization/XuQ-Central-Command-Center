import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("Administration schema defines owner-scoped profile, preferences, role permissions, and audit records", async () => {
  const sql = await readFile(new URL("../migrations/0022_administration_control_plane.sql", import.meta.url), "utf8");
  for (const table of ["admin_account_profiles", "admin_preferences", "admin_notification_preferences", "admin_role_permissions", "admin_memberships", "admin_audit_events"]) {
    assert.ok(sql.includes("CREATE TABLE IF NOT EXISTS " + table));
  }
  assert.match(sql, /PRIMARY KEY\(owner_id, subject_id\)/);
  assert.match(sql, /role IN \('owner','administrator','operator','viewer'\)/);
  assert.match(sql, /admin_owner_role_immutable/);
  assert.match(sql, /admin_owner_membership_no_delete/);
  assert.match(sql, /idx_admin_single_owner_membership/);
  assert.match(sql, /admin_audit_events_actor_owner_guard/);
  assert.match(sql, /administrative audit actor must be an active owner-scoped member/);
  assert.match(sql, /admin_audit_events_no_update/);
  assert.match(sql, /admin_audit_events_no_delete/);
  assert.match(sql, /role permission definitions are immutable/);
});

test("Administration services seed only the authenticated owner and validate bounded preferences", async () => {
  const service = await readFile(new URL("../src/operations/admin-service.ts", import.meta.url), "utf8");
  assert.match(service, /INSERT OR IGNORE INTO admin_memberships \(owner_id, subject_id, role, status, created_by\) VALUES \(\?, \?, 'owner', 'active', \?\)/);
  assert.match(service, /WHERE owner_id = \?/);
  assert.match(service, /Intl\.DateTimeFormat/);
  assert.match(service, /admin_preferences_invalid/);
  assert.match(service, /admin_notifications_invalid/);
  assert.match(service, /admin\.profile\.updated/);
  assert.match(service, /admin\.preferences\.updated/);
  assert.match(service, /admin\.notifications\.updated/);
  assert.match(service, /membership_management_enabled: false/);
  assert.doesNotMatch(service, /inviteMember|sendEmail|fetch\(/i);
});

test("Administration APIs expose only owner-scoped profile and preference updates", async () => {
  const api = await readFile(new URL("../src/api.ts", import.meta.url), "utf8");
  assert.match(api, /path === "\/api\/admin\/profile"/);
  assert.match(api, /path === "\/api\/admin\/preferences"/);
  assert.match(api, /path === "\/api\/admin\/notifications"/);
  assert.match(api, /getAdminControlPlane\(env, ownerId\)/);
  assert.match(api, /updateAdminPreferences\(env, ownerId, ownerId/);
  assert.match(api, /updateAdminNotifications\(env, ownerId, ownerId/);
  assert.match(api, /typeof value !== "boolean"/);
});

test("Administration view is wired into the Android-responsive workspace and synchronized source assets", async () => {
  const [html, app, appAsset, css, cssAsset] = await Promise.all([
    readFile(new URL("../public/index.html", import.meta.url), "utf8"),
    readFile(new URL("../public/app.js", import.meta.url), "utf8"),
    readFile(new URL("../src/assets/app.js.txt", import.meta.url), "utf8"),
    readFile(new URL("../public/styles.css", import.meta.url), "utf8"),
    readFile(new URL("../src/assets/styles.css.txt", import.meta.url), "utf8")
  ]);
  assert.match(html, /data-view="admin"/);
  assert.match(html, /id="admin-section"/);
  assert.match(html, /id="admin-profile-form"/);
  assert.match(html, /id="admin-preferences-form"/);
  assert.match(html, /id="admin-notifications-form"/);
  assert.match(app, /const loadAdmin/);
  assert.match(app, /api\("\/api\/admin"\)/);
  assert.match(app, /state\.view === "admin"/);
  assert.equal(app, appAsset);
  assert.equal(css, cssAsset);
  assert.match(css, /\.admin-grid/);
});


test("Provider disconnect consumes an exact-target one-time owner approval before removing credentials", async () => {
  const api = await readFile(new URL("../src/api.ts", import.meta.url), "utf8");
  assert.match(api, /authorizeActionExecution\(/);
  assert.match(api, /action: "provider\.connection\.disconnect"/);
  assert.match(api, /targetId: connection\.id/);
  assert.match(api, /getUsableActionApproval\(env, input\)/);
  assert.match(api, /consumeActionApproval\(env, input\)/);
  assert.match(api, /if \(!gate\.allowed\)[\s\S]*?No provider change was made/);
  assert.ok(api.indexOf("if (!gate.allowed)") < api.indexOf("await deleteProviderCredential(env, ownerId, connection.id)"));
  const app = await readFile(new URL("../public/app.js", import.meta.url), "utf8");
  assert.match(app, /action:"provider\.connection\.disconnect"/);
  assert.match(app, /decision:"approved"/);
  assert.match(app, /approval_id:request\.id/);
});


test("Workspace deletion requires a consumed exact-target destructive owner approval", async () => {
  const api = await readFile(new URL("../src/api.ts", import.meta.url), "utf8");
  const route = api.slice(api.indexOf('if (projectMatch && request.method === "DELETE")'), api.indexOf('if (request.method === "POST" && path === "/api/shortcuts")'));
  assert.match(route, /action: "workspace\.project\.delete"/);
  assert.match(route, /targetId: id/);
  assert.match(route, /risk: "destructive"/);
  assert.match(route, /consumeActionApproval\(env, input\)/);
  assert.ok(route.indexOf("if (!gate.allowed)") < route.indexOf('DELETE FROM projects'));
  const app = await readFile(new URL("../public/app.js", import.meta.url), "utf8");
  assert.match(app, /action:"workspace\.project\.delete"/);
  assert.match(app, /decision:"approved"/);
  assert.match(app, /approval_id:request\.id/);
});


test("MCP credential revocation requires exact-target one-time owner approval", async () => {
  const api = await readFile(new URL("../src/api.ts", import.meta.url), "utf8");
  const start = api.indexOf('if (mcpCredentialMatch && request.method === "DELETE")');
  const end = api.indexOf("const mcpReviewMatch", start);
  const route = api.slice(start, end);
  assert.match(route, /action: "mcp\.credential\.revoke"/);
  assert.match(route, /targetId: mcpCredentialMatch\[1\]/);
  assert.match(route, /consumeActionApproval\(env, input\)/);
  assert.ok(route.indexOf("if (!gate.allowed)") < route.indexOf("revokeMCPServerCredential"));
  const app = await readFile(new URL("../public/app.js", import.meta.url), "utf8");
  assert.match(app, /action:"mcp\.credential\.revoke"/);
  assert.match(app, /approval_id:approval\.id/);
});

test("AI provider credential revocation requires exact-target one-time owner approval", async () => {
  const api = await readFile(new URL("../src/api.ts", import.meta.url), "utf8");
  const start = api.indexOf('if (aiProviderCredentialMatch && request.method === "DELETE")');
  const end = api.indexOf('if (request.method === "POST" && path === "/api/ai-model-profiles")', start);
  const route = api.slice(start, end);
  assert.match(route, /action: "ai_provider\.credential\.revoke"/);
  assert.match(route, /targetId: aiProviderCredentialMatch\[1\]/);
  assert.match(route, /consumeActionApproval\(env, input\)/);
  assert.ok(route.indexOf("if (!gate.allowed)") < route.indexOf("revokeAIProviderCredential"));
  const app = await readFile(new URL("../public/app.js", import.meta.url), "utf8");
  assert.match(app, /action:"ai_provider\.credential\.revoke"/);
  assert.match(app, /approval_id:approval\.id/);
});


test("MCP trust and status updates require exact-target one-time approval", async () => {
  const api = await readFile(new URL("../src/api.ts", import.meta.url), "utf8");
  const start = api.indexOf("const mcpReviewMatch");
  const end = api.indexOf("const mcpRevokeMatch", start);
  const route = api.slice(start, end);
  assert.match(route, /action: "mcp\.server\.review\.update"/);
  assert.match(route, /targetId: mcpReviewMatch\[1\]/);
  assert.match(route, /consumeActionApproval\(env, input\)/);
  assert.ok(route.indexOf("if (!gate.allowed)") < route.indexOf("updateMCPServerReview"));
  const app = await readFile(new URL("../public/app.js", import.meta.url), "utf8");
  assert.match(app, /action:"mcp\.server\.review\.update"/);
  assert.match(app, /approval_id:approval\.id/);
});

test("MCP server revocation requires exact-target destructive approval", async () => {
  const api = await readFile(new URL("../src/api.ts", import.meta.url), "utf8");
  const start = api.indexOf("const mcpRevokeMatch");
  const end = api.indexOf("const mcpToolsMatch", start);
  const route = api.slice(start, end);
  assert.match(route, /action: "mcp\.server\.revoke"/);
  assert.match(route, /targetId: mcpRevokeMatch\[1\]/);
  assert.match(route, /risk: "destructive"/);
  assert.match(route, /consumeActionApproval\(env, input\)/);
  assert.ok(route.indexOf("if (!gate.allowed)") < route.indexOf("revokeMCPServer"));
});


test("MCP credential storage requires exact-target one-time approval before encrypted write", async () => {
  const api = await readFile(new URL("../src/api.ts", import.meta.url), "utf8");
  const start = api.indexOf('if (mcpCredentialMatch && request.method === "PUT")');
  const end = api.indexOf('if (mcpCredentialMatch && request.method === "DELETE")', start);
  const route = api.slice(start, end);
  assert.match(route, /action: "mcp\.credential\.store"/);
  assert.match(route, /targetId: mcpCredentialMatch\[1\]/);
  assert.ok(route.indexOf("if (!gate.allowed)") < route.indexOf("storeMCPServerCredential"));
});

test("AI provider credential storage requires exact-target one-time approval before encrypted write", async () => {
  const api = await readFile(new URL("../src/api.ts", import.meta.url), "utf8");
  const start = api.indexOf('if (aiProviderCredentialMatch && request.method === "PUT")');
  const end = api.indexOf('if (aiProviderCredentialMatch && request.method === "DELETE")', start);
  const route = api.slice(start, end);
  assert.match(route, /action: "ai_provider\.credential\.store"/);
  assert.match(route, /targetId: aiProviderCredentialMatch\[1\]/);
  assert.ok(route.indexOf("if (!gate.allowed)") < route.indexOf("storeAIProviderCredential"));
});


test("Workspace backup import requires exact-owner-scope one-time approval before batch writes", async () => {
  const api = await readFile(new URL("../src/api.ts", import.meta.url), "utf8");
  const start = api.indexOf('if (request.method === "POST" && path === "/api/import")');
  const end = api.indexOf('if (request.method === "GET" && ["/api/admin"', start);
  const route = api.slice(start, end);
  assert.match(route, /action: "workspace\.backup\.import"/);
  assert.match(route, /targetId: "workspace"/);
  assert.match(route, /consumeActionApproval\(env, input\)/);
  assert.ok(route.indexOf("if (!gate.allowed)") < route.indexOf("env.DB.batch(statements"));
  const app = await readFile(new URL("../public/app.js", import.meta.url), "utf8");
  assert.match(app, /action:"workspace\.backup\.import"/);
  assert.match(app, /data\.approval_id=approval\.id/);
});
